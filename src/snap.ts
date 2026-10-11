// snap.ts — everything that talks to Snapchat (Web Lens API). Every call fails soft:
// the game must stay fully playable in a plain browser and on hosts without a capability.
import snapchat from "@snap/web-lens-api";

let ready = false;

// Snapchat bounds how many bridge calls can be in flight (a burst rejects), and the finish line
// used to fire a ghost save, a progress save and the leaderboard submit at once. Every write
// now goes through this one chain, so exactly one call is in flight at a time.
let chain: Promise<unknown> = Promise.resolve();
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export async function initSnap(): Promise<void> {
  sniffBridge();
  try {
    await snapchat.init();
  } catch (e) {
    console.warn("[snap] init failed", e);
  }
  ready = true;
  console.log("[snap] stub:", snapchat.isStub, "leaderboards:", has("leaderboards"),
    "bitmoji:", has("bitmoji"), "storage:", has("storage"));
}

export function has(cap: "leaderboards" | "bitmoji" | "storage"): boolean {
  return ready && snapchat.isSupported(cap);
}

// ---------- storage (persists across launches; falls back to session localStorage) ----------

export async function load<T>(key: string, fallback: T): Promise<T> {
  if (has("storage")) {
    try {
      const r = await snapchat.storage.get(key);
      if (r.found) return r.value as T;
      return fallback;
    } catch (e) {
      console.warn("[snap] storage.get failed", key, e);
    }
  }
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function save(key: string, value: unknown): Promise<void> {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
  if (!has("storage")) return;
  try {
    await queued(() => snapchat.storage.set(key, value));
  } catch (e) {
    console.warn("[snap] storage.set failed", key, e);
  }
}

// ---------- leaderboard (one board per Lens: Championship total, lower is better) ----------
//
// The API wrapper (v0.1.1) resolves submitScore with only {bestScore}, and drops the native
// payload's own `ok` flag. So a score the host refuses looks like a success. We listen to the
// raw bridge traffic as well, to know what Snapchat actually replied.

interface RawReply { t: number; text: string; ok?: boolean; payload?: Record<string, unknown> }
const raw: RawReply[] = [];
let sniffing = false;

function remember(data: unknown): void {
  try {
    const obj = typeof data === "string" ? JSON.parse(data) : data;
    const payload = (obj && typeof obj === "object" && "payload" in obj ? (obj as { payload: unknown }).payload : obj) as Record<string, unknown> | undefined;
    const ok = obj && typeof obj === "object" && "ok" in obj ? Boolean((obj as { ok: unknown }).ok) : undefined;
    raw.push({ t: Date.now(), text: JSON.stringify(obj).slice(0, 160), ok, payload: payload && typeof payload === "object" ? payload : undefined });
    if (raw.length > 12) raw.shift();
  } catch {
    /* not JSON: ignore */
  }
}

function sniffBridge(): void {
  if (sniffing) return;
  sniffing = true;
  const g = window as unknown as {
    snapWebLensBridge?: { addEventListener?: (t: string, f: (e: MessageEvent) => void) => void };
    webkit?: { messageHandlers?: { snapWebLensBridge?: { postMessage: (m: unknown) => unknown } } };
  };
  try {
    // Android: replies arrive as message events on the bridge object.
    g.snapWebLensBridge?.addEventListener?.("message", (e) => remember(e.data));
  } catch { /* ignore */ }
  try {
    // iOS: postMessage returns a promise with the reply.
    const h = g.webkit?.messageHandlers?.snapWebLensBridge;
    if (h) {
      const orig = h.postMessage.bind(h);
      h.postMessage = (m: unknown) => {
        const r = orig(m);
        Promise.resolve(r).then((v) => remember(v), (e) => remember({ ok: false, error: String(e) }));
        return r;
      };
    }
  } catch { /* ignore */ }
}

/** Latest raw reply since `t0` that looks like a leaderboard reply. */
function lastBoardReply(t0: number): RawReply | undefined {
  for (let i = raw.length - 1; i >= 0; i--) {
    const r = raw[i];
    if (r.t < t0) break;
    const p = r.payload ?? {};
    if ("submittedScore" in p || "newScore" in p || r.ok === false) return r;
  }
  return undefined;
}

export interface SubmitResult {
  ok: boolean;
  error?: string; // Snap error code, e.g. ERR_INTERNAL, or REFUSED when the host replied ok:false
  best?: number;
  detail?: string; // short raw reply, for the on-screen status
  mode?: string;
}

async function trySubmit(score: number, ordering: "ascending" | undefined): Promise<SubmitResult> {
  const t0 = Date.now();
  try {
    const params = ordering ? { score, ordering } : { score };
    const r = await queued(() => snapchat.leaderboards.submitScore(params));
    await new Promise((res) => setTimeout(res, 30)); // let the sniffer see the reply
    const rep = lastBoardReply(t0);
    const inner = rep?.payload?.ok;
    console.log("[snap] submitScore", params, "->", r, rep?.text);
    if (inner === false) return { ok: false, error: "REFUSED", detail: rep?.text, mode: ordering ?? "default" };
    return { ok: true, best: r.bestScore, detail: rep?.text, mode: ordering ?? "default" };
  } catch (e) {
    const err = (e as Error)?.message || String(e);
    console.warn("[snap] submitScore failed", err);
    return { ok: false, error: err, detail: lastBoardReply(t0)?.text, mode: ordering ?? "default" };
  }
}

/**
 * Championship points: 100 points per second under 2 minutes,
 * so a 0:36.20 total scores 8,380. Higher is better, like every Web Lens leaderboard that shows
 * scores: Snapchat's panel shows its default high-score-wins board, and lower-is-better ("ascending")
 * submissions land somewhere the panel doesn't show.
 */
export const POINTS_CAP_MS = 120_000;
export function champPoints(totalMs: number): number {
  return Math.max(1, Math.round((POINTS_CAP_MS - totalMs) / 10));
}

/** Submits the championship as points (higher is better, Snapchat's default ordering). Never throws. */
export async function submitChampionship(totalMs: number): Promise<SubmitResult> {
  if (!has("leaderboards")) return { ok: false, error: "UNSUPPORTED" };
  sniffBridge();
  const score = champPoints(totalMs);
  const res = await trySubmit(score, undefined);
  if (res.ok) return res;
  await new Promise((r) => setTimeout(r, 800));
  return trySubmit(score, undefined);
}

/** Opens Snapchat's leaderboard panel. Per Snap's docs, (re)submit the score first so it has data. */
export async function showLeaderboard(totalMs?: number): Promise<SubmitResult> {
  if (!has("leaderboards")) return { ok: false, error: "UNSUPPORTED" };
  let sub: SubmitResult = { ok: true };
  if (totalMs) sub = await submitChampionship(totalMs);
  try {
    await queued(() => snapchat.leaderboards.show());
    return sub;
  } catch (e) {
    const err = (e as Error)?.message || String(e);
    console.warn("[snap] leaderboard show failed", err);
    return { ...sub, ok: false, error: sub.ok ? "SHOW_" + err : sub.error };
  }
}

/** One line for the screen: what Snapchat said about the last submission. */
export function describe(res: SubmitResult): string {
  if (res.ok) {
    const best = res.best !== undefined ? ` · board best ${res.best.toLocaleString("en-US")} pts` : " · no best returned";
    return `✓ Sent to leaderboard${best}`;
  }
  return `Leaderboard not saved: ${res.error}${res.detail ? " · " + res.detail : ""}`;
}

export function snapInfo(): string {
  return `stub:${snapchat.isStub} lb:${has("leaderboards")} v${snapchat.version}`;
}

// ---------- Bitmoji (driver portrait) ----------

export async function loadBitmoji(): Promise<HTMLImageElement | null> {
  if (!has("bitmoji")) return null;
  try {
    const { hasAvatar } = await snapchat.bitmoji.getAvatarInfo();
    if (!hasAvatar) return null;
    const { url } = await snapchat.bitmoji.get2DAvatar({ size: "medium" });
    // URL expires after ~5 min, so load it into an <img> right away and keep the element.
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  } catch (e) {
    console.warn("[snap] bitmoji failed", e);
    return null;
  }
}
