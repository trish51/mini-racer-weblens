// main.ts — Pocket Racer game flow: home (track cards) -> countdown -> race -> results.
// The car always accelerates; hold the LEFT half of the screen to steer left, RIGHT half to steer right.
import { debugOn, BUILD } from "./config";
import "@fontsource/press-start-2p/latin-400.css";
import "@fontsource/pixelify-sans/latin-400.css";
import "@fontsource/pixelify-sans/latin-600.css";
import "./style.css";
import { TrackPath, CarState, LapTracker, stepCar } from "./track";
import { TRACKS, DEFAULT_TUNING, KPH_SCALE, CAR_SKIN, START_BEHIND, TrackDef } from "./tracks";
import { Renderer, TrackArt, Camera, CarPose, CarDraw, drawMinimap, prepareCar } from "./render";
import { loadSprites } from "./sprites";
import { Gauge } from "./gauge";
import * as snap from "./snap";
import * as sfx from "./audio";

type State = "menu" | "countdown" | "racing" | "paused" | "results";
type Medal = "gold" | "silver" | "bronze";
const STEP = 1 / 120; // fixed physics step
const GHOST_HZ = 30;
const DUST: Record<string, string> = { raceway: "#c8d8ff", neon: "#ffd319", canyon: "#f2b27a" };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
if (params.get("inset")) document.documentElement.style.setProperty("--dev-inset", params.get("inset") + "px");
const autopilot = params.has("autopilot") || params.has("preview"); // dev: drives the car (testing + preview video)
// dev: ?preview = recording the Snap preview video (short countdown so menu -> racing fits in 5 s)
const COUNTDOWN = params.has("preview") ? 1.2 : 3;

const renderer = new Renderer($<HTMLCanvasElement>("game"));
const gauge = new Gauge($<HTMLCanvasElement>("gauge"));
const paths = TRACKS.map((t) => new TrackPath(t.points, 6, t.minRadius ?? 0));
const arts: (TrackArt | null)[] = TRACKS.map(() => null);
const art = (i: number) => (arts[i] ??= new TrackArt(TRACKS[i], paths[i]));
// dev: export a whole track texture for inspection (used by the screenshot tests)
if (params.has("dev")) (window as unknown as { __map: (i: number) => string }).__map = (i) => art(i).clean.toDataURL();

// ---------- persistent progress ----------

interface Progress {
  pbs: { [trackId: string]: number };
  champBest: number; // best submitted championship total (ms), 0 = none
  races?: number; // finished races
  hintSeen?: boolean; // the steering hint shows once ever: on the very first race
}
let progress: Progress = { pbs: {}, champBest: 0 };
const ghosts: { [trackId: string]: number[] } = {}; // flat [x*10, y*10, heading*1000] at GHOST_HZ
let face: HTMLImageElement | null = null;

async function loadAll(): Promise<void> {
  progress = await snap.load<Progress>("progress", progress);
  progress.pbs ??= {};
  progress.champBest ??= 0;
  for (const t of TRACKS) {
    const g = await snap.load<number[] | null>("ghost_" + t.id, null);
    if (Array.isArray(g)) ghosts[t.id] = g;
  }
}
const saveProgress = () => void snap.save("progress", progress);

// ---------- game state ----------

let state: State = "menu";
let trackIdx = 0;
let def: TrackDef = TRACKS[0];
let path: TrackPath = paths[0];
let car: CarState = { x: 0, y: 0, heading: 0, speed: 0, trackIdx: 0 };
const laps = new LapTracker(8);
let raceTime = 0;
let countdown = 0;
let goTimer = 0;
let hintHold = 0; // first race only: seconds the hint stays up alone before the lights start
const HINT_HOLD = 1.5;
let accumulator = 0;
let cam: Camera = { x: 0, y: 0 };
let recording: number[] = [];
let recordClock = 0;
let lastSkid: { l: [number, number]; r: [number, number] } | null = null;
let pausedFrom: State = "racing";
const pointers = new Map<number, number>(); // pointerId -> -1 left / +1 right

// ---------- helpers ----------

