// track.ts — pure track + car math (no DOM). Unit-testable in node.
// Track = closed Catmull-Rom spline through control points ("calipers"),
// resampled to even spacing. Everything lives on the XY plane.

export type P = { x: number; y: number };

export interface Closest {
  index: number; // segment start index on the sampled path
  dist: number; // distance from the centerline
  px: number; // closest point on the centerline
  py: number;
  ox: number; // unit vector from the centerline toward the car
  oy: number;
}

export interface CarState {
  x: number;
  y: number;
  heading: number; // radians, direction = (cos, sin)
  speed: number; // units / second
  trackIdx: number; // last known index on the path (search hint)
}

export interface CarTuning {
  maxSpeed: number;
  accel: number;
  brake: number;
  turnRate: number; // rad / s
  turnSpeedFactor: number; // speed multiplier while steering
  edgeSpeedFactor: number; // speed multiplier on the rough edge band
  wallSpeedFactor: number; // speed cap (fraction of max) when scraping the wall
  carRadius: number; // half the car's width: the wall stops the car's SIDE at the barrier, not its centre
}

export interface StepResult {
  onEdge: boolean;
  hitWall: boolean;
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

export function catmullClosed(ctrl: P[], perSeg: number): P[] {
  const n = ctrl.length;
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ctrl[(i - 1 + n) % n];
    const p1 = ctrl[i];
    const p2 = ctrl[(i + 1) % n];
    const p3 = ctrl[(i + 2) % n];
    for (let s = 0; s < perSeg; s++) {
      const t = s / perSeg;
      out.push({ x: catmull(p0.x, p1.x, p2.x, p3.x, t), y: catmull(p0.y, p1.y, p2.y, p3.y, t) });
    }
  }
  return out;
}

export function resampleClosed(pts: P[], spacing: number): P[] {
  const n = pts.length;
  const lens: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    lens.push(l);
    total += l;
  }
  const count = Math.max(16, Math.round(total / Math.max(spacing, 0.001)));
  const step = total / count;
  const out: P[] = [];
  let seg = 0;
  let segStart = 0;
  for (let k = 0; k < count; k++) {
    const d = k * step;
    while (seg < n - 1 && segStart + lens[seg] < d) {
      segStart += lens[seg];
      seg++;
    }
    const l = lens[seg] || 1;
    const t = Math.min(1, Math.max(0, (d - segStart) / l));
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}


/** Local turning radius at i (circumradius through i-k, i, i+k). */
export function radiusAt(pts: P[], i: number, k = 3): number {
  const n = pts.length;
  const a = pts[(i - k + n) % n], b = pts[i], c = pts[(i + k) % n];
  const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
  const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  return area < 1e-6 ? 1e9 : (ab * bc * ca) / (4 * area);
}

/** Repeatedly smooth only the samples (and their neighbours) where the curve is tighter than minRadius. */
function relaxCorners(pts: P[], minRadius: number, spacing: number): P[] {
  let cur = pts.map((p) => ({ ...p }));
  for (let iter = 0; iter < 400; iter++) {
    const n = cur.length;
    const tight: number[] = [];
    for (let i = 0; i < n; i++) if (radiusAt(cur, i) < minRadius) tight.push(i);
    if (tight.length === 0) break;
    const w = new Float32Array(n);
    for (const i of tight) for (let d = -6; d <= 6; d++) w[(i + d + n) % n] = Math.max(w[(i + d + n) % n], 1 - Math.abs(d) / 7);
    const next = cur.map((p, i) => {
      if (!w[i]) return p;
      const a = cur[(i - 1 + n) % n], b = cur[(i + 1) % n];
      const k = 0.5 * w[i];
      return { x: p.x * (1 - k) + ((a.x + b.x) / 2) * k, y: p.y * (1 - k) + ((a.y + b.y) / 2) * k };
    });
    cur = iter % 20 === 19 ? resampleClosed(next, spacing) : next;
  }
  return resampleClosed(cur, spacing);
}

export class TrackPath {
  pts: P[];
  nrm: P[]; // left-hand unit normal per sample
  n: number;
  length = 0;

  /**
   * @param minRadius optional: round off any corner tighter than this (world units) so offset
   * edges (rails, kerbs) never fold over on the inside of a bend. Only tight spots move.
   */
  constructor(ctrl: P[], spacing: number, minRadius = 0) {
    if (ctrl.length < 3) throw new Error("TrackPath needs at least 3 control points");
    let pts = resampleClosed(catmullClosed(ctrl, 24), spacing);
    if (minRadius > 0) pts = relaxCorners(pts, minRadius, spacing);
    this.pts = pts;
    this.n = this.pts.length;
    this.nrm = [];
    for (let i = 0; i < this.n; i++) {
      const a = this.pts[(i - 1 + this.n) % this.n];
      const b = this.pts[(i + 1) % this.n];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l = Math.hypot(dx, dy) || 1;
      this.nrm.push({ x: -dy / l, y: dx / l });
      const c = this.pts[(i + 1) % this.n];
      this.length += Math.hypot(c.x - this.pts[i].x, c.y - this.pts[i].y);
    }
  }

