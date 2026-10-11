// snap.ts — everything that talks to Snapchat (Web Lens API). Every call fails soft:
// the game must stay fully playable in a plain browser and on hosts without a capability.
import snapchat from "@snap/web-lens-api";

let ready = false;

export async function initSnap(): Promise<void> {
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
    await snapchat.storage.set(key, value);
  } catch (e) {
    console.warn("[snap] storage.set failed", key, e);
  }
}

// ---------- leaderboard (one board per Lens: Championship total, lower is better) ----------

export interface SubmitResult {
  ok: boolean;
  error?: string; // Snap error code, e.g. ERR_INTERNAL
  best?: number;
}

/** Submits the championship total (ms, lower is better). Retries once; never throws. */
export async function submitChampionship(totalMs: number): Promise<SubmitResult> {
  if (!has("leaderboards")) return { ok: false, error: "UNSUPPORTED" };
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await snapchat.leaderboards.submitScore({ score: Math.round(totalMs), ordering: "ascending" });
      console.log("[snap] submitScore ok", totalMs, r);
      return { ok: true, best: r.bestScore };
    } catch (e) {
      last = (e as Error)?.message || String(e);
      console.warn("[snap] submitScore failed", last);
      await new Promise((res) => setTimeout(res, 1200));
    }
  }
  return { ok: false, error: last || "UNKNOWN" };
}

/** Opens Snapchat's leaderboard panel. Per Snap's docs, (re)submit the score first so it has data. */
export async function showLeaderboard(totalMs?: number): Promise<SubmitResult> {
  if (!has("leaderboards")) return { ok: false, error: "UNSUPPORTED" };
  let sub: SubmitResult = { ok: true };
  if (totalMs) sub = await submitChampionship(totalMs);
  try {
    await snapchat.leaderboards.show();
    return sub;
  } catch (e) {
    const err = (e as Error)?.message || String(e);
    console.warn("[snap] leaderboard show failed", err);
    return { ok: false, error: err };
  }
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
