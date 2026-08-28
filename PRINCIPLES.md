# What this project taught us

Written after Night City shipped, for whoever builds the next one — including
future me. Every item here is something that actually went wrong or actually
went right in this codebase, not general advice.

The through-line: **this project's best ideas were all the same idea — turn
judgement calls into measurements.** The palette, the pixel grid, the motion
budget and the conform tool all worked because they produced numbers. The bugs
clustered exactly where we were still eyeballing it: colour, coordinates, and
whether code had run at all.

---

## 1. Never store a bare screen coordinate

Almost every serious late bug traced to literals like `150`, `176`, `180`,
`[172, 179]` scattered across files. Each was a row measured in the 180-row
viewport, but that fact lived only in the author's head.

When a taller viewport arrived, they were unfindable. They were missed **three
separate times**: the first portrait pass, then `hotspots.js` (props floating
76px above the pavement), then `REFLECT_BOTTOM` and both smog bands.

A bare `150` cannot be audited. `GROUND_Y - PROP_H` audits itself.

**Do:** express every vertical position as an offset from a named anchor —
`GROUND_Y`, `HORIZON`, `tileRow(n)`. One module owns the anchors. Add a grep
test that fails on bare vertical literals outside it.

## 2. Build for the hardest target first

Landscape + keyboard was built first; portrait and touch were retrofitted. That
retrofit *is* the bug class in §1 — a hard-coded row was correct for the entire
project right up until it wasn't. Audio arrived late for the same reason and had
to be threaded through a system not designed for it.

**The constraint you add last is the one that breaks everything.** Add the
awkward constraints first, when they are cheap.

## 3. Make every system prove it ran

Five times, code was written and never executed, silently:

- shopfront spill drawn, then painted over by the street layer
- `reflect()` called but never defined
- `drawBirds` never called at all
- pedestrian sheets added to the cast but never to the loader
- a car patch half-applied by a later edit

`node --check` passes on all of these. Worse: when the birds were reported
missing, the spawn *rate* was tuned twice on measurements that were true and
irrelevant — the draw call did not exist. That is measuring the input when the
bug is in the output.

**Do:** a debug overlay from day one that enumerates every subsystem and what it
actually produced this frame. Not "birds enabled" — `birds drawn: 0`.

## 4. Measure colour, never judge it

Four times, opacity was raised when the real problem was a colour too close to
its background:

| symptom | actual cause |
|---|---|
| smog invisible | drawn in the sky's own horizon colour — a lift of 2/255 |
| steam invisible | `#6b6390` measured *darker* than the pavement it rose from |
| shopfront spill invisible | alpha 0.34 spread over 5 falling steps → 0 bright pixels |
| clouds invisible | 21 luminance points from the sky behind them |

Every one was found in seconds by sampling the canvas and comparing luminance.
The bus shelter is *still* a silhouette darker than its wall, found the same way.

**Do:** keep a canvas-luminance probe as a standing tool. If you are choosing a
colour, measure it against what will be behind it.

## 5. Get the dev server right on day one

Two whole categories of phantom bug came from the server, and both looked
exactly like broken application code:

- caching: a regenerated PNG served as a 304, so fixes looked like failures
- no `Range` support: `<audio>` hangs at `readyState 0` forever, no error event,
  no clue. Safari refuses outright.

About a hundred lines removes both. Write it before you write the game.

## 6. Test logic outside the browser

The most valuable tests here were plain Node, driving the audio state machine
against stubbed `<audio>` elements. They caught the braking curve being
geometric rather than sqrt, the loop handover timing, the rejected-`play()`
latch, and the one-shot pool cap — in milliseconds, with no browser.

Meanwhile a great deal of time went into an automation tab that is permanently
`visibilityState: hidden`, where media will not load, CSS transitions do not
advance and `requestAnimationFrame` is paused. Several real-sounding bugs were
environment artifacts, and one correct fix was wrongly dismissed because of them.

**Do:** separate pure logic from rendering so it can be tested headlessly, and
write down early what your test environment *cannot* observe — so you never
mistake its limits for your bugs.

## 7. Assume the platform lies about setters

`HTMLMediaElement.volume` is **read-only on iOS Safari**. It does not throw. It
silently ignores you — and it took the entire mix with it, not just the mute
button. Music, rain, ambience and footsteps all played at full level on top of
each other for as long as that shipped.

**Do:** set a value, read it back, and fall back if it did not take. Prefer the
abstraction that is honoured everywhere (a `GainNode`) over the convenient one.

---

# What went right — copy these wholesale

- **`conform.py` prints numbers.** Block-size variance and mean palette distance
  turn "this generation looks a bit off" into a threshold you can act on. It is
  the reason 22 separately generated images look like one city.
- **The gutter rule.** One constraint — outer 8px of every tile left empty —
  makes infinite tiling work without pixel-perfect continuity.
- **Behaviour derived from the art.** Windows, parapets, perches and shopfronts
  are all found by reading the image. Redraw a building, get new windows free.
- **Seeded per-tile identity.** The same artwork lights differently at different
  positions, so the city is consistent without being memorised.
- **The motion budget as a measured number.** "About 10% of the screen changing"
  only means anything because it is checked.

---

# Day-one checklist for the next one

1. Dev server with no-cache **and** `Range` support.
2. Debug overlay listing every subsystem and its live output count.
3. A canvas-luminance probe for contrast checks.
4. Variable viewport and touch input wired before any content exists.
5. One module owning all coordinate anchors; a test that fails on bare vertical
   literals outside it.
6. Pure logic separated from rendering, with headless tests.
7. The generate → conform → measure pipeline, with thresholds, before the second
   asset is generated.
