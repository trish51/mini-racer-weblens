// audio.ts — tiny synthesized audio (no files): engine hum + countdown beeps.
// AudioContext must be created/resumed inside a user gesture.

let ctx: AudioContext | null = null;
let engineOsc: OscillatorNode | null = null;
let engineGain: GainNode | null = null;
let muted = false;

export function unlockAudio(): void {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 700;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc = ctx.createOscillator();
      engineOsc.type = "sawtooth";
      engineOsc.frequency.value = 50;
      engineOsc.connect(filter).connect(engineGain).connect(ctx.destination);
      engineOsc.start();
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function suspendAudio(): void {
  if (ctx && ctx.state === "running") void ctx.suspend();
}

export function resumeAudio(): void {
  if (ctx && ctx.state === "suspended") void ctx.resume();
}

export function setMuted(m: boolean): void {
  muted = m;
  if (m) engine(0, false);
}

export function isMuted(): boolean {
  return muted;
}

/** speed01: 0..1 of top speed. */
export function engine(speed01: number, on: boolean): void {
  if (!ctx || !engineOsc || !engineGain) return;
  const t = ctx.currentTime;
  engineOsc.frequency.setTargetAtTime(45 + speed01 * 110, t, 0.05);
  engineGain.gain.setTargetAtTime(on && !muted ? 0.05 + speed01 * 0.05 : 0, t, 0.08);
}

export function beep(freq: number, dur = 0.12, vol = 0.15): void {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "square";
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
