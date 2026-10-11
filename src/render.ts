// render.ts — retro (synthwave x 16-bit) Canvas 2D renderer.
// The game draws into a LOW-RES canvas that CSS scales up with `image-rendering: pixelated`,
// so everything gets chunky pixels for free. The track is pre-painted once into a texture at
// exactly the on-screen pixel density, and the camera snaps to whole pixels so nothing shimmers.
import { TrackPath } from "./track";
import { TrackDef } from "./tracks";

export const PX_PER_UNIT = 0.75; // low-res pixels per world unit (sets the pixel size)
export const VIEW_UNITS = 300; // world units visible across the screen
const S = PX_PER_UNIT;
const MARGIN = 220;

export interface Camera {
  x: number;
  y: number;
}

export interface CarPose {
  x: number;
  y: number;
  heading: number;
}

export interface CarDraw {
  pose: CarPose;
  body: string;
  stripe: string;
  alpha: number;
  face?: HTMLImageElement | null;
}

interface Dust {
  x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- track texture

export class TrackArt {
  clean: HTMLCanvasElement;
  live: HTMLCanvasElement; // clean + this race's skid marks
  private liveCtx: CanvasRenderingContext2D;
  minX: number;
  minY: number;
  w: number;
  h: number;

  constructor(public def: TrackDef, public path: TrackPath) {
    const b = path.bounds();
    // snap the texture origin so it lands on whole screen pixels
    this.minX = Math.floor((b.cx - b.w / 2 - MARGIN) * S) / S;
    this.minY = Math.floor((b.cy - b.h / 2 - MARGIN) * S) / S;
    this.w = b.w + MARGIN * 2;
    this.h = b.h + MARGIN * 2;
    this.clean = document.createElement("canvas");
    this.clean.width = Math.ceil(this.w * S);
    this.clean.height = Math.ceil(this.h * S);
    this.paint(this.clean.getContext("2d")!);
    this.live = document.createElement("canvas");
    this.live.width = this.clean.width;
    this.live.height = this.clean.height;
    this.liveCtx = this.live.getContext("2d")!;
    this.resetSkids();
  }

  resetSkids(): void {
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height);
    this.liveCtx.drawImage(this.clean, 0, 0);
  }

  skid(x0: number, y0: number, x1: number, y1: number, alpha: number): void {
    const c = this.liveCtx;
    c.strokeStyle = this.def.theme.style === "neon" ? `rgba(255,42,109,${alpha * 1.4})` : `rgba(15,5,20,${alpha})`;
    c.lineWidth = 1.2;
    c.lineCap = "square";
    c.beginPath();
    c.moveTo((x0 - this.minX) * S, (y0 - this.minY) * S);
    c.lineTo((x1 - this.minX) * S, (y1 - this.minY) * S);
    c.stroke();
  }

  // ---- painting helpers (world coordinates) ----

