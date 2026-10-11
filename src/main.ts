// main.ts — game flow: menu -> countdown -> race -> results.
// Car always accelerates; hold the LEFT half of the screen to steer left, RIGHT half to steer right.
import "@fontsource/press-start-2p/latin-400.css";
import "@fontsource/vt323/latin-400.css";
import "./style.css";
import { TrackPath, CarState, LapTracker, stepCar } from "./track";
import { TRACKS, DEFAULT_TUNING, KPH_SCALE, TrackDef } from "./tracks";
import { Renderer, TrackArt, Camera, CarPose, CarDraw, drawMinimap } from "./render";
import * as snap from "./snap";
import * as sfx from "./audio";
import { Gauge } from "./gauge";

// ---------- setup ----------

type State = "menu" | "countdown" | "racing" | "paused" | "results";
const STEP = 1 / 120; // fixed physics step
const GHOST_HZ = 30;
const DUST: Record<string, string> = { raceway: "#d8f5d0", neon: "#ffd319", canyon: "#f2b27a" };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// dev: ?inset=120 simulates Snapchat's top overlay
const devInset = new URLSearchParams(location.search).get("inset");
if (devInset) document.documentElement.style.setProperty("--dev-inset", devInset + "px");

const renderer = new Renderer($<HTMLCanvasElement>("game"));
const paths = TRACKS.map((t) => new TrackPath(t.points, 6));
const arts: (TrackArt | null)[] = TRACKS.map(() => null);
const art = (i: number) => (arts[i] ??= new TrackArt(TRACKS[i], paths[i]));

interface Progress {
  pbs: { [trackId: string]: number };
  champBest: number; // best submitted championship total (ms), 0 = none
}
let progress: Progress = { pbs: {}, champBest: 0 };
const ghosts: { [trackId: string]: number[] } = {}; // flat [x,y,h*1000, ...] at GHOST_HZ
let face: HTMLImageElement | null = null;

let state: State = "menu";
let trackIdx = 0;
let def: TrackDef = TRACKS[0];
let path: TrackPath = paths[0];
let car: CarState = { x: 0, y: 0, heading: 0, speed: 0, trackIdx: 0 };
const laps = new LapTracker(8);
let raceTime = 0;
let countdown = 0;
let goTimer = 0;
let accumulator = 0;
let cam: Camera = { x: 0, y: 0 };
let recording: number[] = [];
let recordClock = 0;
let lastSkid: { l: [number, number]; r: [number, number] } | null = null;
const pointers = new Map<number, number>(); // pointerId -> -1 left / +1 right

// ---------- persistence ----------

async function loadAll(): Promise<void> {
  progress = await snap.load<Progress>("progress", progress);
  progress.pbs ??= {};
  progress.champBest ??= 0;
  for (const t of TRACKS) {
    const g = await snap.load<number[] | null>("ghost_" + t.id, null);
    if (Array.isArray(g)) ghosts[t.id] = g;
  }
}

function saveProgress(): void {
  void snap.save("progress", progress);
}

// ---------- helpers ----------

const fmt = (ms: number) => (ms / 1000).toFixed(3);
const signed = (ms: number) => (ms <= 0 ? "-" : "+") + fmt(Math.abs(ms));

function medalFor(t: TrackDef, ms: number | undefined): "gold" | "silver" | "bronze" | null {
  if (!ms) return null;
  if (ms <= t.medals.gold) return "gold";
  if (ms <= t.medals.silver) return "silver";
  if (ms <= t.medals.bronze) return "bronze";
  return null;
}

function unlocked(i: number): boolean {
  if (i === 0) return true;
  const prev = TRACKS[i - 1];
  return medalFor(prev, progress.pbs[prev.id]) !== null;
}

function championshipTotal(): number | null {
  let sum = 0;
  for (const t of TRACKS) {
    const pb = progress.pbs[t.id];
    if (!pb) return null;
    sum += pb;
  }
  return sum;
}

function show(id: string, on: boolean): void {
  $(id).classList.toggle("hidden", !on);
}

