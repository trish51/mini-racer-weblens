// tracks.ts — track definitions. Points are the spline control points ("calipers"),
// in world units, listed in driving order. The first point is the start/finish line.
import { P } from "./track";

export interface Theme {
  style: "raceway" | "neon" | "canyon"; // decides how edges + props are drawn
  ground: string;
  ground2: string; // secondary ground (stripes / grid / dither)
  road: string;
  edgeA: string;
  edgeB: string;
  accent: string; // UI + minimap colour for this track
}

export interface TrackDef {
  id: string;
  name: string;
  points: P[];
  roadHalf: number; // drivable half-width
  edge: number; // sandy band (slow) before the wall
  laps: number;
  medals: { gold: number; silver: number; bronze: number }; // ms
  theme: Theme;
}

export const TRACKS: TrackDef[] = [
  {
    id: "raceway",
    name: "Raceway",
    points: [
      { x: -500, y: 150 }, { x: 0, y: 220 }, { x: 500, y: 150 }, { x: 600, y: 0 },
      { x: 500, y: -150 }, { x: 0, y: -220 }, { x: -500, y: -150 }, { x: -600, y: 0 },
    ],
    roadHalf: 42,
    edge: 12,
    laps: 1,
    medals: { gold: 10100, silver: 11000, bronze: 12700 },
    theme: { style: "raceway", ground: "#1c6b45", ground2: "#22804f", road: "#34324a", edgeA: "#ff2a6d", edgeB: "#f4f0ff", accent: "#ffd319" },
  },
  {
    id: "neoncity",
    name: "Neon City",
    points: [
      { x: -300, y: 250 }, { x: -50, y: 300 }, { x: 100, y: 120 }, { x: 350, y: 60 }, { x: 420, y: -150 },
      { x: 250, y: -280 }, { x: 30, y: -200 }, { x: -250, y: -280 }, { x: -420, y: -50 },
    ],
    roadHalf: 40,
    edge: 10,
    laps: 1,
    medals: { gold: 8550, silver: 9300, bronze: 10800 },
    theme: { style: "neon", ground: "#12082b", ground2: "#3a1470", road: "#0b0718", edgeA: "#05d9e8", edgeB: "#ff2a6d", accent: "#05d9e8" },
  },
  {
    id: "canyon",
    name: "Canyon Run",
    points: [
      { x: -400, y: 200 }, { x: -200, y: 300 }, { x: 0, y: 150 }, { x: 200, y: 300 }, { x: 400, y: 200 },
      { x: 400, y: -200 }, { x: 200, y: -300 }, { x: 150, y: -80 }, { x: -50, y: -300 }, { x: -300, y: -280 },
    ],
    roadHalf: 38,
    edge: 10,
    laps: 1,
    medals: { gold: 10400, silver: 11400, bronze: 13200 },
    theme: { style: "canyon", ground: "#c4573a", ground2: "#a9442f", road: "#eba46a", edgeA: "#5c1d33", edgeB: "#8a3330", accent: "#ff8a3d" },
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
};

export const KPH_SCALE = 0.8;