  private trace(c: CanvasRenderingContext2D, offset = 0, side = 1): void {
    const { path } = this;
    c.beginPath();
    path.pts.forEach((p, i) => {
      const n = path.nrm[i];
      const x = p.x + n.x * offset * side;
      const y = p.y + n.y * offset * side;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.closePath();
  }

  private strokePath(c: CanvasRenderingContext2D, width: number, color: string): void {
    this.trace(c);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  /** Quads between radius r0..r1 on one side of the centerline, coloured per segment. */
  private band(c: CanvasRenderingContext2D, r0: number, r1: number, side: number, color: (i: number) => string | null): void {
    const { path } = this;
    for (let i = 0; i < path.n; i++) {
      const col = color(i);
      if (!col) continue;
      const j = (i + 1) % path.n;
      const p = path.pts[i], q = path.pts[j], n = path.nrm[i], m = path.nrm[j];
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(p.x + n.x * r0 * side, p.y + n.y * r0 * side);
      c.lineTo(p.x + n.x * r1 * side, p.y + n.y * r1 * side);
      c.lineTo(q.x + m.x * r1 * side, q.y + m.y * r1 * side);
      c.lineTo(q.x + m.x * r0 * side, q.y + m.y * r0 * side);
      c.closePath();
      c.fill();
    }
  }

  /** Random spots at least `clear` units from the centerline (and at most clear+spread). */
  private spots(r: () => number, count: number, clear: number, spread: number, tries = 1500): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < tries && out.length < count; i++) {
      const x = this.minX + r() * this.w;
      const y = this.minY + r() * this.h;
      const d = this.path.closest(x, y, -1, 0).dist;
      if (d < clear || d > clear + spread) continue;
      if (out.some((o) => Math.hypot(o.x - x, o.y - y) < 22)) continue;
      out.push({ x, y });
    }
    return out;
  }

  private paint(c: CanvasRenderingContext2D): void {
    const { def } = this;
    const t = def.theme;
    const R = def.roadHalf;
    const E = def.edge;
    const r = rng(def.id.length * 7919 + def.points.length * 31);
    c.save();
    c.scale(S, S);
    c.translate(-this.minX, -this.minY);
    c.lineJoin = "round";
    c.lineCap = "round";
    c.fillStyle = t.ground;
    c.fillRect(this.minX, this.minY, this.w, this.h);

    if (t.style === "raceway") {
      // mowed grass stripes
      c.fillStyle = t.ground2;
      for (let x = this.minX; x < this.minX + this.w; x += 56) c.fillRect(x, this.minY, 28, this.h);
      this.strokePath(c, (R + E) * 2 + 10, "rgba(0,0,0,0.35)");
      this.strokePath(c, (R + E) * 2, t.edgeB);
      for (const side of [1, -1]) this.band(c, R, R + E, side, (i) => (Math.floor(i / 3) % 2 ? t.edgeA : null));
      this.strokePath(c, R * 2, t.road);
      this.grain(c, r, "rgba(255,255,255,0.06)", "rgba(0,0,0,0.18)");
      // props: tyre stacks + pixel trees
      for (const s of this.spots(r, 26, R + E + 10, 30)) this.tyres(c, s.x, s.y, r);
      for (const s of this.spots(r, 60, R + E + 50, 140)) this.tree(c, s.x, s.y, 7 + r() * 6);
    } else if (t.style === "neon") {
      // synthwave grid
      c.strokeStyle = t.ground2;
      c.lineWidth = 1.6;
      c.lineCap = "butt";
      for (let x = Math.floor(this.minX / 40) * 40; x < this.minX + this.w; x += 40) {
        c.beginPath(); c.moveTo(x, this.minY); c.lineTo(x, this.minY + this.h); c.stroke();
      }
      for (let y = Math.floor(this.minY / 40) * 40; y < this.minY + this.h; y += 40) {
        c.beginPath(); c.moveTo(this.minX, y); c.lineTo(this.minX + this.w, y); c.stroke();
      }
      c.lineCap = "round";
      for (const s of this.spots(r, 40, R + E + 45, 160)) this.building(c, s.x, s.y, r);
      this.strokePath(c, (R + E) * 2, "#05030c");
      this.strokePath(c, R * 2, t.road);
      // neon barriers: cyan on one side, magenta on the other
      for (const [side, col] of [[1, t.edgeA], [-1, t.edgeB]] as const) {
        this.trace(c, R + 3, side);
        c.strokeStyle = col + "55";
        c.lineWidth = 7;
        c.stroke();
        c.strokeStyle = col;
        c.lineWidth = 2.4;
        c.stroke();
      }
      // dashed centre line
      this.trace(c);
      c.setLineDash([10, 16]);
      c.strokeStyle = "rgba(255,211,25,0.45)";
      c.lineWidth = 2;
      c.stroke();
      c.setLineDash([]);
    } else {
      // canyon: plateau dither, then a cliff wall dropping down to the road
      for (let i = 0; i < 2600; i++) {
        c.fillStyle = r() < 0.5 ? t.ground2 : "rgba(255,190,140,0.18)";
        c.fillRect(this.minX + r() * this.w, this.minY + r() * this.h, 3, 3);
      }
      for (const s of this.spots(r, 30, R + E + 22, 140)) this.rock(c, s.x, s.y, 5 + r() * 9, r);
      for (const s of this.spots(r, 26, R + E + 30, 140)) this.cactus(c, s.x, s.y);
      this.strokePath(c, (R + E) * 2 + 8, "#f08a5d"); // sunlit rim
      this.strokePath(c, (R + E) * 2, t.edgeA); // cliff face
      for (const side of [1, -1]) this.band(c, R, R + E, side, (i) => ((i * 7 + side * 3) % 5 < 2 ? t.edgeB : null));
      this.strokePath(c, R * 2, t.road);
      for (const side of [1, -1]) {
        this.trace(c, R - 4, side);
        c.strokeStyle = "rgba(92,29,51,0.35)"; // wall shadow on the road
        c.lineWidth = 8;
        c.stroke();
      }
      this.grain(c, r, "rgba(255,255,255,0.08)", "rgba(120,40,20,0.2)");
    }

    this.startLine(c);
    c.restore();
  }

  private grain(c: CanvasRenderingContext2D, r: () => number, light: string, dark: string): void {
    const { path, def } = this;
    for (let i = 0; i < 1600; i++) {
      const k = Math.floor(r() * path.n);
      const p = path.pts[k];
      const n = path.nrm[k];
      const s = (r() * 2 - 1) * (def.roadHalf - 3);
      c.fillStyle = r() < 0.5 ? light : dark;
      c.fillRect(p.x + n.x * s, p.y + n.y * s, 2.6, 2.6);
    }
  }

  private startLine(c: CanvasRenderingContext2D): void {
    const { path, def } = this;
    const p0 = path.pts[0];
    const n0 = path.nrm[0];
    const tx = n0.y;
    const ty = -n0.x;
    const cols = 8;
    const sq = (def.roadHalf * 2) / cols;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        c.fillStyle = (row + col) % 2 === 0 ? "#f4f0ff" : "#14081f";
        const s0 = -def.roadHalf + col * sq;
        const t0 = (row - 1) * sq;
        const pt = (s: number, t: number) => [p0.x + n0.x * s + tx * t, p0.y + n0.y * s + ty * t] as const;
        c.beginPath();
        c.moveTo(...pt(s0, t0));
        c.lineTo(...pt(s0 + sq, t0));
        c.lineTo(...pt(s0 + sq, t0 + sq));
        c.lineTo(...pt(s0, t0 + sq));
        c.closePath();
        c.fill();
      }
    }
  }

  // ---- props ----

  private tyres(c: CanvasRenderingContext2D, x: number, y: number, r: () => number): void {
    const n = 2 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const tx = x + i * 7;
      c.fillStyle = "#0e0a14";
      c.beginPath(); c.arc(tx, y, 4, 0, Math.PI * 2); c.fill();
      c.fillStyle = i % 2 ? "#ff2a6d" : "#f4f0ff";
      c.beginPath(); c.arc(tx, y, 1.6, 0, Math.PI * 2); c.fill();
    }
  }

  private tree(c: CanvasRenderingContext2D, x: number, y: number, rad: number): void {
    c.fillStyle = "rgba(0,0,0,0.3)";
    c.beginPath(); c.arc(x + 3, y + 3, rad, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#0f4d33";
    c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#2fa86a";
    c.beginPath(); c.arc(x - rad * 0.3, y - rad * 0.3, rad * 0.55, 0, Math.PI * 2); c.fill();
  }

  private building(c: CanvasRenderingContext2D, x: number, y: number, r: () => number): void {
    const w = 24 + r() * 40;
    const h = 24 + r() * 40;
    const neon = r() < 0.5 ? "#05d9e8" : "#ff2a6d";
    c.fillStyle = "rgba(0,0,0,0.45)";
    c.fillRect(x - w / 2 + 6, y - h / 2 + 6, w, h);
    c.fillStyle = "#1c0f44";
    c.fillRect(x - w / 2, y - h / 2, w, h);
    c.strokeStyle = neon;
    c.lineWidth = 2;
    c.strokeRect(x - w / 2, y - h / 2, w, h);
    for (let wx = x - w / 2 + 5; wx < x + w / 2 - 5; wx += 7) {
      for (let wy = y - h / 2 + 5; wy < y + h / 2 - 5; wy += 7) {
        if (r() < 0.35) {
          c.fillStyle = r() < 0.6 ? "#ffd319" : neon;
          c.fillRect(wx, wy, 3, 3);
        }
      }
    }
  }

  private rock(c: CanvasRenderingContext2D, x: number, y: number, rad: number, r: () => number): void {
    const pts: [number, number][] = [];
    const k = 6;
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2;
      const rr = rad * (0.7 + r() * 0.4);
      pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
    }
    c.fillStyle = "rgba(60,15,30,0.4)";
    c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(px + 3, py + 3) : c.moveTo(px + 3, py + 3))); c.fill();
    c.fillStyle = "#7d2f2a";
    c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.fill();
    c.fillStyle = "#b5503a";
    c.beginPath(); c.arc(x - rad * 0.25, y - rad * 0.25, rad * 0.45, 0, Math.PI * 2); c.fill();
  }

  private cactus(c: CanvasRenderingContext2D, x: number, y: number): void {
    c.fillStyle = "rgba(60,15,30,0.35)";
    c.fillRect(x - 2 + 3, y - 8 + 3, 5, 16);
    c.fillStyle = "#2f8a4c";
    c.fillRect(x - 2, y - 8, 5, 16);
    c.fillRect(x - 7, y - 4, 5, 3);
    c.fillRect(x - 7, y - 8, 3, 5);
    c.fillRect(x + 3, y, 5, 3);
    c.fillRect(x + 6, y - 4, 3, 5);
  }
}

