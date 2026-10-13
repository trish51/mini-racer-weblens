<p align="center">
  <img src="docs/icon.png" width="140" alt="Pocket Racer icon: a cyan F1 car drifting over a neon grid" />
</p>

<h1 align="center">Pocket Racer</h1>

<p align="center">
  <b>A synthwave, 16-bit time-trial racer that runs right inside Snapchat.</b><br />
  Built as a Snapchat <b>Web Lens</b> for the Web Lens Game Challenge.
</p>

<!-- PLAY-LINK: replace the two placeholders below once the Lens is approved -->
<p align="center">
  <b>Play on Snapchat:</b> <i>link coming soon</i>
</p>
<p align="center">
  <!-- <img src="docs/snapcode.png" width="180" alt="Snapcode for Pocket Racer: scan in Snapchat to play" /> -->
  <i>Snapcode coming soon. Scan it with the Snapchat camera to play.</i>
</p>

<p align="center">
  <img src="docs/preview.gif" width="270" alt="Gameplay: home screen, track carousel, the first-race hint and countdown, a gold-medal lap of Night GP, then into Neon City" />
  <br /><sub><a href="docs/preview.mp4">Watch the full 37-second gameplay video (MP4, 720×1280)</a></sub>
</p>

## How it plays

The car **always accelerates**. You only steer: **touch and hold the left or right side of the screen**. Kerbs, rails and gravel slow you down, and the outer edge is a wall. Each track is a single flying lap, and the car starts behind the line.

- **3 tracks, getting harder:** Night GP → Neon City → Sunset Canyon. A bronze medal unlocks the next one.
- **Medals:** gold, silver and bronze target times on every track, with an animated medal on the results screen.
- **Ghost racing:** a faded car replays your best lap. A live chip under the timer shows whether you're ahead or behind.
- **Championship:** your best times on all 3 tracks added together. It scores **100 points for every second under 2 minutes** (0:36.20 = 8,380), and that score goes to the Lens's **Snapchat leaderboard**. Faster total, higher score.
- **Your Bitmoji** drives the car.
- **Saved progress:** best times and ghosts are kept with Snapchat's storage.

## Screenshots

| Home | How to play | Countdown | Night GP | Results |
|:---:|:---:|:---:|:---:|:---:|
| <img src="docs/screens/01-home.png" width="150" alt="Home screen with the Night GP track card" /> | <img src="docs/screens/02-how-to-play.png" width="150" alt="How to play panel" /> | <img src="docs/screens/03-countdown.png" width="150" alt="Countdown with the steering hint" /> | <img src="docs/screens/04-night-gp.png" width="150" alt="Racing on Night GP" /> | <img src="docs/screens/05-results-gold.png" width="150" alt="Results screen with a gold medal" /> |

| Neon City | Sunset Canyon | Paused | Championship | Home, all tracks done |
|:---:|:---:|:---:|:---:|:---:|
| <img src="docs/screens/06-neon-city.png" width="150" alt="Racing on the Neon City elevated highway" /> | <img src="docs/screens/07-sunset-canyon.png" width="150" alt="Racing through Sunset Canyon" /> | <img src="docs/screens/08-paused.png" width="150" alt="Pause menu" /> | <img src="docs/screens/09-championship.png" width="150" alt="Championship complete, saved to the leaderboard" /> | <img src="docs/screens/10-home-championship.png" width="150" alt="Home screen showing the championship time and score" /> |

## The tracks

| Track | Setting | Feel |
|---|---|---|
| **Night GP** | Floodlit circuit, grandstands, pit garages, camera flashes in the crowd | Wide and flowing: learn the controls |
| **Neon City** | Elevated highway over a Tokyo-style cyberpunk city, flickering signs, flying cars | Sweeping bends between glowing rails |
| **Sunset Canyon** | Packed-sand road between mesas, tumbleweeds rolling past | Narrow, with a tight hairpin loop: the finale |

## Built with

- **TypeScript + Canvas 2D**, bundled with **Vite**. No game engine. The whole Lens is about 1 MB.
- **Snapchat Web Lens API** (`@snap/web-lens-api`) for the leaderboard, Bitmoji and storage.
- **Pixel art pipeline:** AI-generated concept sheets, cut out, colour-graded into one synthwave palette and pre-rotated by `scripts/build_assets.py`.
- **Tracks:** smooth splines through control points, traced from hand-drawn layout sketches.

## Develop
```bash
npm install
npm run dev        # visit the network URL on your phone
npm run zip        # builds dist/ and writes pocket-racer-weblens.zip (index.html at the zip root)
python3 scripts/build_assets.py   # re-process art/source -> public/sprites (needs numpy, scipy, pillow)
```
Release vs debug: set `DEBUG` in `src/config.ts`. Release builds (`false`) show players only "Leaderboard best: N pts". Debug builds (`true`) add the build number and every leaderboard step, including Snapchat's raw replies.

Dev URL flags:
- `?debug` switches any build into debug mode.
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
| `src/config.ts` | Release / debug switch and build number |
| `src/gauge.ts` | Ring speedometer |
| `src/snap.ts` | Web Lens API: storage, leaderboard, Bitmoji (all fail soft) |
| `src/audio.ts` | Synthesized engine and beeps |

## Fonts
- **Press Start 2P** (titles, numbers) and **Pixelify Sans** (UI text), bundled from npm `@fontsource` (OFL).
- **DotGothic16** (Neon City signs, OFL, licence text at `art/fonts/DotGothic16-OFL.txt`), subset to just the characters in `src/signs.ts` by `python3 scripts/build_sign_font.py`. Re-run it after you edit the sign words.
