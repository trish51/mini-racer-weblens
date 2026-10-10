# Pocket GP

Top-down time-trial racer built as a **Snapchat Web Lens** (Web Lens Game Challenge, deadline Oct 26).

The car always accelerates. **Hold the left half** of the screen to steer left, **hold the right half** to steer right. Hitting the sandy edge slows you down, and the outer edge is a wall.

## Game structure
- **3 tracks**, each harder than the last: Speedway → Dirt Loop → Hairpins. A bronze medal unlocks the next track.
- **Medals** (gold / silver / bronze target times) for every track.
- **Ghost**: you race against a replay of your personal best.
- **Championship** = the sum of your PBs on all 3 tracks. It's the Lens's single Snapchat leaderboard (lowest wins).
- **Bitmoji** driver in the car and on the menu.
- Progress and ghosts are saved with Snap's storage (iOS only for now). Otherwise they fall back to session storage.

## Develop
```bash
npm install
npm run dev        # opens on your network; visit the URL on your phone
npm run zip        # builds dist/ and writes pocket-gp-weblens.zip (index.html at the zip root)
```
Dev URL flags:
- `?inset=120` simulates Snapchat's top overlay.
- `?autopilot` drives the car (for testing and recording the preview video).

## Layout
| File | What |
|---|---|
| `src/track.ts` | Pure math: spline track from control points, car physics, lap/sector tracking |
| `src/tracks.ts` | Track definitions (control points, widths, medal times, colours) and car tuning |
| `src/render.ts` | Canvas 2D: pre-rendered track texture, skid marks, dust, cars |
| `src/main.ts` | Game flow, input, HUD, ghosts, results |
| `src/snap.ts` | Web Lens API: storage, leaderboard, Bitmoji (all fail soft) |
| `src/audio.ts` | Synthesized engine and beeps |

## Adding a track
Add an entry to `TRACKS` in `src/tracks.ts`. The `points` are the spline control points, listed in driving order, and the first point is the start line. Keep corners wide (a radius above ~80 units).
