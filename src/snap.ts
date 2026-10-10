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

export async function submitChampionship(totalMs: number): Promise<number | undefined> {
  if (!has("leaderboards")) return undefined;
  try {
    const r = await snapchat.leaderboards.submitScore({ score: Math.round(totalMs), ordering: "ascending" });
    return r.bestScore;
  } catch (e) {
    console.warn("[snap] submitScore failed", e);
    return undefined;
  }
}

export async function showLeaderboard(): Promise<boolean> {
  if (!has("leaderboards")) return false;
  try {
    await snapchat.leaderboards.show();
    return true;
  } catch (e) {
    console.warn("[snap] leaderboard show failed", e);
    return false;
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
