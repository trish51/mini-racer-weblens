// render.ts — Canvas 2D drawing. The track is pre-rendered once into an offscreen
// texture (ground, trees, sand edge, road, start line); skid marks are painted onto a
// per-race copy of it. Each frame we just blit the texture + draw cars and dust.
import { TrackPath } from "./track";
import { TrackDef } from "./tracks";

const TEX_SCALE = 2; // texture pixels per world unit
const MARGIN = 160; // world units of ground around the track

export interface Camera {
  x: number;
  y: number;
  zoom: number; // CSS px per world unit
}

export interface CarPose {
  x: number;
  y: number;
  heading: number;
}

interface Dust {
  x: number; y: number; vx: number; vy: number; life: number; max: number; r: number;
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

export class TrackArt {
  clean: HTMLCanvasElement;
  live: HTMLCanvasElement; // clean + skid marks for the current race
  private liveCtx: CanvasRenderingContext2D;
  minX: number;
  minY: number;
  w: number;
  h: number;

  constructor(public def: TrackDef, public path: TrackPath) {
    const b = path.bounds();
    this.minX = b.cx - b.w / 2 - MARGIN;
    this.minY = b.cy - b.h / 2 - MARGIN;
    this.w = b.w + MARGIN * 2;
    this.h = b.h + MARGIN * 2;
    this.clean = document.createElement("canvas");
    this.clean.width = Math.ceil(this.w * TEX_SCALE);
    this.clean.height = Math.ceil(this.h * TEX_SCALE);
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
    c.strokeStyle = `rgba(20,12,8,${alpha})`;
    c.lineWidth = 1.6 * TEX_SCALE;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo((x0 - this.minX) * TEX_SCALE, (y0 - this.minY) * TEX_SCALE);
    c.lineTo((x1 - this.minX) * TEX_SCALE, (y1 - this.minY) * TEX_SCALE);
    c.stroke();
  }

  private paint(c: CanvasRenderingContext2D): void {
    const { def, path } = this;
    const r = rng(def.id.length * 7919 + def.points.length);
    c.save();
    c.scale(TEX_SCALE, TEX_SCALE);
    c.translate(-this.minX, -this.minY);

    // ground + speckles
    c.fillStyle = def.theme.ground;
    c.fillRect(this.minX, this.minY, this.w, this.h);
    c.fillStyle = "rgba(255,255,255,0.035)";
    for (let i = 0; i < 900; i++) {
      c.fillRect(this.minX + r() * this.w, this.minY + r() * this.h, 1.5, 1.5);
    }

    const trace = () => {
      c.beginPath();
      path.pts.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      c.closePath();
    };
    c.lineJoin = "round";
    c.lineCap = "round";

    // soft shadow, wall outline, sand edge, road
    trace();
    c.strokeStyle = "rgba(0,0,0,0.35)";
    c.lineWidth = (def.roadHalf + def.edge) * 2 + 14;
    c.stroke();
    c.strokeStyle = shade(def.theme.edge, -0.25);
    c.lineWidth = (def.roadHalf + def.edge) * 2 + 4;
    c.stroke();
    c.strokeStyle = def.theme.edge;
    c.lineWidth = (def.roadHalf + def.edge) * 2;
    c.stroke();
    c.strokeStyle = def.theme.road;
    c.lineWidth = def.roadHalf * 2;
    c.stroke();

    // road grain: only dots that land on the road
    for (let i = 0; i < 1400; i++) {
      const k = Math.floor(r() * path.n);
      const p = path.pts[k];
      const nm = path.nrm[k];
      const s = (r() * 2 - 1) * (def.roadHalf - 2);
      const a = r();
      c.fillStyle = a < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.12)";
      c.beginPath();
      c.arc(p.x + nm.x * s + (r() - 0.5) * 4, p.y + nm.y * s + (r() - 0.5) * 4, 0.6 + r() * 1.4, 0, Math.PI * 2);
      c.fill();
    }