/** 11452 -> "0:11.45" */
function fmt(ms: number): string {
  const cs = Math.floor(Math.max(0, ms) / 10);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${m}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}
const signed = (sec: number) => (sec <= 0 ? "-" : "+") + Math.abs(sec).toFixed(2);

function medalFor(t: TrackDef, ms: number | undefined): Medal | null {
  if (!ms) return null;
  if (ms <= t.medals.gold) return "gold";
  if (ms <= t.medals.silver) return "silver";
  if (ms <= t.medals.bronze) return "bronze";
  return null;
}

function unlocked(i: number): boolean {
  if (i <= 0) return true;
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

/** Card index that loops: past the last track comes back to the first, and vice versa. */
const wrap = (i: number) => (i + TRACKS.length) % TRACKS.length;

const tracksDone = () => TRACKS.filter((t) => progress.pbs[t.id]).length;

// ---------- screens + transitions ----------

const SCREENS = ["menu", "hud", "pause", "results", "help"] as const;
type ScreenId = (typeof SCREENS)[number];

function setScreens(on: ScreenId[]): void {
  for (const id of SCREENS) {
    const el = $(id);
    const want = on.includes(id);
    const visible = !el.classList.contains("hidden");
    if (want && !visible) {
      el.classList.remove("hidden");
      el.classList.add("out");
      void el.offsetWidth; // restart the transition
      el.classList.remove("out");
    } else if (!want && visible) {
      el.classList.add("hidden");
    }
  }
}

/** Fade the whole screen out, swap scenes, fade back in. */
function fadeThrough(fn: () => void): void {
  const f = $("fade");
  f.classList.add("on");
  setTimeout(() => {
    fn();
    requestAnimationFrame(() => f.classList.remove("on"));
  }, 210);
}

/** Button feel: press-in on touch, flash to magenta, then run the action. */
function tap(id: string, fn: () => void): void {
  const el = $(id);
  el.addEventListener("pointerdown", () => el.classList.add("pressed"));
  const up = () => el.classList.remove("pressed");
  el.addEventListener("pointerup", up);
  el.addEventListener("pointerleave", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("click", () => {
    if ((el as HTMLButtonElement).disabled) return;
    sfx.unlockAudio();
    sfx.beep(660, 0.05, 0.08);
    el.classList.add("flash");
    setTimeout(() => {
      el.classList.remove("flash");
      fn();
    }, 140);
  });
}

function show(id: string, on: boolean): void {
  $(id).classList.toggle("hidden", !on);
}

// ---------- home: track cards ----------

const cards: HTMLElement[] = [];

function buildCards(): void {
  const strip = $("strip");
  strip.innerHTML = "";
  cards.length = 0;
  $("cardDots").innerHTML = TRACKS.map(() => "<i></i>").join("");
  TRACKS.forEach((t, i) => {
    const el = document.createElement("article");
    el.className = "card";
    el.style.setProperty("--card-accent", t.theme.accent);
    el.innerHTML = `
      <div class="card-num">TRACK ${i + 1}</div>
      <h2 class="card-name">${t.name.toUpperCase()}</h2>
      <canvas class="card-map"></canvas>
      <div class="card-medals"></div>
      <div class="card-best"></div>`;
    strip.appendChild(el);
    cards.push(el);
  });
}

function renderCards(): void {
  const order = { gold: 3, silver: 2, bronze: 1 } as const;
  TRACKS.forEach((t, i) => {
    const el = cards[i];
    const open = unlocked(i);
    const pb = progress.pbs[t.id];
    const got = medalFor(t, pb);
    const have = got ? order[got] : 0;
    el.classList.toggle("current", i === trackIdx);
    drawMinimap(el.querySelector(".card-map") as HTMLCanvasElement, paths[i], t.theme.accent, !open);
    const medals = el.querySelector(".card-medals") as HTMLElement;
    const best = el.querySelector(".card-best") as HTMLElement;
    if (!open) {
      medals.innerHTML = `<div class="card-lock">🔒 GET BRONZE ON ${TRACKS[i - 1].name.toUpperCase()}</div>`;
      best.textContent = "";
      return;
    }
    medals.innerHTML = (["gold", "silver", "bronze"] as const)
      .map((m) => `<span class="m-${m} ${have >= order[m] ? "got" : ""}"><i></i>${fmt(t.medals[m])}</span>`)
      .join("");
    best.className = "card-best" + (pb ? "" : " none");
    best.textContent = pb ? `BEST ${fmt(pb)}` : "NO TIME YET";
  });
}

function setCard(i: number): void {
  trackIdx = Math.max(0, Math.min(TRACKS.length - 1, i));
  def = TRACKS[trackIdx];
  path = paths[trackIdx];
  $("strip").style.transform = `translateX(${-trackIdx * 100}%)`;
  cards.forEach((c, k) => c.classList.toggle("current", k === trackIdx));
  document.querySelectorAll("#cardDots i").forEach((d, k) => d.classList.toggle("on", k === trackIdx));
  document.documentElement.style.setProperty("--accent", def.theme.accent);
  const open = unlocked(trackIdx);
  const start = $<HTMLButtonElement>("startBtn");
  start.disabled = !open;
  start.classList.toggle("locked", !open);
  start.textContent = open ? "RACE" : "🔒 LOCKED";
}

function renderMenu(): void {
  renderCards();
  setCard(trackIdx);
  const total = championshipTotal();
  $("champLine").innerHTML = total !== null
    ? `<span>CHAMPIONSHIP <b>${fmt(total)}</b></span><span class="score">SCORE <b>${ptsNum(progress.champBest || total)}</b></span>`
    : `FINISH ALL 3 TRACKS · <b>${tracksDone()}/3</b>`;
  updateBoardButton("menuBoardBtn");
}

/** Leaderboard = championship total, so it stays locked until every track has a time. */
function updateBoardButton(id: string): void {
  const btn = $<HTMLButtonElement>(id);
  show(id, snap.has("leaderboards"));
  const done = tracksDone();
  const open = done === TRACKS.length;
  btn.disabled = !open;
  btn.classList.toggle("locked", !open);
  btn.textContent = open ? "LEADERBOARD" : `🔒 ${done}/${TRACKS.length}`;
}

function goMenu(): void {
  fadeThrough(() => {
    state = "menu";
    sfx.engine(0, false);
    pointers.clear();
    setScreens(["menu"]);
    renderMenu();
  });
}

// swipe between cards
{
  const vp = $("viewport");
  let startX = 0, dx = 0, dragging = false;
  vp.addEventListener("pointerdown", (e) => {
    dragging = true;
    startX = e.clientX;
    dx = 0;
    $("strip").classList.add("dragging");
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    dx = e.clientX - startX;
    $("strip").style.transform = `translateX(calc(${-trackIdx * 100}% + ${dx}px))`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    $("strip").classList.remove("dragging");
    if (dx < -50) setCard(wrap(trackIdx + 1));
    else if (dx > 50) setCard(wrap(trackIdx - 1));
    else setCard(trackIdx);
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

// ---------- race ----------

function startRace(): void {
  if (!unlocked(trackIdx)) return;
  fadeThrough(() => {
    const a = art(trackIdx);
    a.resetSkids();
    renderer.clearDust();
    const back = Math.round(START_BEHIND / (path.length / path.n));
    const i0 = path.n - back; // behind the start line
    car = { x: path.pts[i0].x, y: path.pts[i0].y, heading: path.tangentAngle(i0), speed: 0, trackIdx: i0 };
    laps.reset(i0, path.n);
    raceTime = 0;
    countdown = COUNTDOWN;
    goTimer = 0;
    accumulator = 0;
    recording = [];
    recordClock = 0;
    lastSkid = null;
    pointers.clear();
    cam = { x: car.x, y: car.y };
    state = "countdown";
    setScreens(["hud"]);
    show("countdown", true);
    show("goText", false);
    show("deltaChip", false);
    document.querySelector(".dots")!.classList.remove("hidden");
    const firstRace = !progress.hintSeen;
    hintHold = firstRace ? HINT_HOLD : 0;
    $("hint").classList.remove("fading");
    show("hint", firstRace);
    document.querySelector(".dots")!.classList.toggle("pending", firstRace); // lights appear after the hold, space kept
    if (firstRace) {
      progress.hintSeen = true;
      saveProgress();
    }
    document.querySelectorAll(".dots i").forEach((d) => d.classList.remove("on"));
    updateHud();
  });
}

function finishRace(): void {
  state = "results";
  sfx.engine(0, false);
  sfx.beep(880, 0.25);
  const ms = Math.round(raceTime * 1000);
  progress.races = (progress.races ?? 0) + 1;
  const prevPB = progress.pbs[def.id];
  const isPB = !prevPB || ms < prevPB;
  const champBefore = championshipTotal();
  if (isPB) {
    progress.pbs[def.id] = ms;
    ghosts[def.id] = recording;
    void snap.save("ghost_" + def.id, recording);
  }

  // medal title + coin
  const medal = medalFor(def, ms);
  const title = $("medalTitle");
  title.className = "medal-title " + (medal ?? "none");
  title.textContent = medal ? medal.toUpperCase() + "!" : "TRY AGAIN";
  // restart animations
  void title.offsetWidth;
  $("resultTag").textContent = medal ? "TRACK COMPLETE" : `BRONZE IS ${fmt(def.medals.bronze)}`;
  const coin = $("coinWrap");
  coin.className = "coin-wrap " + (medal ?? "");
  show("coinWrap", !!medal);
  if (medal) {
    $("coinLetter").textContent = medal[0].toUpperCase();
    coin.querySelectorAll(".coin, .coin-glow, .spark").forEach((el) => {
      const h = el as HTMLElement;
      h.style.animation = "none";
      void h.offsetWidth;
      h.style.animation = "";
    });
  }
  $("finalTime").textContent = fmt(ms);
  const note = $("resultNote");
  if (!prevPB) note.innerHTML = `<span class="good">FIRST TIME SET</span>`;
  else if (isPB) note.innerHTML = `<span class="good">NEW BEST! ${signed((ms - prevPB) / 1000)}s</span>`;
  else note.innerHTML = `<span class="bad">${signed((ms - prevPB) / 1000)}s vs BEST</span>`;

  // championship
  const total = championshipTotal();
  show("champBanner", false);
  if (total !== null) {
    const improved = !progress.champBest || total < progress.champBest;
    if (champBefore === null) {
      $("champBanner").innerHTML = `CHAMPIONSHIP COMPLETE<br>${fmt(total)} · <span class="score">SCORE ${ptsNum(total)}</span>`;
      show("champBanner", true);
    }
    if (improved) progress.champBest = total;
    if (improved || !boardSynced) {
      // show what happened, so a device test tells us exactly whether Snapchat took the score
      if (debugOn) setBoardStatus("Sending to leaderboard…", "");
      void snap.submitChampionship(progress.champBest).then((res) => {
        boardSynced = res.ok;
        boardLine(res, "boardStatus");
      });
    }
  } else {
    setBoardStatus("", "");
  }

  // buttons: next track (locked until bronze), retry, home, leaderboard
  const next = $<HTMLButtonElement>("nextBtn");
  const hasNext = trackIdx + 1 < TRACKS.length;
  show("nextBtn", hasNext);
  if (hasNext) {
    const open = unlocked(trackIdx + 1);
    next.disabled = !open;
    next.classList.toggle("locked", !open);
    next.textContent = open ? "NEXT TRACK ▶" : "🔒 NEXT TRACK · GET BRONZE";
  }
  updateBoardButton("boardBtn");
  $("boardBtn").classList.toggle("pulse", champBefore === null && total !== null);
  saveProgress();
  setScreens(["hud", "results"]);
  show("countdown", false);
}

const ptsNum = (ms: number) => snap.champPoints(ms).toLocaleString("en-US");
const pts = (ms: number) => `${ptsNum(ms)} PTS`;
let boardSynced = false; // has this session's championship total reached Snapchat?

/** The line under the leaderboard buttons: friendly in release, full diagnostics in debug. */
function boardLine(res: snap.SubmitResult, id: string): void {
  if (debugOn) {
    setBoardStatus(snap.describe(res), res.ok ? "good" : "bad", id);
    return;
  }
  if (!res.ok || !progress.champBest) {
    setBoardStatus("", "", id); // players never see error codes
    return;
  }
  const best = res.best ?? snap.champPoints(progress.champBest);
  setBoardStatus(`Leaderboard best: <span class="score">${best.toLocaleString("en-US")}</span> pts`, "", id, true);
}

function setBoardStatus(text: string, cls: string, id = "boardStatus", html = false): void {
  const el = $(id);
  if (html) el.innerHTML = text;
  else el.textContent = text;
  el.className = "board-status " + cls;
  show(id, !!text);
}

async function openLeaderboard(): Promise<void> {
  const id = state === "results" ? "boardStatus" : "menuBoardStatus";
  if (progress.champBest && debugOn) setBoardStatus(`Sending ${pts(progress.champBest)}…`, "", id);
  const res = await snap.showLeaderboard(progress.champBest || undefined);
  if (progress.champBest) boardSynced = boardSynced || res.ok;
  if (progress.champBest || !res.ok) boardLine(res, id);
}

function pause(): void {
  if (state !== "racing" && state !== "countdown") return;
  pausedFrom = state;
  state = "paused";
  pointers.clear();
  sfx.engine(0, false);
  setScreens(["hud", "pause"]);
}

function resume(): void {
  if (state !== "paused") return;
  state = pausedFrom;
  accumulator = 0;
  setScreens(["hud"]);
}

// ---------- simulation ----------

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

function physicsStep(dt: number): void {
  const steer = steerInput();
  const res = stepCar(car, steer, dt, path, def.roadHalf, def.edge, DEFAULT_TUNING);
  raceTime += dt;

  recordClock += dt;
  while (recordClock >= 1 / GHOST_HZ) {
    recordClock -= 1 / GHOST_HZ;
    recording.push(Math.round(car.x * 10), Math.round(car.y * 10), Math.round(car.heading * 1000));
  }

  const a = art(trackIdx);
  const cx = Math.cos(car.heading), sy = Math.sin(car.heading);
  const rear = (side: number): [number, number] => [car.x - cx * 9 - sy * 6 * side, car.y - sy * 9 + cx * 6 * side];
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

function ghostPose(t: number): CarPose | null {
  const g = ghosts[def.id];
  if (!g || g.length < 6) return null;
  const frames = g.length / 3;
  const f = Math.min(t * GHOST_HZ, frames - 1);
  const i = Math.floor(f), j = Math.min(i + 1, frames - 1), k = f - i;
  const lerp = (a: number, b: number) => a + (b - a) * k;
  let h0 = g[i * 3 + 2] / 1000, h1 = g[j * 3 + 2] / 1000;
  if (h1 - h0 > Math.PI) h1 -= Math.PI * 2;
  if (h0 - h1 > Math.PI) h1 += Math.PI * 2;
  return { x: lerp(g[i * 3], g[j * 3]) / 10, y: lerp(g[i * 3 + 1], g[j * 3 + 1]) / 10, heading: lerp(h0, h1) };
}

/** Seconds ahead (-) or behind (+) the PB ghost at the car's current spot. */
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

let hudThrottle = 0;

let lastSteerShown = 9;
function updateHud(): void {
  $("timeText").textContent = fmt(raceTime * 1000);
  const steer = state === "racing" || state === "countdown" ? steerInput() : 0;
  if (steer !== lastSteerShown) {
    lastSteerShown = steer;
    $("steerL").classList.toggle("on", steer < 0);
    $("steerR").classList.toggle("on", steer > 0);
  }
  gauge.draw(car.speed * KPH_SCALE);
  if (state !== "racing") return;
  const chip = $("deltaChip");
  const pb = progress.pbs[def.id];
  let d: number | null = null;
  let label = "";
  if (pb) {
    d = ghostDelta();
    label = "vs PB";
  } else {
    // no PB yet: estimated pace against bronze
    const p = laps.progress(car.trackIdx, path.n);
    if (p > 0.08) {
      d = raceTime - (def.medals.bronze / 1000) * p;
      label = "vs BRONZE";
    }
  }
  if (d === null) {
    show("deltaChip", false);
    return;
  }
  show("deltaChip", true);
  chip.textContent = `${signed(d)} ${label}`;
  chip.className = "chip " + (d <= 0 ? "ahead" : "behind");
}

// ---------- loop ----------

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  if (state === "countdown" && hintHold > 0) {
    // first race: the hint reads on its own, then the lights start
    hintHold -= dt;
    if (hintHold <= 0) document.querySelector(".dots")!.classList.remove("pending");
  } else if (state === "countdown") {
    const step = COUNTDOWN / 3; // three lights, evenly spaced
    const before = Math.ceil(countdown / step);
    countdown -= dt;
    const lit = 3 - Math.max(0, Math.ceil(countdown / step));
    document.querySelectorAll(".dots i").forEach((d, i) => d.classList.toggle("on", i < lit + 1 && countdown > 0));
    if (Math.ceil(countdown / step) !== before && countdown > 0) sfx.beep(440);
    if (countdown < 0.45) $("hint").classList.add("fading"); // gone just before GO
    if (countdown <= 0) {
      show("hint", false);
      state = "racing";
      goTimer = 0.8;
      show("goText", true);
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
        show("goText", false);
        show("countdown", false);
      }
    }
    // finishRace() may have run inside the physics loop: only keep the engine on while racing
    if (state === "racing") sfx.engine(car.speed / DEFAULT_TUNING.maxSpeed, true);
  }
  if (state === "countdown" || state === "racing") {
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

  if (state === "menu") {
    renderer.drawMenuBg(now / 1000, def.theme.accent);
  } else {
    const cars: CarDraw[] = [];
    const gp = ghostPose(state === "countdown" ? 0 : raceTime);
    if (gp) cars.push({ pose: gp, ghost: true });
    cars.push({ pose: car, ghost: false, face });
    renderer.drawRace(art(trackIdx), cam, cars, state === "paused" ? 0 : dt);
  }
  requestAnimationFrame(frame);
}

// ---------- input ----------

window.addEventListener("pointerdown", (e) => {
  sfx.unlockAudio();
  if ((e.target as HTMLElement).closest("button")) return;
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
  gauge.resize();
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

tap("prevTrack", () => setCard(wrap(trackIdx - 1)));
tap("nextTrack", () => setCard(wrap(trackIdx + 1)));
tap("startBtn", startRace);
tap("menuBoardBtn", () => void openLeaderboard());
tap("pauseBtn", pause);
tap("resumeBtn", resume);
tap("restartBtn", startRace);
tap("quitBtn", goMenu);
tap("retryBtn", startRace);
tap("nextBtn", () => {
  setCard(trackIdx + 1);
  startRace();
});
tap("homeBtn", goMenu);
tap("boardBtn", () => void openLeaderboard());
tap("helpBtn", () => setScreens(["menu", "help"]));
tap("helpClose", () => setScreens(["menu"]));
tap("muteBtn", () => {
  sfx.setMuted(!sfx.isMuted());
  $("muteBtn").classList.toggle("off", sfx.isMuted());
});

// ---------- boot ----------

(async () => {
  if (debugOn) {
    $("buildTag").textContent = `BUILD ${BUILD} · DEBUG`;
    show("buildTag", true);
  }
  buildCards();
  renderMenu();
  requestAnimationFrame(frame);
  const fonts = ['18px "Press Start 2P"', '15px "Pixelify Sans"', '600 15px "Pixelify Sans"', '12px "PR Signs"']
    .map((f) => document.fonts.load(f, "AZラーメン居酒屋").catch(() => []));
  await Promise.all([loadSprites(), snap.initSnap(), ...fonts]);
  prepareCar(CAR_SKIN);
  await loadAll();
  // open on the furthest unlocked track
  let i = 0;
  while (i + 1 < TRACKS.length && unlocked(i + 1)) i++;
  trackIdx = i;
  renderMenu();
  if (!params.has("noface")) face = await snap.loadBitmoji(); // ?noface: clean screenshots without the stub avatar
})();
