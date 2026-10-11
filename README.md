# Pocket Racer

A top-down time-trial racer built as a **Snapchat Web Lens** (Web Lens Game Challenge, deadline Oct 26). The look is synthwave crossed with 16-bit.

The car always accelerates. **Hold the left half** of the screen to steer left and **hold the right half** to steer right. The rough edge slows you down, and the outer edge is a wall. The car starts behind the line, and a lap counts when you cross the line again.

## Game structure
- **3 tracks:** Night GP (easy) → Neon City (medium) → Sunset Canyon (hard). A bronze medal unlocks the next track.
- **Medals:** gold, silver and bronze target times on every track.
- **Live delta chip:** compares against your best-time ghost, or against bronze pace before you've set a time.
- **Ghost:** a replay of your personal best.
- **Championship:** the sum of your best times on all 3 tracks. It's the Lens's single Snapchat leaderboard (lowest wins), locked until all 3 tracks have a time.
- **Bitmoji:** the player's Bitmoji drives the car (shown in the cockpit).
- **Saving:** progress and ghosts are saved with Snap storage, with session storage as a fallback.

## Develop
```bash
npm install
npm run dev        # visit the network URL on your phone
npm run zip        # builds dist/ and writes pocket-racer-weblens.zip (index.html at the zip root)
python3 scripts/build_assets.py   # re-process art/source -> public/sprites (needs numpy, scipy, pillow)
```
Dev URL flags:
- `?inset=120` simulates Snapchat's top overlay.
- `?autopilot` drives the car.
- `?dev` exposes `window.__map(i)`, which exports a full track texture.

## Art pipeline
`art/source` holds the AI-generated sheets. `scripts/build_assets.py`:
- cuts the props off the magenta backgrounds
- makes the ground and road tiles seamless
- grades each theme into one palette: Night GP moonlit, Sunset Canyon gradient-mapped dusk, Neon City as drawn
- builds 64-frame pre-rotated car sheets, so the car stays crisp when it turns

The car (art/source/car-f1.png) is recoloured into two liveries; pick one with `CAR_SKIN` in `src/tracks.ts` (`"magenta"` or `"cyan"`).

## Layout
| File | What |
|---|---|
| `src/track.ts` | Pure math: spline track, car physics, lap/sector tracking |
| `src/tracks.ts` | Track layouts, widths, medal times, theme colours, tuning |
| `src/render.ts` | Canvas renderer: painted track textures from sprites, car sheets, menu backdrop, minimaps |
| `src/sprites.ts` | Sprite loader + generated manifest |
| `src/main.ts` | Game flow, input, HUD, ghosts, results, transitions |
| `src/gauge.ts` | Ring speedometer |
| `src/snap.ts` | Web Lens API: storage, leaderboard, Bitmoji (all fail soft) |
| `src/audio.ts` | Synthesized engine and beeps |

## Fonts
- **Press Start 2P** (titles, numbers) and **Pixelify Sans** (UI text), bundled from npm `@fontsource` (OFL).
- **DotGothic16** (Neon City signs, OFL, licence text at `art/fonts/DotGothic16-OFL.txt`), subset to just the characters in `src/signs.ts` by `python3 scripts/build_sign_font.py`. Re-run it after you edit the sign words.