    // start / finish: checkered across sample 0
    const p0 = path.pts[0];
    const n0 = path.nrm[0];
    const tx = n0.y;
    const ty = -n0.x;
    const cols = 10;
    const sq = (def.roadHalf * 2) / cols;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        c.fillStyle = (row + col) % 2 === 0 ? "#f4f4f4" : "#1a1a1a";
        const s0 = -def.roadHalf + col * sq;
        const t0 = (row - 1) * sq;
        c.beginPath();
        const pt = (s: number, t: number) => [p0.x + n0.x * s + tx * t, p0.y + n0.y * s + ty * t] as const;
        c.moveTo(...pt(s0, t0));
        c.lineTo(...pt(s0 + sq, t0));
        c.lineTo(...pt(s0 + sq, t0 + sq));
        c.lineTo(...pt(s0, t0 + sq));
        c.closePath();
        c.fill();
      }
    }

    // trees, kept clear of the wall
    const clear = def.roadHalf + def.edge + 16;
    let placed = 0;
    for (let i = 0; i < 600 && placed < 70; i++) {
      const x = this.minX + r() * this.w;
      const y = this.minY + r() * this.h;
      const d = path.closest(x, y, -1, 0).dist;
      if (d < clear || d > clear + 120) continue;
      placed++;
      const rad = 7 + r() * 7;
      c.fillStyle = "rgba(0,0,0,0.3)";
      c.beginPath();
      c.arc(x + 3, y + 3, rad, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = def.theme.tree;
      c.beginPath();
      c.arc(x, y, rad, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = shade(def.theme.tree, 0.25);
      c.beginPath();
      c.arc(x - rad * 0.3, y - rad * 0.3, rad * 0.5, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }
}

export class Renderer {
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  cssW = 0;
  cssH = 0;
  private dust: Dust[] = [];

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = window.innerWidth;
    this.cssH = window.innerHeight;
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
  }

  /** Zoom so roughly `units` world units fit across the screen width. */
  zoomFor(units: number): number {
    return this.cssW / units;
  }

  fitCamera(art: TrackArt): Camera {
    const zoom = Math.min(this.cssW / (art.w - 120), (this.cssH * 0.55) / (art.h - 120));
    return { x: art.minX + art.w / 2, y: art.minY + art.h / 2, zoom };
  }

  addDust(x: number, y: number, heading: number, color: string): void {
    if (this.dust.length > 120) return;
    const a = heading + Math.PI + (Math.random() - 0.5) * 0.9;
    const sp = 20 + Math.random() * 40;
    this.dust.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.5 + Math.random() * 0.4, r: 2 + Math.random() * 3 });
    this.dustColor = color;
  }
  private dustColor = "#e8c9a0";

  clearDust(): void {
    this.dust = [];
  }

  draw(art: TrackArt, cam: Camera, cars: { pose: CarPose; color: string; alpha: number; face?: HTMLImageElement | null }[], dt: number): void {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = art.def.theme.ground;
    c.fillRect(0, 0, this.cssW, this.cssH);

    c.save();
    c.translate(this.cssW / 2, this.cssH / 2);
    c.scale(cam.zoom, cam.zoom);
    c.translate(-cam.x, -cam.y);
    c.imageSmoothingEnabled = true;
    c.drawImage(art.live, art.minX, art.minY, art.w, art.h);

    // dust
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
      c.globalAlpha = 0.5 * (1 - k);
      c.fillStyle = this.dustColor;
      c.beginPath();
      c.arc(d.x, d.y, d.r * (1 + k * 1.5), 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;

    for (const car of cars) drawCar(c, car.pose, car.color, car.alpha, car.face);
    c.restore();
  }
}

export function drawCar(c: CanvasRenderingContext2D, p: CarPose, color: string, alpha: number, face?: HTMLImageElement | null): void {
  c.save();
  c.globalAlpha = alpha;
  c.translate(p.x, p.y);
  c.rotate(p.heading);
  // shadow
  c.fillStyle = "rgba(0,0,0,0.35)";
  roundRect(c, -9 + 1.5, -5 + 2, 20, 10, 3);
  c.fill();
  // wheels
  c.fillStyle = "#111";
  for (const [wx, wy] of [[-6, -5.5], [-6, 5.5], [6, -5], [6, 5]]) {
    roundRect(c, wx - 2.6, wy - 1.6, 5.2, 3.2, 1);
    c.fill();
  }
  // body
  c.fillStyle = color;
  roundRect(c, -9, -3.4, 16, 6.8, 2.5);
  c.fill();
  c.beginPath(); // nose
  c.moveTo(6, -2.2);
  c.lineTo(12, -1);
  c.lineTo(12, 1);
  c.lineTo(6, 2.2);
  c.closePath();
  c.fill();
  c.fillRect(11, -5, 2, 10); // front wing
  c.fillStyle = shade(color, -0.35);
  c.fillRect(-11, -5, 2.4, 10); // rear wing
  // driver: Bitmoji face if we have one, otherwise a helmet
  if (face) {
    c.save();
    c.rotate(-p.heading); // keep the face upright
    c.beginPath();
    c.arc(0, 0, 4.6, 0, Math.PI * 2);
    c.fillStyle = "#fff";
    c.fill();
    c.clip();
    c.drawImage(face, -5, -5.2, 10, 10);
    c.restore();
  } else {
    c.fillStyle = "#f5f5f5";
    c.beginPath();
    c.arc(-1, 0, 2.6, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#1b1b1b";
    c.fillRect(0, -1.6, 1.4, 3.2);
  }
  c.restore();
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  const r = f((n >> 16) & 255);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return `rgb(${r},${g},${b})`;
}
