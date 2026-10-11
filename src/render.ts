// render.ts — retro (synthwave x 16-bit) Canvas 2D renderer.
// The game draws into a low-res canvas that CSS scales up with `image-rendering: pixelated`.
// Each track is painted once into a texture at exactly the on-screen pixel density, from the
// processed art in ./sprites (tiles as patterns, strips mapped along the road, props placed
// around it). The camera snaps to whole pixels so nothing shimmers.
import { TrackPath } from "./track";
import { TrackDef } from "./tracks";
import { IMG, SPRITES, CAR } from "./sprites";
import { SIGN_WORDS, BLADE_WORDS, SIGN_FONT } from "./signs";

export const PX_PER_UNIT = 1.2; // low-res pixels per world unit (must match build_assets.py)
export const VIEW_UNITS = 260; // world units visible across the screen
const S = PX_PER_UNIT;
const MARGIN = 260;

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
  ghost: boolean;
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

interface Placed { x: number; y: number; r: number }
type Img = HTMLImageElement | HTMLCanvasElement;
const shadows: Record<string, HTMLCanvasElement> = {};

export class TrackArt {
  clean: HTMLCanvasElement;
  live: HTMLCanvasElement; // clean + this race's skid marks
  private liveCtx: CanvasRenderingContext2D;
  minX: number;
  minY: number;
  w: number;
  h: number;
  private cum: number[] = []; // cumulative length at each sample
  private curv: number[] = []; // signed curvature radius per sample (+ = curving toward +normal)
  private placed: Placed[] = [];
  /** Ambient animated bits drawn every frame on top of the baked texture. */
  fx: Fx[] = [];
  private outward = 1; // which normal side faces away from the track centre at the start line

  constructor(public def: TrackDef, public path: TrackPath) {
    const b = path.bounds();
    this.minX = Math.floor((b.cx - b.w / 2 - MARGIN) * S) / S;
    this.minY = Math.floor((b.cy - b.h / 2 - MARGIN) * S) / S;
    this.w = b.w + MARGIN * 2;
    this.h = b.h + MARGIN * 2;
    this.measure();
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
    c.strokeStyle = this.def.theme.style === "neon" ? `rgba(255,42,109,${alpha * 1.2})` : `rgba(10,4,18,${alpha})`;
    c.lineWidth = 1.4;
    c.lineCap = "square";
    c.beginPath();
    c.moveTo((x0 - this.minX) * S, (y0 - this.minY) * S);
    c.lineTo((x1 - this.minX) * S, (y1 - this.minY) * S);
    c.stroke();
  }

  private measure(): void {
    const { path } = this;
    let acc = 0;
    for (let i = 0; i < path.n; i++) {
      this.cum.push(acc);
      const a = path.pts[i], b = path.pts[(i + 1) % path.n];
      acc += Math.hypot(b.x - a.x, b.y - a.y);
    }
    for (let i = 0; i < path.n; i++) {
      const a = path.pts[(i - 3 + path.n) % path.n], b = path.pts[i], c = path.pts[(i + 3) % path.n];
      const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const area = Math.abs(cross) / 2;
      const R = area < 1e-6 ? 1e9 : (ab * bc * ca) / (4 * area);
      // which side the centre of curvature is on, expressed in the normal's sign
      const n = path.nrm[i];
      const toward = (c.x - 2 * b.x + a.x) * n.x + (c.y - 2 * b.y + a.y) * n.y;
      this.curv.push(toward >= 0 ? R : -R);
    }
    const b = path.bounds();
    const p0 = path.pts[0], n0 = path.nrm[0];
    this.outward = (p0.x - b.cx) * n0.x + (p0.y - b.cy) * n0.y >= 0 ? 1 : -1;
  }

  // ---- painting helpers (world coordinates) ----