  tangentAngle(i: number): number {
    const nm = this.nrm[((i % this.n) + this.n) % this.n];
    // tangent = normal rotated -90deg
    return Math.atan2(-nm.x, nm.y);
  }

  bounds(): { cx: number; cy: number; w: number; h: number } {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of this.pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  }

  /** Closest point on the centerline. hint<0 = full search, else search +-window around hint. */
  closest(x: number, y: number, hint: number, window: number): Closest {
    const n = this.n;
    let best: Closest = { index: 0, dist: Infinity, px: 0, py: 0, ox: 0, oy: 0 };
    const from = hint < 0 ? 0 : hint - window;
    const to = hint < 0 ? n - 1 : hint + window;
    for (let k = from; k <= to; k++) {
      const i = ((k % n) + n) % n;
      const a = this.pts[i];
      const b = this.pts[(i + 1) % n];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const ll = abx * abx + aby * aby || 1;
      let t = ((x - a.x) * abx + (y - a.y) * aby) / ll;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const d = Math.hypot(x - px, y - py);
      if (d < best.dist) best = { index: i, dist: d, px, py, ox: 0, oy: 0 };
    }
    if (best.dist > 1e-4) {
      best.ox = (x - best.px) / best.dist;
      best.oy = (y - best.py) / best.dist;
    } else {
      best.ox = this.nrm[best.index].x;
      best.oy = this.nrm[best.index].y;
    }
    return best;
  }
}

// ---------- driving ----------

export function stepCar(
  car: CarState, steer: number, dt: number, path: TrackPath,
  roadHalf: number, edgeWidth: number, tune: CarTuning,
): StepResult {
  const c = path.closest(car.x, car.y, car.trackIdx, 30);
  const onEdge = c.dist > roadHalf;
  let target = tune.maxSpeed;
  if (steer !== 0) target *= tune.turnSpeedFactor;
  if (onEdge) target *= tune.edgeSpeedFactor;
  if (car.speed < target) car.speed = Math.min(target, car.speed + tune.accel * dt);
  else car.speed = Math.max(target, car.speed - tune.brake * dt);

  car.heading += steer * tune.turnRate * dt;
  car.x += Math.cos(car.heading) * car.speed * dt;
  car.y += Math.sin(car.heading) * car.speed * dt;

  const c2 = path.closest(car.x, car.y, c.index, 30);
  const limit = roadHalf + edgeWidth - tune.carRadius;
  let hitWall = false;
  if (c2.dist > limit) {
    car.x = c2.px + c2.ox * limit;
    car.y = c2.py + c2.oy * limit;
    car.speed = Math.min(car.speed, tune.maxSpeed * tune.wallSpeedFactor);
    hitWall = true;
  }
  car.trackIdx = c2.index;
  return { onEdge, hitWall };
}

/** Sector-based lap counting: must pass every sector in order (no shortcuts / reversing). */
export class LapTracker {
  next = 0;
  cur = 0;
  lapsDone = 0;
  /** false until the car first crosses the start line (it spawns behind it). */
  started = false;
  constructor(public sectors: number = 8) {}

  sectorOf(index: number, n: number): number {
    return Math.floor((index * this.sectors) / n) % this.sectors;
  }

  /** Car spawns at `index` (just behind the line, i.e. in the last sector). */
  reset(index: number, n: number): void {
    this.cur = this.sectorOf(index, n);
    this.next = (this.cur + 1) % this.sectors;
    this.lapsDone = 0;
    this.started = false;
  }

  /** Returns true on the frame a lap is completed (crossing the line after a full lap). */
  update(index: number, n: number): boolean {
    const sector = this.sectorOf(index, n);
    if (sector === this.cur) return false;
    // only count a sector when entered from the one before it (driving forward)
    const forward = this.cur === (this.next - 1 + this.sectors) % this.sectors;
    this.cur = sector;
    if (sector !== this.next || !forward) return false;
    const crossedLine = this.next === 0;
    this.next = (this.next + 1) % this.sectors;
    if (!crossedLine) return false;
    if (!this.started) {
      this.started = true; // first crossing = leaving the grid, not a lap
      return false;
    }
    this.lapsDone++;
    return true;
  }

  /** 0..1 progress around the lap (0 until the start line is crossed). */
  progress(index: number, n: number): number {
    return this.started ? index / n : 0;
  }
}
