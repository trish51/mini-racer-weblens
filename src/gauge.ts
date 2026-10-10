// gauge.ts — classic analog speedometer drawn on a small canvas.

const MAX_KPH = 260;
const START = Math.PI * 0.8; // dial sweeps 216 degrees, from lower-left to lower-right
const SWEEP = Math.PI * 1.4;

export class Gauge {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private shown = 0; // smoothed needle value

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.resize();
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = this.canvas.clientWidth || 168;
    this.h = this.canvas.clientHeight || 124;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(kph: number): void {
    const c = this.ctx;
    this.shown += (kph - this.shown) * 0.35;
    const v = Math.max(0, Math.min(MAX_KPH, this.shown));
    const cx = this.w / 2;
    const cy = this.h * 0.56;
    const R = Math.min(this.w / 2, this.h * 0.56) - 4;
    const ang = (k: number) => START + (k / MAX_KPH) * SWEEP;

    c.clearRect(0, 0, this.w, this.h);

    // dial face
    c.beginPath();
    c.arc(cx, cy, R, START - 0.08, START + SWEEP + 0.08);
    c.lineTo(cx, cy);
    c.closePath();
    c.fillStyle = "rgba(10, 13, 25, 0.82)";
    c.fill();

    // red zone
    c.beginPath();
    c.arc(cx, cy, R - 5, ang(210), ang(MAX_KPH));
    c.strokeStyle = "#f25c5c";
    c.lineWidth = 5;
    c.stroke();

    // ticks + numbers
    c.font = "800 9px system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (let k = 0; k <= MAX_KPH; k += 10) {
      const a = ang(k);
      const major = k % 40 === 0;
      const r0 = R - (major ? 13 : 9);
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * (R - 3), cy + Math.sin(a) * (R - 3));
      c.strokeStyle = major ? "#f4f5f8" : "rgba(244,245,248,0.45)";
      c.lineWidth = major ? 2 : 1;
      c.stroke();
      if (major) {
        c.fillStyle = "rgba(244,245,248,0.75)";
        c.fillText(String(k), cx + Math.cos(a) * (R - 23), cy + Math.sin(a) * (R - 23));
      }
    }

    // needle
    const a = ang(v);
    c.beginPath();
    c.moveTo(cx - Math.cos(a) * 8, cy - Math.sin(a) * 8);
    c.lineTo(cx + Math.cos(a) * (R - 8), cy + Math.sin(a) * (R - 8));
    c.strokeStyle = "#f25c5c";
    c.lineWidth = 3;
    c.lineCap = "round";
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, 5, 0, Math.PI * 2);
    c.fillStyle = "#f4f5f8";
    c.fill();

    // digital readout
    c.fillStyle = "#f5c542";
    c.font = "900 17px system-ui, sans-serif";
    c.fillText(String(Math.round(kph)), cx, cy + 20);
    c.fillStyle = "rgba(244,245,248,0.55)";
    c.font = "800 8px system-ui, sans-serif";
    c.fillText("KPH", cx, cy + 32);
  }
}
