// tracks.ts — track definitions. Points are the spline control points ("calipers"),
// in world units, listed in driving order. The first point is the start/finish line.
import { P } from "./track";

export interface TrackDef {
  id: string;
  name: string;
  points: P[];
  roadHalf: number; // drivable half-width
  edge: number; // sandy band (slow) before the wall
  laps: number;
  medals: { gold: number; silver: number; bronze: number }; // ms
  theme: { ground: string; road: string; edge: string; tree: string };
}

export const TRACKS: TrackDef[] = [
  {
    id: "speedway",
    name: "Speedway",
    points: [
      { x: -500, y: 150 }, { x: 0, y: 220 }, { x: 500, y: 150 }, { x: 600, y: 0 },
      { x: 500, y: -150 }, { x: 0, y: -220 }, { x: -500, y: -150 }, { x: -600, y: 0 },
    ],
    roadHalf: 42,
    edge: 12,
    laps: 1,
    medals: { gold: 10100, silver: 11000, bronze: 12700 },
    theme: { ground: "#1d3b2a", road: "#4a4f5c", edge: "#e9e4d8", tree: "#2f7d46" },
  },
  {
    id: "dirtloop",
    name: "Dirt Loop",
    points: [
      { x: -300, y: 250 }, { x: -50, y: 300 }, { x: 100, y: 120 }, { x: 350, y: 60 }, { x: 420, y: -150 },
      { x: 250, y: -280 }, { x: 30, y: -200 }, { x: -250, y: -280 }, { x: -420, y: -50 },
    ],
    roadHalf: 40,
    edge: 10,
    laps: 1,
    medals: { gold: 8550, silver: 9300, bronze: 10800 },
    theme: { ground: "#121a2e", road: "#7a5a3e", edge: "#e8c9a0", tree: "#3f8f4a" },
  },
  {
    id: "hairpins",
    name: "Hairpins",
    points: [
      { x: -400, y: 200 }, { x: -200, y: 300 }, { x: 0, y: 150 }, { x: 200, y: 300 }, { x: 400, y: 200 },
      { x: 400, y: -200 }, { x: 200, y: -300 }, { x: 150, y: -80 }, { x: -50, y: -300 }, { x: -300, y: -280 },
    ],
    roadHalf: 38,
    edge: 10,
    laps: 1,
    medals: { gold: 10400, silver: 11400, bronze: 13200 },
    theme: { ground: "#2b1f17", road: "#5e4632", edge: "#d9b98c", tree: "#6b8f3a" },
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
