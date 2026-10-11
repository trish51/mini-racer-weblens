// sprites.ts — loads the processed art from ./sprites (built by scripts/build_assets.py).
import manifest from "./generated/sprites.json";

export interface SpriteInfo {
  kind: "tile" | "strip" | "prop";
  units: number;
  w: number;
  h: number;
  uw?: number; // prop size in world units
  uh?: number;
}

export const SPRITES = manifest.sprites as Record<string, SpriteInfo>;
export const CAR = manifest.car as { frames: number; cols: number; cell: number; units: number; widthUnits: number; cockpit: [number, number] };

export const IMG: Record<string, HTMLImageElement> = {};

function load(name: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      IMG[name] = img;
      resolve();
    };
    img.onerror = () => {
      console.warn("[sprites] failed to load", name);
      resolve();
    };
    img.src = `./sprites/${name}.png`;
  });
}

/** Loads every sprite for the given themes plus both car skins. */
export async function loadSprites(): Promise<void> {
  const names = [...Object.keys(SPRITES), "car_pearl", "car_gunmetal"];
  await Promise.all(names.map(load));
}