  private trace(c: CanvasRenderingContext2D, offset = 0, side = 1): void {
    const { path } = this;
    c.beginPath();
    path.pts.forEach((p, i) => {
      const n = path.nrm[i];
      const x = p.x + n.x * offset * side, y = p.y + n.y * offset * side;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.closePath();
  }

  private strokePath(c: CanvasRenderingContext2D, width: number, style: string | CanvasPattern): void {
    this.trace(c);
    c.strokeStyle = style;
    c.lineWidth = width;
    c.stroke();
  }

  private pattern(c: CanvasRenderingContext2D, name: string): CanvasPattern | string {
    const img = IMG[name];
    if (!img) return "#333";
    const p = c.createPattern(img, "repeat")!;
    p.setTransform(new DOMMatrix().scale(1 / S)); // tile pixels are already at screen density
    return p;
  }

  /** Quads between radius r0..r1 on one side of the centreline, coloured per segment. */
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

  /**
   * Maps a horizontal strip image along the path between radius r0 and r1 on one side.
   * The strip's top edge sits at r0 (flip=false). Split into sub-bands so curves don't gap,
   * and clipped on the inside of tight corners so the band never folds over itself.
   */
  private stripBand(c: CanvasRenderingContext2D, img: Img, r0: number, r1: number, side: number, flip: boolean, repeat: number, subBands = 3): void {
    const { path } = this;
    const iw = img.width, ih = img.height;
    for (let sb = 0; sb < subBands; sb++) {
      const a0 = r0 + ((r1 - r0) * sb) / subBands;
      const a1 = r0 + ((r1 - r0) * (sb + 1)) / subBands;
      const v0 = (sb / subBands) * ih, vh = ih / subBands;
      for (let i = 0; i < path.n; i++) {
        const j = (i + 1) % path.n;
        const R = this.curv[i];
        if (Math.sign(R) === side && a1 > Math.abs(R) * 0.85) continue; // inside of a tight corner
        const p = path.pts[i], q = path.pts[j], n = path.nrm[i], m = path.nrm[j];
        const mid = (a0 + a1) / 2;
        const px = p.x + n.x * mid * side, py = p.y + n.y * mid * side;
        const qx = q.x + m.x * mid * side, qy = q.y + m.y * mid * side;
        const segLen = Math.hypot(qx - px, qy - py) * 1.15 + 0.4;
        const tx = (q.x - p.x), ty = (q.y - p.y);
        const tl = Math.hypot(tx, ty) || 1;
        const ux = tx / tl, uy = ty / tl;
        const u0 = ((this.cum[i] * (iw / repeat)) % iw);
        const du = Math.min(iw - u0, Math.max(1, segLen * (iw / repeat)));
        const nx = n.x * side, ny = n.y * side;
        const ox = p.x + n.x * a0 * side, oy = p.y + n.y * a0 * side;
        c.save();
        // source px -> world: u along the tangent, v across the band
        const su = segLen / du, sv = (a1 - a0) / vh;
        if (!flip) c.transform(ux * su, uy * su, nx * sv, ny * sv, ox, oy);
        else c.transform(ux * su, uy * su, -nx * sv, -ny * sv, ox + nx * (a1 - a0), oy + ny * (a1 - a0));
        c.drawImage(img, u0, flip ? ih - v0 - vh : v0, du, vh, 0, 0, du, vh);
        c.restore();
      }
    }
  }

  /** Can a prop of radius r sit at (x,y)? Keeps it off the road and away from other props. */
  private free(x: number, y: number, r: number, minRoad: number, roadR = r): boolean {
    const d = this.path.closest(x, y, -1, 0).dist;
    if (d < minRoad + roadR) return false;
    return !this.placed.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + 4);
  }

  private drawSprite(c: CanvasRenderingContext2D, name: string, x: number, y: number, rot = 0, scale = 1): number {
    const img = IMG[name];
    const info = SPRITES[name];
    if (!img || !info) return 0;
    const w = (info.uw ?? info.units) * scale, h = (info.uh ?? info.units) * scale;
    shadows[name] ??= tinted(img, "#05000f", 1);
    c.save();
    c.translate(x + 2, y + 3); // drop shadow, light from the top-left
    c.rotate(rot);
    c.globalAlpha = 0.28;
    c.drawImage(shadows[name], -w / 2, -h / 2, w, h);
    c.restore();
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.drawImage(img, -w / 2, -h / 2, w, h);
    c.restore();
    return Math.max(w, h) / 2;
  }

  /** Scatter props in a band [minRoad, minRoad+spread] from the road. */
  private scatter(c: CanvasRenderingContext2D, r: () => number, names: string[], count: number, minRoad: number, spread: number, rotate = false): void {
    let n = 0;
    for (let t = 0; t < count * 60 && n < count; t++) {
      const name = names[Math.floor(r() * names.length)];
      const info = SPRITES[name];
      if (!info) continue;
      const rad = Math.max(info.uw ?? info.units, info.uh ?? info.units) / 2;
      const x = this.minX + r() * this.w, y = this.minY + r() * this.h;
      const d = this.path.closest(x, y, -1, 0).dist;
      if (d > minRoad + spread + rad) continue;
      if (!this.free(x, y, rad, minRoad)) continue;
      this.drawSprite(c, name, x, y, rotate ? r() * Math.PI * 2 : 0);
      this.placed.push({ x, y, r: rad });
      n++;
    }
  }

  /** Props along the road edge, facing the road (sprite "down" points at the track). */
  private lineProps(c: CanvasRenderingContext2D, name: string, every: number, offset: number, sides: number[], from = 0, to = 1): void {
    const { path } = this;
    const info = SPRITES[name];
    if (!info) return;
    const rad = Math.max(info.uw ?? info.units, info.uh ?? info.units) / 2;
    const step = Math.max(1, Math.round(every / (path.length / path.n)));
    let k = 0;
    for (let i = Math.floor(from * path.n); i < Math.floor(to * path.n); i += step, k++) {
      const side = sides[k % sides.length];
      const R = this.curv[i];
      if (Math.sign(R) === side && Math.abs(R) < offset + rad + 30) continue; // inside tight corner
      const p = path.pts[i], n = path.nrm[i];
      const x = p.x + n.x * (offset + (info.uh ?? info.units) / 2) * side;
      const y = p.y + n.y * (offset + (info.uh ?? info.units) / 2) * side;
      if (!this.free(x, y, rad * 0.8, offset - 2, (info.uh ?? info.units) / 2 - 2)) continue;
      const rot = Math.atan2(-n.y * side, -n.x * side) - Math.PI / 2;
      this.drawSprite(c, name, x, y, rot);
      this.placed.push({ x, y, r: rad * 0.8 });
      if (name.includes("stand")) this.fx.push({ kind: "flash", x, y, rot, w: info.uw ?? info.units, h: info.uh ?? info.units, phase: Math.random() * 10 });
    }
  }

  /** Ambient animation pass (world transform already set by the renderer). */
  drawFx(c: CanvasRenderingContext2D, time: number, view: { x0: number; y0: number; x1: number; y1: number }): void {
    for (const f of this.fx) {
      if (f.x < view.x0 - 60 || f.x > view.x1 + 60 || f.y < view.y0 - 60 || f.y > view.y1 + 60) continue;
      if (f.kind === "sign") {
        drawSign(c, f.sign, signIntensity(f.sign, time));
      } else if (f.kind === "flash") {
        // camera flashes in the grandstands
        const k = Math.floor(time * 9 + f.phase * 13);
        const h1 = hash(k), h2 = hash(k + 7), h3 = hash(k + 13);
        if (h1 > 0.45) continue;
        const lx = (h2 - 0.5) * f.w * 0.8, ly = (h3 - 0.5) * f.h * 0.6;
        const x = f.x + lx * Math.cos(f.rot) - ly * Math.sin(f.rot), y = f.y + lx * Math.sin(f.rot) + ly * Math.cos(f.rot);
        c.save();
        c.globalCompositeOperation = "lighter";
        const g = c.createRadialGradient(x, y, 0, x, y, 7);
        g.addColorStop(0, "rgba(255,255,255,0.9)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        c.fillStyle = g;
        c.fillRect(x - 7, y - 7, 14, 14);
        c.restore();
      }
    }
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
    c.imageSmoothingEnabled = true;
    c.fillStyle = t.void;
    c.fillRect(this.minX, this.minY, this.w, this.h);
    c.fillStyle = this.pattern(c, `${t.style}_ground`);
    c.fillRect(this.minX, this.minY, this.w, this.h);

    if (t.style === "raceway") this.paintNightGP(c, r, R, E);
    else if (t.style === "neon") this.paintNeon(c, r, R, E);
    else this.paintCanyon(c, r, R, E);

    this.startLine(c);
    c.restore();
  }

  private paintNightGP(c: CanvasRenderingContext2D, r: () => number, R: number, E: number): void {
    const t = this.def.theme;
    const { path } = this;
    // moonlit forest: clumps of round top-down trees, well away from the track
    for (let k = 0; k < 90; k++) {
      const cx = this.minX + r() * this.w, cy = this.minY + r() * this.h;
      if (this.path.closest(cx, cy, -1, 0).dist < R + E + 110) continue;
      const n = 3 + Math.floor(r() * 5);
      for (let i = 0; i < n; i++) {
        const x = cx + (r() - 0.5) * 40, y = cy + (r() - 0.5) * 40;
        if (this.path.closest(x, y, -1, 0).dist < R + E + 90) continue;
        tree(c, x, y, 8 + r() * 7);
      }
    }
    // grandstands + garages on the start straight, facing the track
    this.lineProps(c, "raceway_garage", 38, R + E + 26, [this.outward], 0.02, 0.12);
    this.lineProps(c, "raceway_stand_big", 140, R + E + 30, [-this.outward], 0.0, 0.1);
    this.lineProps(c, "raceway_stand", 400, R + E + 30, [this.outward, -this.outward], 0.3, 0.9);
    // tyre walls on the outside of corners
    for (let i = 0; i < path.n; i += 4) {
      const Rc = this.curv[i];
      if (Math.abs(Rc) > 160 || r() < 0.55) continue;
      const side = -Math.sign(Rc);
      const p = path.pts[i], n = path.nrm[i];
      const off = R + E + 14;
      const x = p.x + n.x * off * side, y = p.y + n.y * off * side;
      if (!this.free(x, y, 10, R + E + 4)) continue;
      this.drawSprite(c, "raceway_tyres_wall", x, y, Math.atan2(n.y, n.x) + Math.PI / 2);
      this.placed.push({ x, y, r: 12 });
    }
    this.scatter(c, r, ["raceway_tyres", "raceway_tyres_ring"], 22, R + E + 10, 40);

    // run-off shadow, kerbs, asphalt, edge lines
    this.strokePath(c, (R + E) * 2 + 14, "rgba(4,2,16,0.4)");
    this.strokePath(c, (R + E) * 2, t.edgeB);
    for (const side of [1, -1]) this.band(c, R, R + E, side, (i) => (Math.floor(i / 3) % 2 ? t.edgeA : null));
    this.strokePath(c, R * 2, this.noise(c, "gp_asphalt", [27, 27, 48], 10, 3, 0));
    for (const side of [1, -1]) {
      this.trace(c, R - 4, side);
      c.strokeStyle = "rgba(220,225,255,0.5)";
      c.lineWidth = 1.6;
      c.stroke();
    }
    // floodlight pools
    c.save();
    c.globalCompositeOperation = "lighter";
    const step = Math.round(210 / (path.length / path.n));
    for (let i = 0, k = 0; i < path.n; i += step, k++) {
      const side = k % 2 ? 1 : -1;
      const p = path.pts[i], n = path.nrm[i];
      const x = p.x + n.x * (R + E + 22) * side, y = p.y + n.y * (R + E + 22) * side;
      const g = c.createRadialGradient(x, y, 0, x, y, 120);
      g.addColorStop(0, "rgba(150,190,255,0.2)");
      g.addColorStop(1, "rgba(150,190,255,0)");
      c.fillStyle = g;
      c.beginPath(); c.arc(x, y, 120, 0, Math.PI * 2); c.fill();
    }
    c.restore();
    for (let i = 0, k = 0; i < path.n; i += step, k++) {
      const side = k % 2 ? 1 : -1;
      const p = path.pts[i], n = path.nrm[i];
      const x = p.x + n.x * (R + E + 22) * side, y = p.y + n.y * (R + E + 22) * side;
      c.fillStyle = "#0a0614"; c.fillRect(x - 3, y - 3, 6, 6);
      c.fillStyle = "#dff4ff"; c.fillRect(x - 2, y - 2, 4, 4);
    }
  }

  /**
   * Neon City: an elevated highway over a dark city where all colour comes from light.
   * Drab rooftops; glowing streets with light pools and car light-trails; buildings with height
   * (roof + one lit wall, warm at street level, cool at the top) — taller downtown near the track;
   * neon signage; haze on the far city; lamps and corner chevrons on the highway.
   */
  private paintNeon(c: CanvasRenderingContext2D, r: () => number, R: number, E: number): void {
    const t = this.def.theme;
    const { path } = this;
    // streets = the base; blocks sit on top
    c.fillStyle = "#0f0b1e";
    c.fillRect(this.minX, this.minY, this.w, this.h);
    const B = 96, ST = 20;
    const gx0 = Math.floor(this.minX / B) * B, gy0 = Math.floor(this.minY / B) * B;
    const gx1 = this.minX + this.w, gy1 = this.minY + this.h;

    // street light pools at intersections + light trails along street segments
    c.save();
    c.globalCompositeOperation = "lighter";
    for (let x = gx0; x < gx1 + B; x += B) {
      for (let y = gy0; y < gy1 + B; y += B) {
        const ix = x - ST / 2, iy = y - ST / 2;
        const warm = r() < 0.65;
        const g = c.createRadialGradient(ix, iy, 0, ix, iy, 48);
        g.addColorStop(0, warm ? "rgba(255,138,61,0.2)" : "rgba(255,42,109,0.18)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        c.fillStyle = g;
        c.fillRect(ix - 48, iy - 48, 96, 96);
        // light trails: red tail-lights one lane, warm headlights the other
        for (const horiz of [true, false]) {
          if (r() > 0.4) continue;
          const len = B * (0.4 + r() * 0.6), start = r() * (B - len);
          for (const [off, col] of [[-3, "255,60,90"], [3, "255,236,200"]] as const) {
            const ax = horiz ? ix + start : ix + off, ay = horiz ? iy + off : iy + start;
            const bx = horiz ? ax + len : ax, by = horiz ? ay : ay + len;
            c.strokeStyle = `rgba(${col},0.12)`;
            c.lineWidth = 4;
            c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
            c.strokeStyle = `rgba(${col},0.55)`;
            c.lineWidth = 1.2;
            c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
          }
        }
      }
    }
    c.restore();

    // lots: each block split into 1-4 buildings; taller closer to the track (downtown)
    const lots: { x: number; y: number; w: number; h: number; H: number }[] = [];
    for (let bx = gx0; bx < gx1; bx += B) {
      for (let by = gy0; by < gy1; by += B) {
        const w = B - ST, h = B - ST;
        const split = r();
        const parts = split < 0.3 ? [[0, 0, w, h]] : split < 0.65 ? [[0, 0, w / 2 - 2, h], [w / 2 + 2, 0, w / 2 - 2, h]]
          : [[0, 0, w / 2 - 2, h / 2 - 2], [w / 2 + 2, 0, w / 2 - 2, h / 2 - 2], [0, h / 2 + 2, w / 2 - 2, h / 2 - 2], [w / 2 + 2, h / 2 + 2, w / 2 - 2, h / 2 - 2]];
        for (const [sx, sy, sw, sh] of parts) {
          const x = bx + sx, y = by + sy;
          const d = this.path.closest(x + sw / 2, y + sh / 2, -1, 0).dist;
          const f = Math.max(0, 1 - d / 520);
          const H = Math.min(sh * 0.6, 5 + 30 * f * (0.55 + 0.45 * r()) + r() * 5);
          lots.push({ x, y, w: sw, h: sh, H });
        }
      }
    }
    // cast shadows first (sun/sky glow from the top-left), then bodies from back (north) to front
    c.fillStyle = "rgba(2,0,8,0.45)";
    for (const L of lots) c.fillRect(L.x + L.H * 0.45, L.y + L.H * 0.4, L.w, L.h);
    lots.sort((a, b) => a.y + a.h - (b.y + b.h));
    const signs: Sign[] = [];
    for (const L of lots) tower(c, L.x, L.y, L.w, L.h, L.H, r, signs);
    // signs near the track flicker / pulse live; the rest are baked into the texture
    for (const sg of signs) {
      const d = this.path.closest(sg.x + sg.w / 2, sg.y + sg.h / 2, -1, 0).dist;
      if (d < R + E + 6) continue; // hidden under the highway
      const reach = Math.max(sg.w, sg.h) * 1.1 + 6 + Math.max(sg.w, sg.h) / 2;
      // animated signs are drawn every frame on top, so only animate ones whose glow can't touch the road;
      // everything else is baked in BEFORE the highway is painted, so the highway always covers it
      if (d > R + E + reach + 8 && d < 380 && r() < 0.5) {
        sg.anim = r() < 0.4 ? "flicker" : "pulse";
        this.fx.push({ kind: "sign", x: sg.x, y: sg.y, sign: sg });
      } else drawSign(c, sg, 1);
    }

    // hero props on rooftops near the track
    this.scatter(c, r, ["neon_billboard", "neon_tower", "neon_building"], 12, R + E + 40, 220);
    this.scatter(c, r, ["neon_holo", "neon_ac"], 16, R + E + 30, 200);

    // haze: the far city fades back, the track corridor stays crisp
    const fog = document.createElement("canvas");
    fog.width = c.canvas.width;
    fog.height = c.canvas.height;
    const fc = fog.getContext("2d")!;
    fc.setTransform(S, 0, 0, S, -this.minX * S, -this.minY * S);
    fc.fillStyle = "rgba(24,10,52,0.6)";
    fc.fillRect(this.minX, this.minY, this.w, this.h);
    fc.globalCompositeOperation = "destination-out";
    fc.lineJoin = "round";
    fc.lineCap = "round";
    for (const [extra, a] of [[560, 0.2], [420, 0.3], [300, 0.45], [200, 0.65], [110, 1]] as const) {
      fc.beginPath();
      path.pts.forEach((p, i) => (i ? fc.lineTo(p.x, p.y) : fc.moveTo(p.x, p.y)));
      fc.closePath();
      fc.strokeStyle = `rgba(0,0,0,${a})`;
      fc.lineWidth = (R + E) * 2 + extra;
      fc.stroke();
    }
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(fog, 0, 0);
    c.restore();

    // the highway: shadow on the city, pillars, deck side wall, deck
    for (const [w, a] of [[(R + E) * 2 + 26, 0.18], [(R + E) * 2 + 12, 0.25], [(R + E) * 2, 0.3]] as const) {
      c.save();
      c.translate(18, 24);
      this.strokePath(c, w, `rgba(0,0,8,${a})`);
      c.restore();
    }
    const pstep = Math.round(150 / (path.length / path.n));
    for (let i = 0; i < path.n; i += pstep) {
      const p = path.pts[i];
      c.fillStyle = "#07031a";
      c.fillRect(p.x + 4, p.y + 6, 12, 16);
    }
    c.save();
    c.translate(0, 9); // deck thickness, visible on the south side
    this.strokePath(c, (R + E) * 2 + 8, "#1d1238");
    c.restore();
    this.strokePath(c, (R + E) * 2 + 8, "#05030c"); // deck lip
    this.strokePath(c, (R + E) * 2, this.noise(c, "neon_asphalt", [24, 19, 40], 9, 7, 0));
    // lamp posts on the deck edge, throwing warm pools onto the road
    const lstep = Math.round(130 / (path.length / path.n));
    c.save();
    c.globalCompositeOperation = "lighter";
    for (let i = 0, k = 0; i < path.n; i += lstep, k++) {
      const side = k % 2 ? 1 : -1;
      const p = path.pts[i], n = path.nrm[i];
      const x = p.x + n.x * (R + E - 12) * side, y = p.y + n.y * (R + E - 12) * side;
      const g = c.createRadialGradient(x, y, 0, x, y, 30);
      g.addColorStop(0, "rgba(255,214,170,0.16)");
      g.addColorStop(1, "rgba(255,214,170,0)");
      c.fillStyle = g;
      c.fillRect(x - 30, y - 30, 60, 60);
    }
    c.restore();
    for (let i = 0, k = 0; i < path.n; i += lstep, k++) {
      const side = k % 2 ? 1 : -1;
      const p = path.pts[i], n = path.nrm[i];
      const x = p.x + n.x * (R + E + 4) * side, y = p.y + n.y * (R + E + 4) * side;
      c.fillStyle = "#05030c"; c.fillRect(x - 2.5, y - 2.5, 5, 5);
      c.fillStyle = "#ffe6c4"; c.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
    }
    // lane dashes
    this.trace(c);
    c.setLineDash([12, 16]);
    c.strokeStyle = "rgba(240,236,255,0.45)";
    c.lineWidth = 1.8;
    c.stroke();
    c.setLineDash([]);
    // neon barrier rails: light that falls off smoothly onto the road and the deck edge
    for (const [side, rgb] of [[1, "5,217,232"], [-1, "255,42,109"]] as const) {
      c.save();
      c.globalCompositeOperation = "lighter";
      for (let i = 9; i >= 1; i--) {
        this.trace(c, R + E - 1, side);
        c.strokeStyle = `rgba(${rgb},${(0.16 * Math.pow(1 - i / 10, 2)).toFixed(3)})`;
        c.lineWidth = 2 + i * 4.5;
        c.stroke();
      }
      c.restore();
      this.trace(c, R + E - 1, side);
      c.strokeStyle = `rgb(${rgb})`;
      c.lineWidth = 2.4;
      c.stroke();
      this.trace(c, R + E - 1, side);
      c.setLineDash([2, 16]);
      c.strokeStyle = "#f4f0ff";
      c.lineWidth = 3.2;
      c.stroke();
      c.setLineDash([]);
    }
    // neon chevron boards on the outside of tight corners, pointing the way
    const boards: [number, number][] = [];
    for (let i = 0; i < path.n; i++) {
      const Rc = this.curv[i];
      if (Math.abs(Rc) > 130) continue;
      const side = -Math.sign(Rc);
      const p = path.pts[i], n = path.nrm[i];
      const off = R + E + 16;
      const x = p.x + n.x * off * side, y = p.y + n.y * off * side;
      if (boards.some(([bx, by]) => Math.hypot(bx - x, by - y) < 140)) continue;
      if (this.path.closest(x, y, -1, 0).dist < R + E + 8) continue;
      boards.push([x, y]);
      chevrons(c, x, y, Math.atan2(-n.x, n.y), t.edgeA);
    }
  }

  /**
   * Sunset Canyon, done the classic top-down way: a smooth packed-sand road on the canyon floor
   * whose edges blend softly into loose sand, a rock + fence line marking the barrier, and the
   * canyon itself as raised mesas (sunlit top, one dark cliff face, soft cast shadow).
   */
  private paintCanyon(c: CanvasRenderingContext2D, r: () => number, R: number, E: number): void {
    const { path } = this;
    // mesas first (they sit on the floor; road and props are drawn after)
    const mesas: { pts: [number, number][]; h: number }[] = [];
    for (let t = 0; t < 900 && mesas.length < 12; t++) {
      const cx = this.minX + r() * this.w, cy = this.minY + r() * this.h;
      const rad = 40 + r() * 90;
      const k = 30;
      const [p1, p2, p3] = [r() * 10, r() * 10, r() * 10];
      const stretch = 0.6 + r() * 0.5, rot = r() * Math.PI;
      const pts: [number, number][] = [];
      for (let i = 0; i < k; i++) {
        const a = (i / k) * Math.PI * 2;
        // organic outline: a few low harmonics + jitter, then stretched and rotated
        const rr = rad * (0.82 + 0.13 * Math.sin(a * 2 + p1) + 0.08 * Math.sin(a * 3 + p2) + 0.05 * Math.sin(a * 5 + p3) + (r() - 0.5) * 0.08);
        const lx = Math.cos(a) * rr, ly = Math.sin(a) * rr * stretch;
        pts.push([cx + lx * Math.cos(rot) - ly * Math.sin(rot), cy + lx * Math.sin(rot) + ly * Math.cos(rot)]);
      }
      const h = 18 + r() * 20;
      // keep the whole mesa (and its face + shadow) clear of the road and of other mesas
      const clear = pts.every(([x, y]) => this.path.closest(x, y + h, -1, 0).dist > R + E + 22 && this.path.closest(x, y, -1, 0).dist > R + E + 22);
      if (!clear || this.path.closest(cx, cy, -1, 0).dist < rad * 0.6 + R + E) continue;
      if (this.placed.some((o) => Math.hypot(o.x - cx, o.y - cy) < o.r + rad + 16)) continue;
      mesas.push({ pts, h });
      this.placed.push({ x: cx, y: cy, r: rad + 10 });
    }
    const poly = (pts: [number, number][], dx: number, dy: number) => {
      c.beginPath();
      pts.forEach(([x, y], i) => (i ? c.lineTo(x + dx, y + dy) : c.moveTo(x + dx, y + dy)));
      c.closePath();
    };
    for (const m of mesas) {
      // soft cast shadow (sun low in the top-left)
      for (const [o, a] of [[1.6, 0.1], [1.3, 0.14], [1.0, 0.18]] as const) {
        poly(m.pts, m.h * o, m.h * o * 1.1);
        c.fillStyle = `rgba(50,10,45,${a})`;
        c.fill();
      }
      // cliff face: stacked slices from the base (dark) up to the rim (warm)
      for (let k = m.h; k > 0; k -= 1.5) {
        const f = k / m.h;
        const col = [Math.round(160 - 90 * f), Math.round(64 - 36 * f), Math.round(60 - 10 * f)];
        poly(m.pts, 0, k);
        c.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        c.fill();
      }
      // sunlit top, rim light and a few strata cracks
      poly(m.pts, 0, 0);
      c.fillStyle = this.pattern(c, "canyon_ground");
      c.fill();
      c.fillStyle = "rgba(255,190,140,0.18)";
      c.fill();
      c.strokeStyle = "rgba(255,205,160,0.75)";
      c.lineWidth = 1.6;
      c.stroke();
    }

    // floor props
    this.scatter(c, r, ["canyon_cactus", "canyon_prickly", "canyon_tumbleweed"], 46, R + E + 14, 180);
    this.scatter(c, r, ["canyon_rocks", "canyon_boulder"], 20, R + E + 20, 160, true);

    // loose-sand shoulder (the slow zone), softly blended into the desert
    for (let w = (R + E) * 2 + 18; w > (R + E) * 2; w -= 4) this.strokePath(c, w, "rgba(214,128,86,0.22)");
    this.strokePath(c, (R + E) * 2, this.noise(c, "loose_sand", [214, 130, 88], 12, 23, 90));
    // packed-sand road, also blended at its edge
    for (let w = R * 2 + 10; w > R * 2; w -= 2.5) this.strokePath(c, w, "rgba(236,170,120,0.3)");
    this.strokePath(c, R * 2, this.noise(c, "packed_sand", [236, 170, 120], 5, 29, 14));
    // faint tyre ruts along the racing direction
    for (const off of [-0.32, 0.32]) {
      this.trace(c, R * Math.abs(off), Math.sign(off));
      c.strokeStyle = "rgba(170,90,62,0.07)";
      c.lineWidth = 6;
      c.stroke();
    }

    // the barrier: rocks, boulders and the odd fence run, placed at random gaps just OUTSIDE the
    // wall line (R + E) so the car can never drive over them, and never overlapping each other
    const spacing = path.length / path.n;
    for (const side of [1, -1]) {
      let i = Math.floor(r() * 10);
      while (i < path.n) {
        const roll = r();
        const Rc = this.curv[i];
        const straight = Math.abs(Rc) > 240;
        const kind = straight && roll < 0.22 ? "fence" : roll < 0.7 ? "rocks" : "boulder";
        const scale = kind === "fence" ? 0.7 : 0.5 + r() * 0.25;
        const info = SPRITES[kind === "fence" ? "canyon_fence" : kind === "rocks" ? "canyon_rocks" : "canyon_boulder"];
        const depth = ((kind === "fence" ? info.uh : Math.max(info.uw ?? info.units, info.uh ?? info.units)) ?? info.units) * scale / 2;
        const reach = ((kind === "fence" ? info.uw : depth * 2) ?? info.units) * (kind === "fence" ? scale / 2 : 0.5);
        const p = path.pts[i], n = path.nrm[i];
        const off = R + E + depth + 2;
        const x = p.x + n.x * off * side, y = p.y + n.y * off * side;
        if (this.free(x, y, reach, R + E + 1, depth)) {
          const name = kind === "fence" ? "canyon_fence" : kind === "rocks" ? "canyon_rocks" : "canyon_boulder";
          const rot = kind === "fence" ? Math.atan2(n.y, n.x) + Math.PI / 2 : r() * Math.PI * 2;
          this.drawSprite(c, name, x, y, rot, scale);
          this.placed.push({ x, y, r: reach });
        }
        i += Math.max(1, Math.round((40 + r() * 70) / spacing)); // random gaps: 40-110 units
      }
    }
  }

  /** Seamless value-noise tile at screen pixel density, cached per name. */
  private noise(c: CanvasRenderingContext2D, name: string, base: [number, number, number], amp: number, seed: number, pebbles = 0): CanvasPattern {
    const tile = (noiseTiles[name] ??= makeNoiseTile(96, base, amp, seed, pebbles));
    const p = c.createPattern(tile, "repeat")!;
    p.setTransform(new DOMMatrix().scale(1 / S));
    return p;
  }

  private startLine(c: CanvasRenderingContext2D): void {
    const { path, def } = this;
    const p0 = path.pts[0], n0 = path.nrm[0];
    const tx = n0.y, ty = -n0.x;
    const cols = 8;
    const sq = (def.roadHalf * 2) / cols;
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < cols; col++) {
        c.fillStyle = (row + col) % 2 === 0 ? "#f4f0ff" : "#14081f";
        const s0 = -def.roadHalf + col * sq, t0 = (row - 1) * sq;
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
}


// ---------------------------------------------------------------- procedural details

const noiseTiles: Record<string, HTMLCanvasElement> = {};

/** Seamless tile: smooth value noise + fine grain (+ optional pebbles), wraps on all edges. */
function makeNoiseTile(size: number, base: [number, number, number], amp: number, seed: number, pebbles: number): HTMLCanvasElement {
  const r = rng(seed * 7717);
  const G = 8;
  const grid = Array.from({ length: G * G }, () => r() - 0.5);
  const at = (gx: number, gy: number) => grid[((gy + G) % G) * G + ((gx + G) % G)];
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d")!;
  const img = c.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * G, fy = (y / size) * G;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      let tx = fx - ix, ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx);
      ty = ty * ty * (3 - 2 * ty);
      const v = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
      const n = v * amp * 1.4 + (r() - 0.5) * amp * 0.8;
      const k = (y * size + x) * 4;
      img.data[k] = base[0] + n;
      img.data[k + 1] = base[1] + n;
      img.data[k + 2] = base[2] + n;
      img.data[k + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  if (pebbles) {
    for (let i = 0; i < pebbles; i++) {
      const x = Math.floor(r() * size), y = Math.floor(r() * size), s = 1 + Math.floor(r() * 2);
      c.fillStyle = r() < 0.5 ? "rgba(255,200,160,0.35)" : "rgba(60,20,30,0.4)";
      c.fillRect(x, y, s, s);
    }
  }
  return cv;
}

/** Round top-down tree canopy, moonlit from the top-left. */
function tree(c: CanvasRenderingContext2D, x: number, y: number, rad: number): void {
  c.fillStyle = "rgba(0,0,14,0.3)";
  c.beginPath(); c.ellipse(x + 3, y + 4, rad, rad * 0.9, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#0c2c33";
  c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#124543";
  c.beginPath(); c.arc(x - rad * 0.15, y - rad * 0.15, rad * 0.72, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#226c62";
  c.beginPath(); c.arc(x - rad * 0.35, y - rad * 0.35, rad * 0.32, 0, Math.PI * 2); c.fill();
}

// ---- neon city pieces ----

type Fx =
  | { kind: "sign"; x: number; y: number; sign: Sign }
  | { kind: "flash"; x: number; y: number; rot: number; w: number; h: number; phase: number };

interface Sign {
  kind: "blade" | "wall" | "roof";
  x: number; y: number; w: number; h: number;
  rgb: string;
  text?: string;
  seed: number;
  anim?: "flicker" | "pulse";
  phase: number;
}

const SIGN_RGB = ["255,42,109", "5,217,232", "255,211,25", "255,138,61", "190,90,255"];

/** Rough sign-font width of a string in ems (Japanese full width, Latin half width). */
const ems = (t: string) => [...t].reduce((a, ch) => a + (ch.charCodeAt(0) > 0x7f ? 1 : 0.55), 0);

function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** 0..1 brightness for animated signs: broken-tube flicker or a slow neon pulse. */
function signIntensity(s: Sign, t: number): number {
  if (s.anim === "flicker") {
    const k = Math.floor(t * 14 + s.phase * 31);
    const burst = Math.sin(t * 0.7 + s.phase) > 0.55; // flickers come in bursts
    return burst && hash(k) < 0.45 ? 0.15 : 1;
  }
  if (s.anim === "pulse") return 0.6 + 0.4 * Math.sin(t * 2.2 + s.phase);
  return 1;
}

function drawSign(c: CanvasRenderingContext2D, s: Sign, k: number): void {
  const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
  const rad = Math.max(s.w, s.h) * 1.1 + 6;
  c.save();
  c.globalCompositeOperation = "lighter";
  const g = c.createRadialGradient(cx, cy, 0, cx, cy, rad);
  g.addColorStop(0, `rgba(${s.rgb},${0.3 * k})`);
  g.addColorStop(1, `rgba(${s.rgb},0)`);
  c.fillStyle = g;
  c.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  c.restore();
  // backing board + tube outline
  c.fillStyle = s.kind === "roof" ? "#120a26" : "#0a0614";
  c.fillRect(s.x, s.y, s.w, s.h);
  c.strokeStyle = `rgba(${s.rgb},${0.25 + 0.75 * k})`;
  c.lineWidth = 0.9;
  c.strokeRect(s.x + 0.5, s.y + 0.5, s.w - 1, s.h - 1);
  c.fillStyle = `rgba(${s.rgb},${0.2 + 0.8 * k})`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  if (s.kind === "blade" && s.text) {
    // vertical sign: one character per cell, top to bottom
    const chars = [...s.text];
    const cell = Math.min(s.w - 2.2, (s.h - 2.5) / chars.length);
    c.font = `${cell.toFixed(2)}px ${SIGN_FONT}, monospace`;
    chars.forEach((ch, i) => c.fillText(ch, cx, s.y + 1.4 + cell * (i + 0.5)));
  } else if (s.text) {
    let size = s.h - 2.6;
    c.font = `${size.toFixed(2)}px ${SIGN_FONT}, monospace`;
    const tw = c.measureText(s.text).width;
    if (tw > s.w - 3) {
      size *= (s.w - 3) / tw;
      c.font = `${size.toFixed(2)}px ${SIGN_FONT}, monospace`;
    }
    c.fillText(s.text, cx, cy + 0.4);
  }
}

/**
 * A city building from above. Roof = the flat top, clearly a surface: blue-grey with a lit
 * parapet rim and rooftop kit. Wall = the side facing the viewer, darker, with rows of windows,
 * warm at street level. A crisp shadow line separates the two. Signs are returned, not drawn.
 */
function tower(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, H: number, r: () => number, signs: Sign[]): void {
  if (w < 8 || h < 10) return;
  H = Math.min(H, h * 0.55);
  const roofH = h - H;
  // wall
  const g = c.createLinearGradient(0, y + roofH, 0, y + h);
  g.addColorStop(0, "#0d0b1d");
  g.addColorStop(1, "#2c1430");
  c.fillStyle = g;
  c.fillRect(x, y + roofH, w, H);
  const winCols = ["#ffcf6b", "#ffcf6b", "#ffb36b", "#9ff6ff", "#ff7bb0"];
  for (let yy = y + roofH + 2; yy < y + h - 3; yy += 3.6) {
    for (let xx = x + 1.8; xx < x + w - 2.6; xx += 3.2) {
      c.fillStyle = "#07050f"; // dark window frame
      c.fillRect(xx, yy, 2.2, 2.4);
      if (r() < 0.38) {
        c.fillStyle = winCols[Math.floor(r() * winCols.length)];
        c.globalAlpha = 0.5 + r() * 0.5;
        c.fillRect(xx + 0.3, yy + 0.3, 1.6, 1.8);
        c.globalAlpha = 1;
      }
    }
  }
  c.fillStyle = "rgba(255,130,80,0.5)"; // street glow on the base
  c.fillRect(x, y + h - 1.2, w, 1.2);
  // crisp edge: the roof overhang shadow at the top of the wall
  c.fillStyle = "rgba(0,0,0,0.55)";
  c.fillRect(x, y + roofH, w, 1.2);

  // roof: flat, cooler and lighter than the wall, with a parapet rim
  const roofs = ["#2a2846", "#2e2b4c", "#272540", "#302a4a"];
  c.fillStyle = "#3c3964";
  c.fillRect(x, y, w, roofH);
  c.fillStyle = roofs[Math.floor(r() * roofs.length)];
  c.fillRect(x + 1.3, y + 1.3, w - 2.6, roofH - 2.6);
  c.fillStyle = "rgba(255,255,255,0.12)";
  c.fillRect(x, y, w, 0.8);
  const big = w > 30 && roofH > 26;
  if (big && r() < 0.1) {
    // helipad
    const hx = x + w / 2, hy = y + roofH / 2, hr = Math.min(w, roofH) * 0.3;
    c.strokeStyle = "rgba(255,211,25,0.8)";
    c.lineWidth = 1;
    c.beginPath(); c.arc(hx, hy, hr, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "rgba(255,211,25,0.8)";
    c.fillRect(hx - hr * 0.35, hy - hr * 0.45, hr * 0.15, hr * 0.9);
    c.fillRect(hx + hr * 0.2, hy - hr * 0.45, hr * 0.15, hr * 0.9);
    c.fillRect(hx - hr * 0.35, hy - hr * 0.08, hr * 0.7, hr * 0.15);
  } else {
    const units = 1 + Math.floor(r() * 4);
    for (let i = 0; i < units; i++) {
      const uw = 3 + r() * 6, uh = 3 + r() * 5;
      if (roofH < uh + 5 || w < uw + 5) break;
      const ux = x + 2.5 + r() * (w - uw - 5), uy = y + 2.5 + r() * (roofH - uh - 5);
      c.fillStyle = "rgba(0,0,0,0.4)";
      c.fillRect(ux + 1, uy + 1.2, uw, uh);
      c.fillStyle = "#45416e";
      c.fillRect(ux, uy, uw, uh);
      c.fillStyle = "#57528a";
      c.fillRect(ux, uy, uw, 0.8);
    }
    if (roofH > 14 && r() < 0.4) {
      const tx = x + 5 + r() * (w - 10), ty = y + 5 + r() * (roofH - 10);
      c.fillStyle = "rgba(0,0,0,0.4)";
      c.beginPath(); c.arc(tx + 1, ty + 1.2, 3.2, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#4a4675";
      c.beginPath(); c.arc(tx, ty, 3.2, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#5f5a92";
      c.beginPath(); c.arc(tx - 0.8, ty - 0.8, 1.4, 0, Math.PI * 2); c.fill();
    }
  }
  if (r() < 0.3) {
    c.fillStyle = "#ff3355"; // aircraft warning light
    c.fillRect(x + w - 3, y + 1.5, 1.6, 1.6);
  }

  // signage
  const rgb = () => SIGN_RGB[Math.floor(r() * SIGN_RGB.length)];
  if (H > 12 && r() < 0.5) {
    // vertical blade sign hanging off a wall corner
    const word = BLADE_WORDS[Math.floor(r() * BLADE_WORDS.length)];
    const left = r() < 0.5, bw = 8;
    const bh = [...word].length * (bw - 2.2) + 3;
    signs.push({ kind: "blade", x: left ? x - 3 : x + w - 5, y: y + roofH - 6, w: bw, h: bh, rgb: rgb(), text: word, seed: 0, phase: r() * 10 });
  }
  if (H > 8 && w > 22 && r() < 0.45) {
    const word = SIGN_WORDS[Math.floor(r() * SIGN_WORDS.length)];
    const sw = Math.min(w - 2, ems(word) * 5.6 + 5);
    signs.push({ kind: "wall", x: x + (w - sw) / 2, y: y + roofH + 1.5, w: sw, h: 8, rgb: rgb(), text: word, seed: 0, phase: r() * 10 });
  }
  if (roofH > 18 && w > 28 && r() < 0.35) {
    const word = SIGN_WORDS[Math.floor(r() * SIGN_WORDS.length)];
    const sw = Math.min(w - 4, ems(word) * 7 + 6);
    signs.push({ kind: "roof", x: x + (w - sw) / 2, y: y + roofH - 13, w: sw, h: 10, rgb: rgb(), text: word, seed: 0, phase: r() * 10 });
  }
}

/** Neon chevron board (">>>") pointing along `angle`. */
function chevrons(c: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.fillStyle = "rgba(2,0,8,0.5)";
  c.fillRect(-14 + 2, -7 + 3, 28, 14);
  c.fillStyle = "#0b0718";
  c.fillRect(-14, -7, 28, 14);
  c.strokeStyle = "#2a2050";
  c.lineWidth = 1;
  c.strokeRect(-14, -7, 28, 14);
  const draw = (lw: number, col: string) => {
    c.strokeStyle = col;
    c.lineWidth = lw;
    c.lineCap = "square";
    c.lineJoin = "miter";
    for (const dx of [-7, 0, 7]) {
      c.beginPath();
      c.moveTo(dx - 3, -4);
      c.lineTo(dx + 2, 0);
      c.lineTo(dx - 3, 4);
      c.stroke();
    }
  };
  c.globalCompositeOperation = "lighter";
  draw(5, color + "55");
  c.globalCompositeOperation = "source-over";
  draw(1.8, color);
  c.restore();
}

// ---------------------------------------------------------------- car sprites

let carSheets: { body: HTMLCanvasElement; ghost: HTMLCanvasElement; shadow: HTMLCanvasElement } | null = null;

function tinted(src: Img, color: string, alpha: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = src.width;
  cv.height = src.height;
  const c = cv.getContext("2d")!;
  c.drawImage(src, 0, 0);
  c.globalCompositeOperation = "source-atop";
  c.globalAlpha = alpha;
  c.fillStyle = color;
  c.fillRect(0, 0, cv.width, cv.height);
  return cv;
}

export function prepareCar(skin: "magenta" | "cyan"): void {
  const img = IMG[`car_${skin}`];
  if (!img) return;
  const body = document.createElement("canvas");
  body.width = img.width;
  body.height = img.height;
  body.getContext("2d")!.drawImage(img, 0, 0);
  carSheets = { body, ghost: tinted(img, "#05d9e8", 0.65), shadow: tinted(img, "#05000f", 1) };
}

// ---------------------------------------------------------------- renderer

export class Renderer {
  ctx: CanvasRenderingContext2D;
  W = 0;
  H = 0;
  private dust: Dust[] = [];
  private stars: [number, number, number][] = [];
  private accent = [5, 217, 232];

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.resize();
  }

  resize(): void {
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const scale = cssW / (VIEW_UNITS * S);
    this.W = Math.round(cssW / scale);
    this.H = Math.round(cssH / scale);
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    const r = rng(42);
    this.stars = Array.from({ length: 90 }, () => [r(), r(), r()]);
  }

  addDust(x: number, y: number, heading: number, color: string): void {
    if (this.dust.length > 120) return;
    const a = heading + Math.PI + (Math.random() - 0.5) * 0.9;
    const sp = 20 + Math.random() * 40;
    this.dust.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.4 + Math.random() * 0.4, size: 2 + Math.random() * 3, color });
  }

  clearDust(): void {
    this.dust = [];
    this.flyers = [];
    this.weeds = [];
  }

  private time = 0;
  private flyers: { x: number; y: number; vx: number; vy: number }[] = [];
  private weeds: { x: number; y: number; vx: number; size: number; rot: number; bob: number }[] = [];

  /** Ambient life: flying cars over Neon City, tumbleweeds across the canyon. Cheap: a handful of sprites. */
  private ambient(art: TrackArt, c: CanvasRenderingContext2D, dt: number, v: { x0: number; y0: number; x1: number; y1: number }): void {
    const style = art.def.theme.style;
    const out = (x: number, y: number, m: number) => x < v.x0 - m || x > v.x1 + m || y < v.y0 - m || y > v.y1 + m;
    if (style === "neon") {
      while (this.flyers.length < 5) {
        const horiz = Math.random() < 0.5, dir = Math.random() < 0.5 ? 1 : -1, sp = 70 + Math.random() * 60;
        this.flyers.push(horiz
          ? { x: dir > 0 ? v.x0 - 40 : v.x1 + 40, y: v.y0 + Math.random() * (v.y1 - v.y0), vx: sp * dir, vy: (Math.random() - 0.5) * 12 }
          : { x: v.x0 + Math.random() * (v.x1 - v.x0), y: dir > 0 ? v.y0 - 40 : v.y1 + 40, vx: (Math.random() - 0.5) * 12, vy: sp * dir });
      }
      c.save();
      c.globalCompositeOperation = "lighter";
      for (const f of this.flyers) {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        const l = Math.hypot(f.vx, f.vy) || 1, ux = f.vx / l, uy = f.vy / l;
        const g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, 10);
        g.addColorStop(0, "rgba(160,240,255,0.35)");
        g.addColorStop(1, "rgba(160,240,255,0)");
        c.fillStyle = g;
        c.fillRect(f.x - 10, f.y - 10, 20, 20);
        c.fillStyle = "#e8fbff";
        c.fillRect(f.x + ux * 3 - 1, f.y + uy * 3 - 1, 2, 2);
        c.fillStyle = "#ff3355";
        c.fillRect(f.x - ux * 3 - 1, f.y - uy * 3 - 1, 2, 2);
      }
      c.restore();
      this.flyers = this.flyers.filter((f) => !out(f.x, f.y, 80));
    } else if (style === "canyon") {
      const img = IMG["canyon_tumbleweed"];
      while (img && this.weeds.length < 3) {
        this.weeds.push({ x: v.x0 - 30 - Math.random() * 200, y: v.y0 + Math.random() * (v.y1 - v.y0), vx: 40 + Math.random() * 35, size: 12 + Math.random() * 8, rot: 0, bob: Math.random() * 6 });
      }
      for (const w of this.weeds) {
        w.x += w.vx * dt;
        w.rot += (w.vx / w.size) * dt * 1.6;
        const hop = Math.abs(Math.sin(this.time * 5 + w.bob)) * 3;
        c.fillStyle = "rgba(60,15,40,0.3)";
        c.beginPath(); c.ellipse(w.x + 2, w.y + 3, w.size * 0.45, w.size * 0.3, 0, 0, Math.PI * 2); c.fill();
        c.save();
        c.translate(w.x, w.y - hop);
        c.rotate(w.rot);
        if (img) c.drawImage(img, -w.size / 2, -w.size / 2, w.size, w.size);
        c.restore();
      }
      this.weeds = this.weeds.filter((w) => w.x < v.x1 + 60);
    }
  }

  drawRace(art: TrackArt, cam: Camera, cars: CarDraw[], dt: number): void {
    const c = this.ctx;
    this.time += dt;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = art.def.theme.void;
    c.fillRect(0, 0, this.W, this.H);
    const ox = Math.round(this.W / 2 - cam.x * S);
    const oy = Math.round(this.H / 2 - cam.y * S);
    c.drawImage(art.live, ox + Math.round(art.minX * S), oy + Math.round(art.minY * S));

    c.setTransform(S, 0, 0, S, ox, oy);
    const view = { x0: cam.x - this.W / 2 / S, y0: cam.y - this.H / 2 / S, x1: cam.x + this.W / 2 / S, y1: cam.y + this.H / 2 / S };
    art.drawFx(c, this.time, view);
    if (dt > 0) this.ambient(art, c, dt, view);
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
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const car of cars) this.drawCar(car, ox, oy);
  }

  private drawCar(car: CarDraw, ox: number, oy: number): void {
    const c = this.ctx;
    const p = car.pose;
    const sx = Math.round(ox + p.x * S), sy = Math.round(oy + p.y * S);
    if (!carSheets) return;
    const { frames, cols, cell } = CAR;
    let a = p.heading % (Math.PI * 2);
    if (a < 0) a += Math.PI * 2;
    const f = Math.round((a / (Math.PI * 2)) * frames) % frames;
    const fx = (f % cols) * cell, fy = Math.floor(f / cols) * cell;
    const half = Math.floor(cell / 2);
    if (car.ghost) {
      c.globalAlpha = 0.45;
      c.drawImage(carSheets.ghost, fx, fy, cell, cell, sx - half, sy - half, cell, cell);
      c.globalAlpha = 1;
      return;
    }
    c.globalAlpha = 0.4;
    c.drawImage(carSheets.shadow, fx, fy, cell, cell, sx - half + 2, sy - half + 3, cell, cell);
    c.globalAlpha = 1;
    c.drawImage(carSheets.body, fx, fy, cell, cell, sx - half, sy - half, cell, cell);
    // Bitmoji driver in the cockpit, kept upright
    if (car.face) {
      const [kx, ky] = CAR.cockpit;
      const cos = Math.cos(p.heading), sin = Math.sin(p.heading);
      const hx = sx + (kx * cos - ky * sin) * S;
      const hy = sy + (kx * sin + ky * cos) * S;
      const rad = 8; // big-head arcade style so the player can actually see their Bitmoji
      c.save();
      c.beginPath();
      c.arc(hx + 1.5, hy + 2, rad + 1.5, 0, Math.PI * 2);
      c.fillStyle = "rgba(5,0,15,0.4)"; // shadow
      c.fill();
      c.beginPath();
      c.arc(hx, hy, rad + 1.5, 0, Math.PI * 2);
      c.fillStyle = "#05d9e8"; // cyan ring matches the car
      c.fill();
      c.beginPath();
      c.arc(hx, hy, rad, 0, Math.PI * 2);
      c.fillStyle = "#f4f0ff";
      c.fill();
      c.clip();
      c.imageSmoothingEnabled = true;
      c.drawImage(car.face, hx - rad * 1.15, hy - rad * 1.1, rad * 2.3, rad * 2.3);
      c.restore();
    }
  }

  /** Menu backdrop: dark purple sky with twinkling stars over a scrolling perspective grid. */
  drawMenuBg(time: number, accentHex: string): void {
    const c = this.ctx;
    const { W, H } = this;
    // ease the accent colour toward the selected track's
    const target = [1, 3, 5].map((i) => parseInt(accentHex.slice(i, i + 2), 16));
    this.accent = this.accent.map((v, i) => v + (target[i] - v) * 0.08);
    const [ar, ag, ab] = this.accent.map(Math.round);
    const acc = (a: number) => `rgba(${ar},${ag},${ab},${a})`;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.imageSmoothingEnabled = false;
    const horizon = Math.round(H * 0.56);
    const sky = c.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, "#07021a");
    sky.addColorStop(0.75, "#1a0838");
    sky.addColorStop(1, "#2c0d55");
    c.fillStyle = sky;
    c.fillRect(0, 0, W, horizon);
    for (const [sx, sy, b] of this.stars) {
      c.globalAlpha = 0.25 + 0.75 * Math.abs(Math.sin(time * (0.4 + b * 1.4) + sx * 20));
      c.fillStyle = b > 0.85 ? acc(1) : "#f4f0ff";
      const s = b > 0.92 ? 2 : 1;
      c.fillRect(Math.floor(sx * W), Math.floor(sy * horizon * 0.95), s, s);
    }
    c.globalAlpha = 1;
    // glow on the horizon
    const glow = c.createLinearGradient(0, horizon - 40, 0, horizon + 10);
    glow.addColorStop(0, acc(0));
    glow.addColorStop(1, acc(0.35));
    c.fillStyle = glow;
    c.fillRect(0, horizon - 40, W, 50);
    // floor + grid
    const floor = c.createLinearGradient(0, horizon, 0, H);
    floor.addColorStop(0, "#1a0838");
    floor.addColorStop(1, "#0b0320");
    c.fillStyle = floor;
    c.fillRect(0, horizon, W, H - horizon);
    c.strokeStyle = acc(1);
    c.lineWidth = 1;
    const phase = (time * 0.5) % 1;
    for (let i = 0; i < 16; i++) {
      const f = Math.pow((i + phase) / 16, 2.2);
      const y = Math.round(horizon + f * (H - horizon)) + 0.5;
      c.globalAlpha = 0.15 + f * 0.75;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
    }
    c.globalAlpha = 0.55;
    for (let i = -14; i <= 14; i++) {
      c.beginPath();
      c.moveTo(W / 2 + i * 5, horizon);
      c.lineTo(W / 2 + i * W * 0.2, H);
      c.stroke();
    }
    c.globalAlpha = 1;
    c.fillStyle = acc(0.9);
    c.fillRect(0, horizon, W, 1);
  }
}

/** Neon outline of a track for its menu card. */
export function drawMinimap(canvas: HTMLCanvasElement, path: TrackPath, color: string, locked: boolean): void {
  const c = canvas.getContext("2d")!;
  const W = (canvas.width = Math.round((canvas.clientWidth || 260) / 2));
  const H = (canvas.height = Math.round((canvas.clientHeight || 140) / 2));
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, W, H);
  const b = path.bounds();
  const k = Math.min((W - 12) / b.w, (H - 12) / b.h);
  const tx = (x: number) => W / 2 + (x - b.cx) * k;
  const ty = (y: number) => H / 2 + (y - b.cy) * k;
  c.beginPath();
  path.pts.forEach((p, i) => (i ? c.lineTo(tx(p.x), ty(p.y)) : c.moveTo(tx(p.x), ty(p.y))));
  c.closePath();
  c.lineJoin = "round";
  c.strokeStyle = locked ? "#2a1f45" : color + "44";
  c.lineWidth = 7;
  c.stroke();
  c.strokeStyle = locked ? "#4a3f6c" : color;
  c.lineWidth = 2;
  c.stroke();
  if (!locked) {
    const p0 = path.pts[0];
    c.fillStyle = "#f4f0ff";
    c.fillRect(Math.round(tx(p0.x)) - 2, Math.round(ty(p0.y)) - 2, 4, 4);
  }
}
