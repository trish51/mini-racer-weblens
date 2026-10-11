// tracks.ts — track definitions. Points are the spline control points ("calipers"),
// in world units, listed in driving order. The first point is the start/finish line.
// Layouts traced from the design sketches (art/source) and smoothed.
import { P } from "./track";

export interface Theme {
  style: "raceway" | "neon" | "canyon"; // which sprites + edge treatment to use
  accent: string; // UI glow, minimap and menu grid colour for this track
  void: string; // colour outside the painted map
  edgeA: string;
  edgeB: string;
}

export interface TrackDef {
  id: string;
  name: string;
  points: P[];
  roadHalf: number; // drivable half-width
  edge: number; // rough band (slow) before the wall
  laps: number;
  /** Round off corners tighter than this radius (world units). 0 = keep the layout exact. */
  minRadius?: number;
  medals: { gold: number; silver: number; bronze: number }; // ms
  theme: Theme;
}

export const TRACKS: TrackDef[] = [
  {
    id: "nightgp",
    name: "Night GP",
    points: [
      { x: 3, y: 259 }, { x: -465, y: 259 }, { x: -595, y: 209 }, { x: -624, y: 79 }, { x: -580, y: -36 },
      { x: -411, y: -173 }, { x: -213, y: -288 }, { x: -15, y: -338 }, { x: 165, y: -302 }, { x: 345, y: -191 },
      { x: 543, y: -57 }, { x: 672, y: 94 }, { x: 651, y: 223 }, { x: 525, y: 259 },
    ],
    roadHalf: 44,
    edge: 12,
    laps: 1,
    medals: { gold: 11450, silver: 12450, bronze: 14450 },
    theme: { style: "raceway", accent: "#05d9e8", void: "#0d1830", edgeA: "#ff2a6d", edgeB: "#e8e4ff" },
  },
  {
    id: "neoncity",
    name: "Neon City",
    points: [
      { x: -218, y: 236 }, { x: -438, y: 203 }, { x: -531, y: 104 }, { x: -564, y: -17 }, { x: -454, y: -160 },
      { x: -311, y: -231 }, { x: -163, y: -231 }, { x: -80, y: -149 }, { x: 52, y: -138 }, { x: 129, y: -270 },
      { x: 239, y: -358 }, { x: 343, y: -303 }, { x: 360, y: -171 }, { x: 272, y: -6 }, { x: 316, y: 159 },
      { x: 426, y: 280 }, { x: 393, y: 379 }, { x: 206, y: 379 }, { x: 30, y: 291 },
    ],
    roadHalf: 40,
    edge: 10,
    laps: 1,
    minRadius: 95, // city highway: smooth sweeping bends, rails never kink
    medals: { gold: 10900, silver: 11850, bronze: 13750 },
    theme: { style: "neon", accent: "#ff2a6d", void: "#0b0618", edgeA: "#05d9e8", edgeB: "#ff2a6d" },
  },
  {
    id: "canyon",
    name: "Sunset Canyon",
    points: [
      { x: -205, y: 255 }, { x: -405, y: 265 }, { x: -555, y: 205 }, { x: -645, y: 65 }, { x: -530, y: -45 },
      { x: -405, y: -145 }, { x: -230, y: -175 }, { x: -115, y: -115 }, { x: -15, y: 15 }, { x: 85, y: -25 },
      { x: 125, y: -145 }, { x: 220, y: -255 }, { x: 370, y: -345 }, { x: 505, y: -305 }, { x: 505, y: -205 },
      { x: 370, y: -135 }, { x: 265, y: -45 }, { x: 220, y: 75 }, { x: 295, y: 190 }, { x: 220, y: 305 },
      { x: 20, y: 305 }, { x: -105, y: 265 },
    ],
    roadHalf: 38,
    edge: 12,
    laps: 1,
    medals: { gold: 11650, silver: 12650, bronze: 14700 },
    theme: { style: "canyon", accent: "#ff8a3d", void: "#1f0b33", edgeA: "#6e1f4f", edgeB: "#f2884a" },
  },
];

export const DEFAULT_TUNING = {
  maxSpeed: 300,
  accel: 220,
  brake: 400,
  turnRate: 3.2,
  turnSpeedFactor: 0.88,
  edgeSpeedFactor: 0.35,
  wallSpeedFactor: 0.2,
  carRadius: 8,
};

export const KPH_SCALE = 0.8;

/** Car livery: "cyan" (default) or "magenta". Dev setting only, not shown in the game. */
export const CAR_SKIN: "magenta" | "cyan" = "cyan";

/** How far behind the start line the car spawns (world units). */
export const START_BEHIND = 36;