function setScreen(s: "menu" | "hud" | "pause" | "results"): void {
  show("menu", s === "menu");
  show("hud", s === "hud" || s === "pause");
  show("pause", s === "pause");
  show("results", s === "results");
}

// ---------- menu ----------

function selectTrack(i: number): void {
  trackIdx = Math.max(0, Math.min(TRACKS.length - 1, i));
  def = TRACKS[trackIdx];
  path = paths[trackIdx];
  renderMenu();
}

function renderMenu(): void {
  const t = def;
  const pb = progress.pbs[t.id];
  const open = unlocked(trackIdx);
  $("trackIndex").textContent = `TRACK ${trackIdx + 1} / ${TRACKS.length}`;
  $("trackName").textContent = t.name;
  $("trackPB").textContent = open ? "PB " + (pb ? fmt(pb) : "--") : "🔒 LOCKED";
  const got = medalFor(t, pb);
  const rank = { gold: 3, silver: 2, bronze: 1 } as const;
  const have = got ? rank[got] : 0;
  $("trackMedals").innerHTML = open
    ? `<span class="m-gold ${have >= 3 ? "got" : ""}">● ${fmt(t.medals.gold)}</span>` +
      `<span class="m-silver ${have >= 2 ? "got" : ""}">● ${fmt(t.medals.silver)}</span>` +
      `<span class="m-bronze ${have >= 1 ? "got" : ""}">● ${fmt(t.medals.bronze)}</span>`
    : `<div class="locked">Get bronze on ${TRACKS[trackIdx - 1].name} to unlock</div>`;
  drawMinimap($<HTMLCanvasElement>("minimap"), path, t.theme.accent, !open);
  $("trackName").style.color = open ? t.theme.accent : "";
  ($("startBtn") as HTMLButtonElement).disabled = !open;
  ($("prevTrack") as HTMLButtonElement).disabled = trackIdx === 0;
  ($("nextTrack") as HTMLButtonElement).disabled = trackIdx === TRACKS.length - 1;

  const total = championshipTotal();
  const missing = TRACKS.filter((x) => !progress.pbs[x.id]).length;
  $("champText").textContent = total !== null ? fmt(total) + "s" : `Set a time on ${missing} more track${missing > 1 ? "s" : ""}`;
  updateBoardButton("menuBoardBtn");
}

/** Leaderboard = championship total, so it stays locked until all tracks have a time. */
function updateBoardButton(id: string): void {
  const btn = $<HTMLButtonElement>(id);
  show(id, snap.has("leaderboards"));
  const done = TRACKS.filter((x) => progress.pbs[x.id]).length;
  const open = done === TRACKS.length;
  btn.classList.toggle("locked", !open);
  btn.disabled = !open;
  btn.textContent = open ? "LEADERBOARD" : `🔒 LEADERBOARD ${done}/${TRACKS.length}`;
}

function goMenu(): void {
  state = "menu";
  sfx.engine(0, false);
  setScreen("menu");
  selectTrack(trackIdx);
}

// ---------- race ----------

function startRace(): void {
  if (!unlocked(trackIdx)) return;
  const a = art(trackIdx);
  a.resetSkids();
  renderer.clearDust();
  const i0 = 2; // spawn just past the line so the lap isn't counted instantly
  car = { x: path.pts[i0].x, y: path.pts[i0].y, heading: path.tangentAngle(i0), speed: 0, trackIdx: i0 };
  laps.reset();
  raceTime = 0;
  countdown = 3;
  goTimer = 0;
  accumulator = 0;
  recording = [];
  recordClock = 0;
  lastSkid = null;
  pointers.clear();
  cam = { x: car.x, y: car.y };
  state = "countdown";
  setScreen("hud");
  show("countdown", true);
  show("goText", false);
  show("hint", !progress.pbs[def.id]);
  document.querySelectorAll(".dots i").forEach((d) => d.classList.remove("on"));
  updateHud();
}

