// gauge.ts — simplified ring speedometer (concept: cyan ring, pink needle, number in the middle).
// Drawn at half resolution so it pixelates like the rest of the game.

const MAX_KPH = 260;
const START = Math.PI * 0.75; // ring opens at the bottom
const SWEEP = Math.PI * 1.5;
const RES = Math.min(window.devicePixelRatio || 1, 2); // full resolution: the number must be easy to read

export class Gauge {
  private ctx: CanvasRenderingContext2D;
  private size = 0;
  private shown = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.resize();
  }

  resize(): void {
    this.size = this.canvas.clientWidth || 120;
    this.canvas.width = Math.round(this.size * RES);
    this.canvas.height = Math.round(this.size * RES);
    this.ctx.setTransform(RES, 0, 0, RES, 0, 0);
  }

  draw(kph: number): void {
    const c = this.ctx;
    const s = this.size;
    this.shown += (kph - this.shown) * 0.35;
    const v = Math.max(0, Math.min(MAX_KPH, this.shown)) / MAX_KPH;
    const cx = s / 2, cy = s / 2, R = s / 2 - 6;
    c.clearRect(0, 0, s, s);

    c.beginPath();
    c.arc(cx, cy, R + 3, 0, Math.PI * 2);
    c.fillStyle = "rgba(10, 4, 30, 0.82)";
    c.fill();

    // ring track + value arc
    c.lineCap = "butt";
    c.beginPath();
    c.arc(cx, cy, R - 4, START, START + SWEEP);
    c.strokeStyle = "rgba(5, 217, 232, 0.22)";
    c.lineWidth = 8;
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, R - 4, START, START + SWEEP * v);
    c.strokeStyle = v > 0.82 ? "#ff2a6d" : "#05d9e8";
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, R + 1, START, START + SWEEP);
    c.strokeStyle = "#05d9e8";
    c.lineWidth = 3;
    c.stroke();

    // needle
    const a = START + SWEEP * v;
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * (R * 0.66), cy + Math.sin(a) * (R * 0.66));
    c.lineTo(cx + Math.cos(a) * (R - 2), cy + Math.sin(a) * (R - 2));
    c.strokeStyle = "#ff2a6d";
    c.lineWidth = 5;
    c.stroke();

    // number + unit
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#f4f0ff";
    c.font = "18px 'Press Start 2P', monospace";
    c.fillText(String(Math.round(kph)), cx, cy + 2);
    c.fillStyle = "#05d9e8";
    c.font = "600 13px 'Pixelify Sans', monospace";
    c.fillText("km/h", cx, cy + 24);
  }
}