// ---------------------------------------------------------------- renderer

export class Renderer {
  ctx: CanvasRenderingContext2D;
  W = 0; // low-res canvas size
  H = 0;
  private dust: Dust[] = [];
  private stars: [number, number, number][] = [];
  private sun: HTMLCanvasElement | null = null;

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.resize();
  }

  resize(): void {
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const scale = cssW / (VIEW_UNITS * S); // css px per low-res pixel
    this.W = Math.round(cssW / scale);
    this.H = Math.round(cssH / scale);
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    const r = rng(42);
    this.stars = Array.from({ length: 60 }, () => [r(), r(), r()]);
    this.sun = null;
  }

  addDust(x: number, y: number, heading: number, color: string): void {
    if (this.dust.length > 120) return;
    const a = heading + Math.PI + (Math.random() - 0.5) * 0.9;
    const sp = 20 + Math.random() * 40;
    this.dust.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.4 + Math.random() * 0.4, size: 2 + Math.random() * 3, color });
  }

  clearDust(): void {
    this.dust = [];
  }

  drawRace(art: TrackArt, cam: Camera, cars: CarDraw[], dt: number): void {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = art.def.theme.ground;
    c.fillRect(0, 0, this.W, this.H);
    // whole-pixel camera so the texture never shimmers
    const ox = Math.round(this.W / 2 - cam.x * S);
    const oy = Math.round(this.H / 2 - cam.y * S);
    c.drawImage(art.live, ox + Math.round(art.minX * S), oy + Math.round(art.minY * S));

    c.setTransform(S, 0, 0, S, ox, oy);
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i];
      d.life += dt;
      if (d.life >= d.max) {
        this.dust.splice(i, 1);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      const k = d.life / d.max;
      c.globalAlpha = 0.6 * (1 - k);
      c.fillStyle = d.color;
      const s = d.size * (1 + k);
      c.fillRect(d.x - s / 2, d.y - s / 2, s, s);
    }
    c.globalAlpha = 1;
    for (const car of cars) drawCar(c, car);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Animated synthwave backdrop for the menu. */
  drawSynthwave(time: number): void {
    const c = this.ctx;
    const { W, H } = this;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.imageSmoothingEnabled = false;
    const horizon = Math.round(H * 0.5);

    const sky = c.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#0b0420");
    sky.addColorStop(0.6, "#2b0b5c");
    sky.addColorStop(1, "#b0207a");
    c.fillStyle = sky;
    c.fillRect(0, 0, W, horizon);
    for (const [sx, sy, b] of this.stars) {
      c.fillStyle = b > 0.8 ? "#ffd319" : "#f4f0ff";
      c.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(time * (0.5 + b) + sx * 10));
      c.fillRect(Math.floor(sx * W), Math.floor(sy * horizon * 0.8), 1, 1);
    }
    c.globalAlpha = 1;

    // striped sun
    const R = Math.round(W * 0.3);
    if (!this.sun) {
      const s = document.createElement("canvas");
      s.width = R * 2;
      s.height = R * 2;
      const sc = s.getContext("2d")!;
      const g = sc.createLinearGradient(0, 0, 0, R * 2);
      g.addColorStop(0, "#ffd319");
      g.addColorStop(0.55, "#ff7a3d");
      g.addColorStop(1, "#ff2a6d");
      sc.fillStyle = g;
      sc.beginPath();
      sc.arc(R, R, R, 0, Math.PI * 2);
      sc.fill();
      sc.globalCompositeOperation = "destination-out";
      for (let k = 0; k < 7; k++) {
        const y = R + k * k * 0.9 + k * 5;
        sc.fillRect(0, y, R * 2, 1 + k * 0.6);
      }
      this.sun = s;
    }
    c.save();
    c.beginPath();
    c.rect(0, 0, W, horizon);
    c.clip();
    c.drawImage(this.sun, Math.round(W / 2 - R), horizon - R - Math.round(R * 0.15));
    c.restore();

    // mountains
    c.fillStyle = "#1a0838";
    c.strokeStyle = "#ff2a6d";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, horizon);
    const peaks = [0, 0.12, 0.22, 0.3, 0.4, 0.62, 0.72, 0.8, 0.9, 1];
    const hts = [0.08, 0.2, 0.1, 0.16, 0.04, 0.05, 0.18, 0.09, 0.22, 0.1];
    peaks.forEach((p, i) => c.lineTo(Math.round(p * W), Math.round(horizon - hts[i] * H * 0.35)));
    c.lineTo(W, horizon);
    c.closePath();
    c.fill();
    c.stroke();

    // floor + perspective grid scrolling toward the viewer
    c.fillStyle = "#12062b";
    c.fillRect(0, horizon, W, H - horizon);
    c.strokeStyle = "#ff2a6d";
    c.lineWidth = 1;
    const phase = (time * 0.6) % 1;
    for (let i = 0; i < 14; i++) {
      const f = Math.pow((i + phase) / 14, 2.2);
      const y = Math.round(horizon + f * (H - horizon)) + 0.5;
      c.globalAlpha = 0.25 + f * 0.75;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
    }
    c.globalAlpha = 0.8;
    for (let i = -12; i <= 12; i++) {
      c.beginPath();
      c.moveTo(W / 2 + i * 4, horizon);
      c.lineTo(W / 2 + i * W * 0.22, H);
      c.stroke();
    }
    c.globalAlpha = 1;
    c.fillStyle = "#05d9e8";
    c.fillRect(0, horizon, W, 1);
  }
}