function finishRace(): void {
  state = "results";
  sfx.engine(0, false);
  sfx.beep(880, 0.25);
  const ms = Math.round(raceTime * 1000);
  const prevPB = progress.pbs[def.id];
  const isPB = !prevPB || ms < prevPB;
  const wasUnlocked = unlocked(trackIdx + 1);
  if (isPB) {
    progress.pbs[def.id] = ms;
    ghosts[def.id] = recording;
    void snap.save("ghost_" + def.id, recording);
  }
  const medal = medalFor(def, ms);
  const title = $("resultTitle");
  title.className = "result-title " + (medal ?? "");
  title.textContent = medal ? medal.toUpperCase() + "!" : "FINISHED";
  $("resultTime").textContent = fmt(ms) + "s";

  const rows: string[] = [];
  const row = (k: string, v: string, cls = "") => rows.push(`<div class="row"><span>${k}</span><span class="${cls}">${v}</span></div>`);
  if (prevPB) row("VS. YOUR PB", isPB ? signed(ms - prevPB) + "  NEW PB!" : signed(ms - prevPB), isPB ? "good" : "bad");
  else row("PERSONAL BEST", "SET!", "good");
  const next = (["gold", "silver", "bronze"] as const).slice().reverse().find((m) => ms > def.medals[m]);
  if (next) row(`${next.toUpperCase()} AT`, fmt(def.medals[next]) + `  (${signed(ms - def.medals[next])})`);
  if (trackIdx + 1 < TRACKS.length && !wasUnlocked && unlocked(trackIdx + 1)) row("UNLOCKED", TRACKS[trackIdx + 1].name, "good");

  const total = championshipTotal();
  if (total !== null) {
    const improved = !progress.champBest || total < progress.champBest;
    row("CHAMPIONSHIP", fmt(total) + "s" + (improved && progress.champBest ? "  NEW!" : ""), improved ? "good" : "");
    if (improved) {
      progress.champBest = total;
      void snap.submitChampionship(total);
    }
  } else {
    const missing = TRACKS.filter((x) => !progress.pbs[x.id]).map((x) => x.name);
    row("CHAMPIONSHIP", "Need: " + missing.join(", "));
  }
  $("resultRows").innerHTML = rows.join("");
  updateBoardButton("boardBtn");
  // NEXT TRACK is the main action when the next track is open; otherwise RETRY is
  const hasNext = trackIdx + 1 < TRACKS.length && unlocked(trackIdx + 1);
  show("nextBtn", hasNext);
  $("retryBtn").classList.toggle("primary", !hasNext);
  saveProgress();
  setScreen("results");
}

function pause(): void {
  if (state !== "racing" && state !== "countdown") return;
  pausedFrom = state;
  state = "paused";
  pointers.clear();
  sfx.engine(0, false);
  setScreen("pause");
}
let pausedFrom: State = "racing";

function resume(): void {
  if (state !== "paused") return;
  state = pausedFrom;
  accumulator = 0;
  setScreen("hud");
}

// ---------- simulation ----------

