# Flappy Bird

A Flappy Bird clone written in plain JavaScript on an HTML5 canvas. It has no dependencies and no build step.

**Play:** https://hivle.github.io/Flappy-Bird/

## Controls

| Action | Input |
|---|---|
| Flap / start | Space, click, or tap |
| Pause / resume | `P`, the Pause button, or Space while paused |
| Restart | Restart button |

The game pauses on its own when you switch tabs or the window loses focus.

## Running locally

The game loads its assets with `fetch`, so opening `index.html` directly (`file://`) won't work. Serve the folder over HTTP instead:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Project layout

```
index.html     Page shell: canvas, overlay, buttons
style.css      Layout and overlay/button styling
sketch.js      All game code: Sprite, Bird, Pipe classes, state machine, loop
bird.json      Frame coordinates for the bird spritesheet
images/        Background, ground, pipes, bird spritesheet
fonts/         Score font (04b_19)
```

## How it works

- **Fixed timestep.** Physics runs at exactly 60 steps per second no matter what refresh rate the display has. `loop()` adds up the real elapsed time and runs `step()` in 1/60 s slices, while `render()` draws once per animation frame. The game plays at the same speed on 60 Hz and 240 Hz screens.
- **States:** `MENU → PLAYING ⇄ PAUSED → GAMEOVER → MENU`. `setState()` keeps the overlay and buttons in sync with the current state.

## Tuning

The gameplay values are in `sketch.js`, counted per 60 Hz step:

| Value | Where | Default |
|---|---|---|
| Gravity | `Bird` constructor, `gravity` | `0.5` |
| Flap strength | `Bird.up()`, `velocity` | `-8` |
| Wing flap speed | `new Sprite(..., speed)` | `0.25` |
| Pipe speed | `Pipe` constructor, `speed` | `2` |
| Pipe gap | `Pipe` constructor, `150` | `150` px |
| Pipe spawn interval | `maybeSpawnPipe()`, `% 120` | every 120 steps (2 s) |

## Deploying

GitHub Pages serves the site from `main`. When you change `sketch.js`, also change the `?v=` value on its `<script>` tag in `index.html` and the build line logged at the top of `sketch.js`. That stops browsers from running an old cached copy, and the console line tells you which version is live.

## Credits

Based on *Flappy Bird* by Dong Nguyen / .GEARS. The sprites in `images/` come from the original game and belong to their owners; this is a non-commercial fan project. The 04b_19 font is by Yuji Oshimoto. See `fonts/` for the bundled font license files.