// ---------------------------------------------------------------- car + minimap

export function drawCar(c: CanvasRenderingContext2D, car: CarDraw): void {
  const p = car.pose;
  c.save();
  c.globalAlpha = car.alpha;
  c.translate(p.x, p.y);
  c.rotate(p.heading);
  c.scale(1.3, 1.3);
  c.fillStyle = "rgba(0,0,0,0.35)";
  c.fillRect(-10 + 2, -6 + 2, 22, 12);
  c.fillStyle = "#05010f"; // outline so the car pops on every track
  c.fillRect(-10, -4.5, 18, 9);
  c.fillRect(6, -3.5, 7, 7);
  c.fillRect(10, -6.5, 4.5, 13);
  c.fillRect(-13, -7, 5, 14);
  c.fillStyle = "#0e0a14"; // wheels
  for (const [wx, wy] of [[-6, -6], [-6, 6], [6, -5.5], [6, 5.5]]) c.fillRect(wx - 3, wy - 2, 6, 4);
  c.fillStyle = car.body;
  c.fillRect(-9, -3.5, 16, 7); // body
  c.fillRect(7, -2.5, 5, 5); // nose
  c.fillRect(11, -5.5, 2.5, 11); // front wing
  c.fillStyle = car.stripe;
  c.fillRect(-12, -6, 3, 12); // rear wing
  c.fillRect(-2, -1, 14, 2); // racing stripe
  if (car.face) {
    c.save();
    c.rotate(-p.heading); // keep the Bitmoji upright
    c.beginPath();
    c.arc(0, 0, 5, 0, Math.PI * 2);
    c.fillStyle = "#f4f0ff";
    c.fill();
    c.clip();
    c.drawImage(car.face, -5.5, -5.5, 11, 11);
    c.restore();
  } else {
    c.fillStyle = "#ffd319"; // helmet
    c.fillRect(-4, -2.5, 5, 5);
    c.fillStyle = "#14081f";
    c.fillRect(0, -2, 1.5, 4);
  }
  c.restore();
}