function physicsStep(dt: number): void {
  const steer = steerInput();
  const res = stepCar(car, steer, dt, path, def.roadHalf, def.edge, DEFAULT_TUNING);
  raceTime += dt;

  // ghost recording
  recordClock += dt;
  while (recordClock >= 1 / GHOST_HZ) {
    recordClock -= 1 / GHOST_HZ;
    recording.push(Math.round(car.x * 10), Math.round(car.y * 10), Math.round(car.heading * 1000));
  }

  // skids + dust
  const a = art(trackIdx);
  const cx = Math.cos(car.heading), sy = Math.sin(car.heading);
  const rear = (side: number): [number, number] => [car.x - cx * 6 - sy * 5.5 * side, car.y - sy * 6 + cx * 5.5 * side];
  const l = rear(-1), r = rear(1);
  const skidding = (steer !== 0 && car.speed > 150) || res.onEdge;
  if (skidding && lastSkid) {
    const alpha = res.onEdge ? 0.22 : 0.12;
    a.skid(lastSkid.l[0], lastSkid.l[1], l[0], l[1], alpha);
    a.skid(lastSkid.r[0], lastSkid.r[1], r[0], r[1], alpha);
  }
  lastSkid = skidding ? { l, r } : null;
  if ((res.onEdge || res.hitWall) && Math.random() < 0.5) renderer.addDust(l[0], l[1], car.heading, DUST[def.theme.style]);
  if (res.hitWall && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(15);

  if (laps.update(car.trackIdx, path.n) && laps.lapsDone >= def.laps) finishRace();
}

// dev: ?autopilot drives the car (testing + recording the preview video)
const autopilot = new URLSearchParams(location.search).has("autopilot");

function steerInput(): number {
  if (autopilot) {
    const a = path.pts[(car.trackIdx + 20) % path.n];
    let w = Math.atan2(a.y - car.y, a.x - car.x) - car.heading;
    w = Math.atan2(Math.sin(w), Math.cos(w));
    return Math.abs(w) < 0.06 ? 0 : Math.sign(w);
  }
  let s = 0;
  pointers.forEach((v) => (s += v));
  return Math.max(-1, Math.min(1, s));
}

function ghostPose(t: number): CarPose | null {
  const g = ghosts[def.id];
  if (!g || g.length < 6) return null;
  const frames = g.length / 3;
  const f = Math.min(t * GHOST_HZ, frames - 1);
  const i = Math.floor(f);
  const j = Math.min(i + 1, frames - 1);
  const k = f - i;
  const lerp = (a: number, b: number) => a + (b - a) * k;
  let h0 = g[i * 3 + 2] / 1000, h1 = g[j * 3 + 2] / 1000;
  if (h1 - h0 > Math.PI) h1 -= Math.PI * 2;
  if (h0 - h1 > Math.PI) h1 += Math.PI * 2;
  return { x: lerp(g[i * 3], g[j * 3]) / 10, y: lerp(g[i * 3 + 1], g[j * 3 + 1]) / 10, heading: lerp(h0, h1) };
}

/** Ghost's time at the car's current track position, to show ahead/behind. */
function ghostDelta(): number | null {
  const g = ghosts[def.id];
  if (!g || g.length < 6 || raceTime < 0.5) return null;
  const frames = g.length / 3;
  let best = -1, bestD = Infinity;
  const from = Math.max(0, Math.floor(raceTime * GHOST_HZ) - 90);
  const to = Math.min(frames - 1, Math.floor(raceTime * GHOST_HZ) + 90);
  for (let f = from; f <= to; f++) {
    const d = Math.hypot(g[f * 3] / 10 - car.x, g[f * 3 + 1] / 10 - car.y);
    if (d < bestD) { bestD = d; best = f; }
  }
  if (best < 0 || bestD > 60) return null;
  return raceTime - best / GHOST_HZ;
}

// ---------- HUD ----------

const gauge = new Gauge($<HTMLCanvasElement>("gauge"));
let hudThrottle = 0;

function updateHud(): void {
  $("timeText").textContent = fmt(raceTime * 1000);
  gauge.draw(car.speed * KPH_SCALE);
  const target = $("targetText");
  const d = state === "racing" ? ghostDelta() : null;
  const pb = progress.pbs[def.id];
  if (d !== null) {
    target.textContent = (d <= 0 ? "-" : "+") + Math.abs(d).toFixed(2) + " vs PB";
    target.className = "target " + (d <= 0 ? "ahead" : "behind");
  } else {
    target.textContent = pb ? "PB " + fmt(pb) : "GOLD " + fmt(def.medals.gold);
    target.className = "target";
  }
}

// ---------- loop ----------

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  if (state === "countdown") {
    const before = Math.ceil(countdown);
    countdown -= dt;
    const lit = 3 - Math.max(0, Math.ceil(countdown));
    document.querySelectorAll(".dots i").forEach((d, i) => d.classList.toggle("on", i < lit + 1 && countdown > 0));
    if (Math.ceil(countdown) !== before && countdown > 0) sfx.beep(440);
    if (countdown <= 0) {
      state = "racing";
      goTimer = 0.8;
      show("goText", true);
      show("hint", false);
      document.querySelector(".dots")!.classList.add("hidden");
      sfx.beep(880, 0.3);
    }
  }
  if (state === "racing") {
    accumulator += dt;
    while (accumulator >= STEP && state === "racing") {
      physicsStep(STEP);
      accumulator -= STEP;
    }
    if (goTimer > 0) {
      goTimer -= dt;
      if (goTimer <= 0) {
        show("countdown", false);
        document.querySelector(".dots")!.classList.remove("hidden");
      }
    }
    sfx.engine(car.speed / DEFAULT_TUNING.maxSpeed, true);
  }
  if (state === "countdown" || state === "racing") {
    // follow camera with look-ahead
    const la = car.speed * 0.3;
    const tx = car.x + Math.cos(car.heading) * la;
    const ty = car.y + Math.sin(car.heading) * la;
    const k = 1 - Math.exp(-6 * dt);
    cam.x += (tx - cam.x) * k;
    cam.y += (ty - cam.y) * k;
    if ((hudThrottle += dt) > 1 / 30 || state === "countdown") {
      hudThrottle = 0;
      updateHud();
    }
  }

  const cars: CarDraw[] = [];
  if (state !== "menu") {
    const gp = ghostPose(state === "countdown" ? 0 : raceTime);
    if (gp) cars.push({ pose: gp, body: "#05d9e8", stripe: "#f4f0ff", alpha: 0.4 });
    cars.push({ pose: car, body: "#ff2a6d", stripe: "#05d9e8", alpha: 1, face });
    renderer.drawRace(art(trackIdx), cam, cars, dt);
  } else {
    renderer.drawSynthwave(now / 1000);
  }
  requestAnimationFrame(frame);
}

// ---------- input ----------

function isUI(e: PointerEvent): boolean {
  return !!(e.target as HTMLElement).closest("button");
}

window.addEventListener("pointerdown", (e) => {
  sfx.unlockAudio();
  if (isUI(e)) return;
  if (state === "racing" || state === "countdown") {
    // y-down screen space: visual left turn = decreasing heading
    pointers.set(e.pointerId, e.clientX < window.innerWidth / 2 ? -1 : 1);
  }
});
window.addEventListener("pointermove", (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e.clientX < window.innerWidth / 2 ? -1 : 1);
});
const release = (e: PointerEvent) => pointers.delete(e.pointerId);
window.addEventListener("pointerup", release);
window.addEventListener("pointercancel", release);
window.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("resize", () => {
  renderer.resize();
  if (state === "menu") renderMenu();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pause();
    sfx.suspendAudio();
  } else {
    sfx.resumeAudio();
    last = performance.now();
  }
});

const tap = (id: string, fn: () => void) => $(id).addEventListener("click", () => { sfx.unlockAudio(); fn(); });
tap("prevTrack", () => selectTrack(trackIdx - 1));
tap("nextTrack", () => selectTrack(trackIdx + 1));
tap("startBtn", startRace);
tap("pauseBtn", pause);
tap("resumeBtn", resume);
tap("restartBtn", startRace);
tap("quitBtn", goMenu);
tap("retryBtn", startRace);
tap("nextBtn", () => {
  selectTrack(trackIdx + 1);
  startRace();
});
tap("homeBtn", goMenu);
tap("boardBtn", () => void snap.showLeaderboard());
tap("menuBoardBtn", () => void snap.showLeaderboard());
tap("muteBtn", () => {
  sfx.setMuted(!sfx.isMuted());
  $("muteBtn").classList.toggle("off", sfx.isMuted());
});

// ---------- boot ----------

(async () => {
  goMenu();
  requestAnimationFrame(frame);
  await snap.initSnap();
  await loadAll();
  // open on the furthest unlocked track
  let i = 0;
  while (i + 1 < TRACKS.length && unlocked(i + 1)) i++;
  selectTrack(i);
  face = await snap.loadBitmoji();
  if (face) {
    const img = $<HTMLImageElement>("menuFace");
    img.src = face.src;
    show("menuFace", true);
  }
  renderMenu();
})();