/** Small neon outline of a track for the menu card. */
export function drawMinimap(canvas: HTMLCanvasElement, path: TrackPath, color: string, locked: boolean): void {
  const c = canvas.getContext("2d")!;
  const W = (canvas.width = Math.round((canvas.clientWidth || 200) / 2));
  const H = (canvas.height = Math.round((canvas.clientHeight || 110) / 2));
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, W, H);
  const b = path.bounds();
  const k = Math.min((W - 10) / b.w, (H - 10) / b.h);
  const tx = (x: number) => W / 2 + (x - b.cx) * k;
  const ty = (y: number) => H / 2 + (y - b.cy) * k;
  c.beginPath();
  path.pts.forEach((p, i) => (i ? c.lineTo(tx(p.x), ty(p.y)) : c.moveTo(tx(p.x), ty(p.y))));
  c.closePath();
  c.lineJoin = "round";
  c.strokeStyle = locked ? "#3a2a5c" : color + "55";
  c.lineWidth = 5;
  c.stroke();
  c.strokeStyle = locked ? "#5a4a7c" : color;
  c.lineWidth = 2;
  c.stroke();
  if (!locked) {
    const p0 = path.pts[0];
    c.fillStyle = "#f4f0ff";
    c.fillRect(Math.round(tx(p0.x)) - 2, Math.round(ty(p0.y)) - 2, 4, 4);
  }
}
