# Asking ChatGPT for art this engine can use

Half of this project is the engine. The other half is getting fifteen separately
generated images to look like one city, and that is what this file is for.

Read this section before pasting anything.

## The one thing to understand first

**Image generators cannot produce true pixel art.** They produce a ~1536x1024
picture that *looks* like pixel art: blocks roughly square, roughly on a grid,
colours roughly from the palette you named. "Roughly" is the whole problem. At
4x magnification a block 3.8px wide instead of 4 is a ragged edge, and a colour
two shades off is a patch that visibly does not belong to the city.

So nothing goes straight into `assets/`. Everything goes through:

```
ChatGPT (1536x1024)  ->  tools/conform.py  ->  assets/*.png (384x256)
```

`conform.py` snaps the art to the grid, forces it onto the locked palette, hard-
edges the alpha, and checks the gutter rule. It also *measures* the generation
and prints the numbers, so a bad one is a number you can act on rather than a
vague feeling that something looks off:

```bash
python3 tools/conform.py raw/mid_0.png assets/mid_0.png
#   block size: 4 (1536/384);  measured variance at 4: 0.0
#   palette: mean distance 0.0 (clean)
```

`variance > 6` means the generator did not hold the grid — re-prompt.
`mean distance > 12` means it ignored the palette — re-prompt with the hex list.

## Step 0 — lock the palette before anything else

This is the single biggest lever on coherence, bigger than any wording below.
Generate the palette once, then paste its hex values into every subsequent
prompt, and let `conform.py` quantise everything to exactly those colours.

`assets/palette.png` already holds the placeholder palette. Either keep it, or
regenerate one and replace the file — but **do it first**, because every prompt
in this file quotes it.

The current 23 colours:

```
#0b0f2a #1a1b3d #2d2450 #4a3060   sky, top to horizon
#1c1a38 #262244                   far skyline
#2a2547 #342d55                   mid skyline
#211d3a #2c2648 #3a3158           near facades
#16142b #201d38 #2e2a4a           road, pavement, kerb
#1e1a35 #ffd98a #8ad4ff           window unlit, warm lit, cool lit
#ffb54a #e8f0ff #fff4d6           lamp, star, moon
#ff5fa2 #4fe3ff                   neon
#0a0818                           deepest shadow
```

---

## THE PREAMBLE

Paste this block at the top of **every** prompt below, unchanged. It is what
makes fifteen separate generations belong to one place.

> Pixel art, night city, side-scrolling video game asset.
>
> Output size exactly 1536 x 1024 pixels.
>
> Draw at a logical resolution of 384 x 256. Every art pixel must be a solid
> 4 x 4 block of one colour, aligned to a strict grid starting at the top-left
> corner. No anti-aliasing, no gradients within a block, no soft or feathered
> edges, no semi-transparent pixels, no blur, no bloom, no glow, no drop
> shadows, no outer shading.
>
> Use ONLY these colours, exactly, no others and no intermediate shades:
> #0b0f2a #1a1b3d #2d2450 #4a3060 #1c1a38 #262244 #2a2547 #342d55 #211d3a
> #2c2648 #3a3158 #16142b #201d38 #2e2a4a #1e1a35 #ffd98a #8ad4ff #ffb54a
> #e8f0ff #fff4d6 #ff5fa2 #4fe3ff #0a0818
>
> Flat limited-palette shading only — large flat areas of one colour, with hard
> edges between them. Dithering is allowed only as a deliberate checkerboard of
> two palette colours, never as noise.
>
> No text, no letters, no numbers, no logos, no signatures, no watermark. No
> border, no frame, no vignette, no caption. Fill the entire canvas edge to
> edge with the artwork itself.

---

## THE FIVE HARD RULES

Four of these were learned the hard way on the previous project
(`~/Desktop/dev/interactivecv`, whose own `tools/PROMPTS.md` records the
failures). They are repeated in the preamble but are worth understanding, because
knowing *why* tells you how to phrase a fix when a generation ignores one.

**1. Real alpha, or flat magenta.** Transparent background at alpha 0, subject
fully opaque. If the generator will not produce transparency, ask for a flat
pure `#FF00FF` background — one solid colour, no gradient — and pass
`--key '#FF00FF'` to `conform.py`. Without either, the subject has to be keyed
out by colour, and nothing reliably separates a navy building from a navy sky.

**2. No baked glow, ever.** This engine draws every halo itself, additively, in
`glow()` — which is what lets a lamp warm up as you approach it and a neon tube
buzz. A painted halo cannot dim, cannot pulse, and cannot react. It is also the
single most common thing a generator adds unasked. If one comes back with glow,
that generation is unusable, not merely imperfect.

**3. No shadows.** A drop shadow is a saturated dark that is statistically
indistinguishable from the art's own darks, so it cannot be removed by colour —
only by fragile outline-clipping.

**4. Paired states must differ in one element only.** When you ask for a lit and
an unlit version — a lamp, a shopfront, a vending machine — they must be the
same image with only the lit part changed. If the generator redraws the whole
thing, the object visibly shifts the instant it lights up.

**5. The gutter rule.** *(new to this project, and the one that makes the whole
tiling scheme work.)* The leftmost 32 pixels and rightmost 32 pixels of every
full-width layer must be **empty sky or plain road** — nothing crossing them, no
building, no sign, no railing. That is what lets any tile follow any other
without the generator having to produce a pixel-perfect seamless tile, which it
cannot do. `conform.py` checks this and will tell you which rows are wrong.

## Layer geometry, in generated pixels

Every full-width layer is one 1536 x 1024 image. After conforming it becomes a
384 x 256 tile, drawn so its **bottom edge meets the bottom of the screen**.

| In the generated 1536x1024 image | What it is |
| --- | --- |
| rows 0 – 303 | above the screen. Slack. Sky or nothing. |
| rows 304 – 1023 | the visible band |
| **row 904** | **the ground line — where the character's feet are.** `conform.py` shifts the artwork onto this row automatically, so "standing on a common baseline at the bottom" is enough; what matters is that everything shares ONE baseline, not which row it is |
| rows 904 – 1023 | pavement, kerb, road |
| columns 0 – 31 and 1504 – 1535 | **gutter — must be empty** |

---

# THE PROMPTS

Each is self-contained. Paste the preamble, then the prompt, then run the
`conform.py` line.

## 1. Sky — `assets/sky.png`

> A night sky, and nothing else. Horizontal bands of colour only, going from
> darkest at the top to a warmer city-glow at the bottom: #0b0f2a for the top
> 440 pixels, #1a1b3d for the next 220, #2d2450 for the next 160, #4a3060 for
> the bottom 204. Hard edges between bands, no blending.
>
> Critically: the image must be **completely uniform horizontally**. Every pixel
> in a given row is the same colour as every other pixel in that row. No clouds,
> no stars, no buildings, no light sources, no variation left to right at all.

*Why: uniform rows tile perfectly with no gutter needed, and this layer never
moves, so any horizontal detail in it would sit dead still while the city slid
past behind it.*

```bash
python3 tools/conform.py raw/sky.png assets/sky.png
```

## 2. Stars — `assets/stars.png`

> A field of stars on a fully transparent background. Nothing else in the image
> — no sky colour, no buildings, no moon, no clouds.
>
> Roughly 90 stars, each a single 4x4 block of #e8f0ff, scattered irregularly —
> not in rows, not evenly spaced, with clusters and empty patches. Place them
> only in rows 304 to 760; leave rows 760 to 1024 empty, because city glow
> washes stars out near the horizon. Thin the stars out gradually toward the
> bottom of that range.
>
> No star should be larger than one 4x4 block. No four-pointed sparkles, no
> flares, no halos, no varying brightness — every star is the same flat colour.
> Leave the leftmost 32 and rightmost 32 pixels completely empty.

*Why single flat blocks: the engine twinkles them by varying brightness in
three steps. A star that already has a painted flare cannot be dimmed.*

```bash
python3 tools/conform.py raw/stars.png assets/stars.png
```

Then mark the star positions for the twinkle system (see **Masks**, below).

## 3. Moon — `assets/moon.png`

> A single crescent-lit full moon, centred on a fully transparent background,
> and nothing else in the image.
>
> The moon is a circle exactly 88 pixels across, in #fff4d6, with two or three
> darker maria in #4a3060 inside it. Hard circular edge — a stepped pixel circle,
> not a smooth one.
>
> No glow, no halo, no rays, no corona, no clouds, no stars. The area outside
> the 88-pixel circle must be completely transparent.
>
> Draw the subject as large as it will go, filling most of the canvas. It is
> reduced to its final size afterwards, so bigger is better here.

*The halo is drawn in code and breathes on a 24-second cycle. A painted one
would sit there frozen.*

```bash
python3 tools/conform.py raw/moon.png assets/moon.png --no-gutter --width 22 --height 22
```

## 4. Far skyline — `assets/far.png`

> Distant city towers seen as flat silhouettes, on a fully transparent
> background. Nothing above them, no sky — only the buildings.
>
> These are VERY TALL SKYSCRAPERS far away — 30 to 50 storeys. They must be much
> taller than an ordinary street building: their tops reach into the top quarter
> of the image, and they tower over anything a person would walk past.
>
> A row of simple flat-topped rectangular towers of varying widths and heights,
> standing on a common baseline at the bottom of the artwork. The tallest towers
> reach row 200; the shortest reach row 500. Nothing is shorter than that.
> Use only #1c1a38 and #262244, alternating between neighbouring towers so they
> read as separate masses.
>
> No windows, no lights, no detail of any kind — these are pure silhouettes at
> a great distance. No aerials, no water towers. Everything above the tower tops
> is transparent. Leave the leftmost 32 and rightmost 32 pixels empty.

*One tile only. At 0.15 parallax nobody clocks a repeating silhouette, so this
does not need variants.*

```bash
python3 tools/conform.py raw/far.png assets/far.png
```

## 5. Mid skyline — `assets/mid_0.png`, `mid_1.png`, `mid_2.png`

Generate this prompt **three times**, changing the building arrangement each
time. Three interchangeable tiles are what push the visible repeat out from 1.2
screens to several.

> Mid-distance city towers with windows, on a fully transparent background.
> Nothing above them, no sky.
>
> These are TALL OFFICE TOWERS — 12 to 20 storeys. They must be clearly taller
> than a 5-storey street building, but not as tall as a distant skyscraper.
>
> A row of flat-topped rectangular towers of varying widths (90 to 190 pixels)
> standing on a common baseline at the bottom of the artwork, with tops between
> rows 300 and 620.
> Tower bodies in #2a2547 and #342d55, alternating between neighbours.
>
> Every tower carries a regular grid of small **unlit** windows in #1e1a35, each
> window 8 pixels wide by 12 tall, spaced 20 pixels apart horizontally and 28
> vertically, in neat aligned columns and rows. Leave roughly a quarter of the
> grid positions blank, irregularly, so the grid is not mechanical.
>
> Every single window must be UNLIT — the dark colour #1e1a35 and nothing else.
> Do not light any window. Do not add any warm or bright colour anywhere in this
> image.
>
> Everything above the tower tops is transparent. Leave the leftmost 32 and
> rightmost 32 pixels empty.

*This is rule 4 doing real work. The engine lights windows by filling the exact
window rectangle with a warm colour, so the art it lights **must** be the dark
version — otherwise turning a light off would mean erasing something.*

```bash
for i in 0 1 2; do python3 tools/conform.py raw/mid_$i.png assets/mid_$i.png; done
```

## 6. Near facades — `assets/near_0.png`, `near_1.png`, `near_2.png`

Again, **three times**, varied.

> The fronts of city buildings at street level, on a fully transparent
> background.
>
> These are LOW STREET BUILDINGS — 4 to 6 storeys, the sort of thing you walk
> past on a pavement. They are the SHORTEST of the three building layers and must
> not reach anywhere near the top of the image.
>
> Four to seven building facades side by side, each 160 to 300 pixels wide,
> standing on a common baseline at the bottom of the artwork. Tops between rows
> 560 and 780 — the top third of the image stays completely empty.
> Facades in #211d3a, #2c2648 and #3a3158, alternating between neighbours.
>
> Each facade carries a grid of unlit windows in #1e1a35, 16 pixels wide by 20
> tall, spaced 32 horizontally and 44 vertically. Along the bottom of each
> facade, between rows 824 and 904, a shopfront band in #211d3a containing a row
> of separate unlit shop panes in #1e1a35, each 32 pixels wide and 40 tall with
> 8 pixels of frame between them.
>
> One facade carries a blank rectangular sign panel 72 x 36 pixels in #211d3a,
> mounted near its top — an empty panel with no text and no lettering.
>
> One street lamp: a thin vertical post in #2e2a4a, 8 pixels wide, standing on
> row 904 and rising 136 pixels, with a small horizontal lamp head at the top.
> The lamp head is UNLIT — #1e1a35.
>
> Everything unlit. No warm colours anywhere, no light, no glow. Everything above
> the facade tops is transparent. Leave the leftmost 32 and rightmost 32 pixels
> empty.

*Shop panes are separate rather than one long window on purpose: a lit rectangle
reads as bright in proportion to its **area**, and one unbroken pane the width
of a building turns into a searchlight the moment it lights.*

```bash
for i in 0 1 2; do python3 tools/conform.py raw/near_$i.png assets/near_$i.png; done
```

## 7. Street — `assets/street_0.png`, `street_1.png`, `street_2.png`

**Three times**, varied only slightly.

> A city pavement and road seen straight on, filling the bottom of the image.
> Everything above row 904 is fully transparent — no buildings, no sky, no kerb,
> nothing.
>
> Rows 904 to 936: pavement in #201d38, with thin vertical paving joints in
> #16142b every 44 pixels.
> Rows 936 to 944: a kerb edge in #2e2a4a running the full width.
> Rows 944 to 1024: asphalt road in #16142b, with a dashed centre line in #2e2a4a
> — dashes 24 pixels long with 32-pixel gaps, on row 984.
>
> No cars, no manhole covers, no puddles, no markings other than the centre line.
> The paving joints and road dashes must not touch the leftmost 32 or rightmost
> 32 pixels — end them clear of both edges.

*That last sentence is not padding. The placeholder version of this file put a
6-pixel dash **starting** inside the safe zone and **ending** inside the gutter,
and `conform.py` caught it as a seam that would have repeated every 384 pixels
forever.*

```bash
for i in 0 1 2; do python3 tools/conform.py raw/street_$i.png assets/street_$i.png; done
```

## 8. Foreground — `assets/fg_0.png`, `fg_1.png`

**Twice.** This layer draws *over* the player at 1.35 parallax and sweeps past
fast, so it is deliberately sparse — clutter here reads as noise, not as depth.

> A sparse foreground silhouette strip, on a fully transparent background.
> Everything above row 976 is transparent.
>
> Rows 976 to 1024: a simple railing silhouette in #0a0818 — a horizontal rail
> 8 pixels thick along row 976, with vertical posts 4 pixels wide every 64
> pixels dropping to the bottom of the image.
>
> In one version, add a single silhouetted bin or bollard in #0a0818, about 40
> pixels wide and 80 tall, standing on the bottom edge, positioned well away from
> both side edges.
>
> Pure silhouette — one flat colour, no detail, no highlights, no texture.
> Leave the leftmost 32 and rightmost 32 pixels empty.

```bash
for i in 0 1; do python3 tools/conform.py raw/fg_$i.png assets/fg_$i.png; done
```

## 8b. Foreground foliage — `assets/foliage.png`

Trees and shrubs for the very front of the frame, on the same plane as the
railing above and drawn the same way: **pure silhouette, one colour, no detail
at all**. The existing foreground tile is 100% a single colour, and these have to
sit beside it without looking like a different layer.

They stand on the bottom edge of the screen and rise into it, so the lower part
of each is cropped away in play. Do not compose them to be seen whole.

> Four separate plant silhouettes, side by side on one fully transparent
> background, on a strict grid: cells at columns 0-191, 192-383, 384-575,
> 576-767. Everything from column 768 rightwards is transparent.
>
> Every plant is drawn in flat #0a0818 and no other colour whatsoever. Pure
> black silhouette: no shading, no highlights, no outline, no interior detail,
> no texture, no leaves picked out individually, no trunk markings. A shape
> against nothing, as if lit from behind.
>
> Each plant stands on the bottom edge of its own cell and rises from it —
> nothing floats, and there is no ground, soil, pot, base or shadow drawn.
>
> Cell 1: a tall bare tree, a slim trunk with a few sparse branches.
> Cell 2: a broad leafy tree, a rounded mass of foliage on a short trunk.
> Cell 3: a low rounded shrub, wider than it is tall.
> Cell 4: a cluster of three tall thin grasses or reeds of different heights.
>
> Keep the outlines chunky and simple. At the size these end up, thin twigs
> disappear and fine leaf edges turn to noise — shapes must read from their
> outline alone.
>
> No colour, no gradients, no glow, no text.

*Silhouette is the whole brief, which is unusually easy for a generator to get
right: there is nothing to render, only a shape. Anything that comes back with a
highlight or a second colour has misunderstood it, and is worth re-rolling
rather than conforming.*

```bash
python3 tools/conform.py raw/foliage.png
```

They are placed along the foreground automatically once the file exists.

## 9. Lamp — `assets/lamp.png`  *(OPTIONAL — skip it)*

The engine does not load this. Lamp posts are drawn as part of the
near-facade art (prompt 6) and their bulbs come from that layer's mask, so
there is nothing for a standalone lamp sprite to do. It is kept here for the
day a lamp needs to stand somewhere a facade does not.

> Two versions of the same street lamp, side by side on one fully transparent
> background, on a strict grid: the first occupying columns 0 to 31, the second
> columns 32 to 63. Everything from column 64 rightwards is transparent.
>
> The lamp is a thin vertical post in #2e2a4a, 8 pixels wide and 160 tall,
> standing on the bottom of its cell, with a small horizontal lamp head at the
> top.
>
> The two versions are pixel-for-pixel identical except for the lamp head: unlit
> #1e1a35 in the first, lit #ffb54a in the second. The post, the head housing and
> everything else must be identical between them. No glow around the lit one.
>
> Draw the subject as large as it will go, filling most of the canvas. It is
> reduced to its final size afterwards, so bigger is better here.

```bash
python3 tools/conform.py raw/lamp.png assets/lamp.png --no-gutter --width 384 --height 40
```

## 10. Cars — `assets/car_0.png`, `car_1.png`, `car_2.png`

Three separate generations: two small distant cars and one larger near one.

> A single car in flat side profile, facing right, centred on a fully
> transparent background, and nothing else in the image.
>
> The car is 104 pixels wide and 44 tall *(use 44 x 20 for the two distant
> cars)*. A simple flat silhouette in #3a3158 *(use #262244 and #2a2547 for the
> two distant ones)* — body, cabin, two wheels, nothing more. No windows, no
> detail, no highlights.
>
> A single 4x4 block of #ffd98a at the front bumper for the headlight, and a
> single 4x4 block of #ff5fa2 at the rear for the taillight. No light beams, no
> glow, no reflections, no motion blur.
>
> Draw the subject as large as it will go, filling most of the canvas. It is
> reduced to its final size afterwards, so bigger is better here.

*The engine mirrors the sprite for cars going the other way and draws the
headlight beam itself, so only the right-facing version is needed.*

```bash
python3 tools/conform.py raw/car_2.png assets/car_2.png --no-gutter --width 26 --height 11
```

## 10b. Detailed car with a driver — `assets/car_3.png`

A second near-lane car, more detailed than the three plain ones, with someone
visible at the wheel. It shares the near lane with `car_2`, so the engine picks
between them and the same vehicle does not pass twice in a row.

**One constraint matters more than any styling here.** The engine finds each
car's headlight and taillight by scanning the sprite for their colours, and
positions the glow on whatever it finds. So:

- The **only** warm pixels in the whole sprite may be the headlight.
- The **only** pink pixels may be the taillight.

A driver drawn with a warm skin tone would be read as a second headlight and the
glow would land on their face. The driver has to be a dark silhouette — which is
also what a person behind glass at night actually looks like.

> A single car in flat side profile, facing right, centred on a fully
> transparent background, and nothing else in the image.
>
> The car is 304 pixels wide and 104 tall, drawn at a logical size of 76 by 26
> pixels — a saloon with a slightly sloped bonnet and boot. Body in #3a3158,
> with a darker #211d3a shadow along the bottom of the body and around the two
> wheel arches. A single thin #2c2648 line where the door meets the body, and a
> small #2c2648 wing mirror at the front of the side window.
>
> The side windows are one dark #16142b shape running along the top of the car.
> Inside that window, in silhouette only, the head and shoulders of a driver in
> #211d3a — a rounded head above a shoulder line, facing forward. No face, no
> features, no skin tone, no hands.
>
> A single 4x4 block of #ffd98a at the front for the headlight. A single 4x4
> block of #ff5fa2 at the rear for the taillight.
>
> These two blocks must be the ONLY warm-coloured and the ONLY pink pixels
> anywhere in the image. Everything else — body, glass, driver, wheels, shadows
> — uses the dark palette colours listed above and nothing else.
>
> Flat colour only. No metal, no chrome, no bevels, no gradients, no
> reflections, no highlights, no perspective, no 3D. No light beams, no glow, no
> halo, no motion blur, no ground shadow.

*The engine mirrors the sprite for cars travelling left and draws both light
glows itself, sampled from where it finds those two blocks — so only the
right-facing version is needed, and a painted glow would fight the real one.*

```bash
python3 tools/conform.py raw/car_3.png
```

It joins the near lane automatically once the file exists.

## 10c. Police car — `assets/car_5.png`

A third near-lane vehicle. It moves faster than the others and its roof bar
flashes red and blue — the flashing is done in code, so the art only has to say
where the two lamps are.

Two things differ from the ordinary car prompt, and both matter:

**The lettering will not be legible, and should not try to be.** POLICE at this
size ends up about 48 pixels across on a 76-pixel car. Ask for crisp small text
and a generator produces mangled letterforms that survive the reduction as
noise. Ask for bold blocky capitals filling the door and it reduces into
something that reads as lettering at a glance, which is all it can ever be.

**The roof lamps share a colour with the taillight.** The engine finds a car's
lights by scanning for their colours, so the red roof lamp and the red taillight
would be indistinguishable — except that they are at opposite ends of the
sprite vertically. It splits them by height, so the roof bar must be clearly
above the body and the taillight clearly below it.

> A single police car in flat side profile, facing right, centred on a fully
> transparent background, and nothing else in the image.
>
> The car is 304 pixels wide and 104 tall, drawn at a logical size of 76 by 26
> pixels — a saloon, slightly boxier than an ordinary car. Body in #211d3a with
> a large flat #2e2a4a door panel along the middle of the side.
>
> Across that door panel, the word POLICE in #e8f0ff: bold blocky capitals,
> filling most of the panel, thick heavy strokes with no thin parts. Simple
> letter shapes only — no serifs, no outline, no italics, no badge, no crest.
>
> On the roof, a light bar sitting clearly proud of the roofline: a small dark
> #16142b housing with a #ff5fa2 lamp at its left end and a #4fe3ff lamp at its
> right end, each a solid 8x8 block.
>
> The side windows are one dark #16142b shape. Inside, in silhouette only, the
> head and shoulders of a driver in #211d3a. No face, no features, no skin tone.
>
> A single 4x4 block of #ffd98a at the front for the headlight, and a single
> 4x4 block of #ff5fa2 at the rear for the taillight, both at bumper height near
> the bottom of the body.
>
> Colour discipline, which the engine depends on: the ONLY warm pixels are the
> headlight. The ONLY cyan is the right roof lamp. Pink appears exactly twice —
> the left roof lamp up top, and the taillight down at the bumper — and nowhere
> in between. Everything else uses the dark colours named above.
>
> Flat colour only. No metal, no chrome, no bevels, no gradients, no
> reflections, no highlights, no perspective, no 3D. No light beams, no glow, no
> halo, no motion blur, no ground shadow.

```bash
python3 tools/conform.py raw/car_5.png
```

It joins the near lane on its own once the file exists, at roughly one spawn in
six, moving about 1.7x the speed of ordinary traffic.

## 10d. Bus — `assets/car_6.png`

The largest vehicle on the road. At this scale it is over half the screen long,
which is correct — a bus passing genuinely dominates a street.

**The window colour is load-bearing.** The engine finds a vehicle's headlight by
scanning for warm pixels, so a bus lit warm inside would have dozens of warm
window pixels dragging the headlight's position into the middle of the bus. Lit
in cool blue-white they cannot be confused with it: #8ad4ff sits 117 away from
the headlight colour per channel, and the detector's tolerance is 40.

> A single bus in flat side profile, facing right, centred on a fully
> transparent background, and nothing else in the image.
>
> A single-decker city bus, drawn at a logical size of 160 by 46 pixels — long
> and boxy, with a flat front and rear, a slight overhang at each end, and four
> wheels set well in from the ends.
>
> Body in #2c2648 with a darker #211d3a skirt along the bottom below the window
> line, and a thin #3a3158 line where the roof meets the side.
>
> A row of nine tall windows along the side, evenly spaced, plus a larger
> windscreen at the front and a door with a window at the rear of the near side.
> Every window is lit from inside in flat #8ad4ff. Inside several of them, in
> silhouette only, the head and shoulders of seated passengers in #211d3a — no
> faces, no features, no skin tone.
>
> Above the windscreen, a lit destination panel: a plain rectangle of #8ad4ff
> with no text, letters or numbers in it whatsoever.
>
> A single 4x4 block of #ffd98a at the front bottom corner for the headlight,
> and a single 4x4 block of #ff5fa2 at the rear bottom corner for the taillight.
>
> Colour discipline the engine depends on: the ONLY warm pixels in the image are
> the headlight, and the ONLY pink pixels are the taillight. Every window, the
> destination panel and every other lit surface uses #8ad4ff and nothing else.
>
> Flat colour only. No metal, no chrome, no bevels, no gradients, no
> reflections, no highlights, no perspective, no 3D. No light beams, no glow, no
> halo, no motion blur, no ground shadow.

```bash
python3 tools/conform.py raw/car_6.png
```

It joins the near lane once the file exists — rarer and slower than the cars,
because a bus is an event and it is heavy.

## 11. Neon sign — `assets/neon.png`

The first version of this prompt asked for "abstract tubes only" and got exactly
that: two bare glowing bars with nothing to mount them to. Flat on a wall they
read as sticks hanging in mid-air. A sign needs a **body** — the tubes are only
half of it.

> Four frames of the same small neon shop sign, side by side on one fully
> transparent background, on a strict grid: frames at columns 0-111, 112-223,
> 224-335, 336-447. Everything from column 448 rightwards is transparent.
>
> The sign is a rectangular signboard mounted flat on a wall, wider than it is
> tall: a dark housing in #211d3a filling the frame, with a 4-pixel border in
> #2c2648 around its edge, and two horizontal neon tubes mounted on the front of
> it. Add two small mounting bolts in #2e2a4a at the left and right ends of the
> housing. Abstract tubes only — no letters, no words, no numbers, no symbols.
>
> Frame 1: both tubes fully lit in #ff5fa2.
> Frame 2: both tubes fully lit in #4fe3ff.
> Frame 3: both tubes completely unlit — the dark housing and its border are
> still there, only the tubes go out.
> Frame 4: both tubes lit in #ff5fa2 but only the left half of each tube; the
> right half is unlit.
>
> **The housing, its border and the bolts must be pixel-for-pixel identical in
> all four frames.** Only the tubes change. Copy the first frame exactly and
> change nothing but the tubes.
>
> The housing fills its frame edge to edge — no transparent margin around it.
> No glow, no halo, no flare, no light spilling onto anything.

*Why the housing must not change between frames: the engine cross-fades and
flickers these four frames in place. Anything that moves between them makes the
whole sign jump every time it buzzes.*

*Why no glow: every halo in this game is drawn additively in code, sampled from
the tube colour in the art itself. A painted one cannot flicker with the tube.*

```bash
python3 tools/conform.py raw/neon.png
```

The engine checks whether the art has a housing by looking at whether each
frame's outer edge is opaque. Once yours does, it stops drawing the stand-in
panel automatically — no code change needed.

## 12. Interactable props — `assets/props.png`

> Three objects, each drawn twice — dormant then active — laid out side by side
> in six equal cells on one fully transparent background. Each cell is 64 pixels
> wide and 104 tall, on a strict grid starting at the left edge. Everything from
> column 384 rightwards is transparent.
>
> Cells 1 and 2: a shop doorway. A recessed door frame in #211d3a with a glass
> panel. Dormant: the panel is #1e1a35. Active: the panel is #ffd98a.
> Cells 3 and 4: a vending machine. A tall cabinet in #3a3158 with a display
> window. Dormant: the window is #1e1a35. Active: the window is #4fe3ff.
> Cells 5 and 6: a seated street busker with an instrument. Figure in #2c2648,
> face in #ffd98a. Dormant: the instrument is #3a3158. Active: it is #ff5fa2.
>
> Within each pair the two cells must be pixel-for-pixel identical except for the
> one element named. Every object stands on the bottom edge of its cell. No glow.
>
> Draw the subject as large as it will go, filling most of the canvas. It is
> reduced to its final size afterwards, so bigger is better here.

```bash
python3 tools/conform.py raw/props.png assets/props.png --no-gutter --width 96 --height 26
```

## 12b. Bus stop and bench — `assets/furniture.png`

Street furniture standing on the pavement, at the same scale as everything else
on it. The character is 30 pixels tall, which puts a metre at about 17 — so a
bus shelter is genuinely taller than he is, and a bench comes to his knee.

> Two separate objects, side by side on one fully transparent background, on a
> strict grid: cells at columns 0-223 and 224-447. Everything from column 448
> rightwards is transparent.
>
> Both are flat side-on elevations, drawn at a logical size of 56 by 46 pixels
> per cell, and both stand on the bottom edge of their own cell — no ground, no
> kerb, no shadow drawn beneath them.
>
> Cell 1: a bus shelter. A flat roof panel in #2e2a4a supported on two thin
> upright posts, with a back panel of dark glass in #16142b between them, and a
> small rectangular timetable panel in #211d3a mounted on the back panel at
> head height. Roughly 42 pixels tall — taller than a person. On the left post,
> a bus stop flag: a small plain rectangle in #2e2a4a projecting sideways at the
> top of the post. No lettering, no route numbers, no symbols on it.
>
> Cell 2: a park bench in side elevation, about 31 pixels long and 15 tall: a
> horizontal seat and a slatted back, on two simple end supports, all in
> #2e2a4a with #211d3a for the shadowed slats. Simple slats only, no ironwork,
> no scrollwork, no armrest detail.
>
> Flat colour only. No metal, no chrome, no bevels, no gradients, no
> reflections, no highlights, no perspective, no 3D, no text. These are objects
> seen at night from across a street, not products in a catalogue.

*The scale line matters more than it looks. `conform.py` sizes sprites against
what the art contains, so a shelter drawn at the wrong height relative to the
bench will keep that error all the way into the game.*

```bash
python3 tools/conform.py raw/furniture.png
```

They are placed along the pavement automatically once the file exists.

## 13. Character sheet — `assets/main_character.png`

This one is different: it goes through `tools/extract_frames.py`, not straight
into the game. That script finds each pose as a connected component of opaque
pixels and solves a per-frame anchor by silhouette registration, so it does
**not** need the frames on an exact grid. What it needs is clean separation and
honest baselines.

> A pixel-art character sprite sheet on a fully transparent background: a person
> in a dark coat, seen from the side, facing right.
>
> Five rows of poses, each row a separate animation, with at least 60 pixels of
> empty vertical space between rows and at least 40 pixels of empty horizontal
> space between poses. Poses within a row must not touch or overlap each other.
>
> Row 1 — idle, 4 poses: standing, breathing.
> Row 2 — walk, 6 poses: one full two-step walk cycle.
> Row 3 — run, 6 poses: one full two-step run cycle, leaning forward.
> Row 4 — jump, 4 poses: crouch, launch, airborne tuck, landing.
> Row 5 — reaching out with one hand, 2 poses: starting to reach, fully extended.
>
> The character is exactly 128 pixels tall from the sole of the foot to the top
> of the head, in every single pose. **The feet must sit on exactly the same
> horizontal line in every pose in every row.** Only the limbs change between
> poses within a row — the torso and head must be drawn identically, in the same
> position, unless the pose genuinely requires otherwise.
>
> No shadows, no ground, no floor line, no glow, no motion lines, no captions, no
> labels, no numbers, no frame borders or grid lines of any kind.

*The two sentences in bold are the whole reason this works. A drifting baseline
or a torso that moves when only an arm should have has to be solved per frame,
and the previous project's README documents at length how much that costs.*

```bash
python3 tools/conform.py raw/character.png assets/main_character.png --no-gutter \
        --width 384 --height 256
python3 tools/frames                # after editing ROWS in extract_frames.py
```

## 14. Pedestrians — `assets/pedestrians.png`

Optional. Without it the street still has people on it: they borrow the player's
walk cycle, tinted three ways. This replaces them with actual different people.

Like the character sheet, this goes through `tools/extract_frames.py` rather
than straight into the game, so the poses do not need to be on an exact grid --
only cleanly separated with honest baselines.

> A pixel-art sprite sheet of three different people walking, on a fully
> transparent background, each seen from the side and facing right.
>
> Three rows, one person per row, six poses each: one full two-step walk cycle.
> At least 60 pixels of empty vertical space between rows and at least 40 pixels
> of empty horizontal space between poses. Poses must not touch or overlap.
>
> Row 1: a person in a long dark coat, hands in pockets.
> Row 2: a shorter figure in a jacket, carrying a bag at their side.
> Row 3: a person in a hooded top, walking with a slight stoop.
>
> Every person is exactly 128 pixels tall from the sole of the foot to the top
> of the head, in every pose. **The feet must sit on exactly the same horizontal
> line in every pose in every row.** Only the limbs change between poses within
> a row — the torso and head are drawn identically and in the same position.
>
> These are background figures seen at night, so keep them dark and low-contrast
> — they must not draw the eye more than the main character does. No faces, no
> detail smaller than a 4x4 block.
>
> No shadows, no ground, no floor line, no glow, no motion lines, no captions,
> no labels, no frame borders or grid lines of any kind.

```bash
python3 tools/conform.py raw/pedestrians.png
python3 tools/extract_frames.py --sheet assets/pedestrians.png \
        --out src/ped_frames.js --rows ped0:6,ped1:6,ped2:6
```

The game picks the sheet up on its own once both files exist — no code change,
and the tinting stops being applied because there is real variety instead.

## 14b. Old man with a stick — `assets/oldman.png`

Another pedestrian. He walks more slowly than the others, which the engine
handles — the art only has to look like someone who would.

> A pixel-art sprite sheet of one elderly man walking with a walking stick, on a
> fully transparent background, seen from the side and facing right.
>
> One row, six poses: a single full two-step walk cycle. At least 40 pixels of
> empty space between poses. Poses must not touch or overlap.
>
> He is stooped, with a slight forward lean and rounded shoulders, in a long
> dark coat and a flat cap. He holds a thin walking stick in his leading hand
> which plants on the ground with each step and swings forward between steps.
>
> He is exactly 116 pixels tall from the sole of the foot to the top of his cap,
> in every pose — slightly shorter than an upright adult because of the stoop.
> **The feet must sit on exactly the same horizontal line in every pose.** Only
> the limbs and the stick change between poses; the torso and head are drawn
> identically each time.
>
> A background figure at night: dark and low contrast, no face, no features.
> No shadows, no ground, no floor line, no glow, no motion lines, no captions.

```bash
python3 tools/conform.py raw/oldman.png
python3 tools/extract_frames.py --sheet assets/oldman.png \
        --out src/oldman_frames.js --rows walk:6
```

## 14c. Someone walking a dog — `assets/dogwalker.png`

The dog is part of the same sprite, not a second one. At this size a separate
dog would need its own position, its own gait and a lead drawn between two
moving things — for six pixels of animal. Drawing them together means the lead
stays attached for free.

> A pixel-art sprite sheet of one person walking a small dog on a lead, on a
> fully transparent background, seen from the side and both facing right.
>
> One row, six poses: a single full two-step walk cycle. At least 40 pixels of
> empty space between poses. Poses must not touch or overlap.
>
> Each pose contains BOTH figures side by side: the person on the left in a
> knee-length coat, and a small dog trotting ahead of them on the right, with a
> thin taut lead running from the person's hand down to the dog's collar. The
> dog is about a third the person's height, with four legs and a raised tail.
>
> The person is exactly 120 pixels tall from sole to head in every pose. **Both
> the person's feet and the dog's feet must sit on exactly the same horizontal
> line in every pose.** The dog's legs and the person's legs move between poses;
> nothing else does. The dog trots at roughly twice the person's step rate.
>
> Background figures at night: dark and low contrast, no faces, no features, no
> collar detail. No shadows, no ground, no floor line, no glow, no captions.

```bash
python3 tools/conform.py raw/dogwalker.png
python3 tools/extract_frames.py --sheet assets/dogwalker.png \
        --out src/dogwalker_frames.js --rows walk:6
```

## 15. Rooftop sign — `assets/roofsign.png`

The big lit signs that stand on top of city buildings. Structurally different
from the shopfront sign in prompt 11: that one is a board flat on a wall, this
one is a **structure standing on a roof**, with its support frame visible in
silhouette against the sky. Reusing the shopfront sign up there looks exactly
like a shop sign bolted to a parapet, which is why this is its own asset.

Read the size line carefully. Each frame ends up **20 by 18 pixels** in the
game. That is smaller than a postage stamp — there is no room for detail, and
asking for any is how this comes back as a rendered 3D prop instead of pixel
art.

> Four frames of the same rooftop sign, side by side on one fully transparent
> background, on a strict grid: frames at columns 0-79, 80-159, 160-239,
> 240-319. Everything from column 320 rightwards is transparent.
>
> Each frame is a flat, simple, side-on silhouette of a sign standing on a roof,
> drawn at a logical size of 20 by 18 pixels. Bottom half: an open lattice
> support frame in flat #16142b — a few crossed struts, nothing more, with the
> night sky showing through the gaps. Top half: a plain rectangular sign panel
> in flat #211d3a sitting on that frame, with a single horizontal lit bar across
> the middle of the panel.
>
> Frame 1: the lit bar in #ff5fa2.
> Frame 2: the lit bar in #4fe3ff.
> Frame 3: the bar unlit — the panel and lattice are unchanged, only the bar
> goes dark.
> Frame 4: the bar lit in #ff5fa2 across its left half only; the right half dark.
>
> **The lattice and the panel must be pixel-for-pixel identical in all four
> frames.** Only the bar changes. Copy the first frame exactly and change
> nothing else.
>
> Flat silhouette only. Two flat colours for the structure and one for the bar.
> No metal, no bevels, no rivets, no bolts, no highlights, no shading, no
> gradients, no reflections, no perspective, no 3D. This is a distant object at
> night seen as a shape, not a machine seen up close. No text, no letters, no
> numbers, no logos. No glow, no halo, no light spilling onto anything.

*The style warnings are heavier here than in other prompts because this one has
form. The first attempt at prompt 11 asked for a "housing with mounting bolts"
and came back as detailed sci-fi machinery with steel bevels and rivets: the
more an object is described, the harder the model pulls toward its
detailed-prop training and the more the style rules have to fight. Describing a
silhouette rather than a thing is what keeps it in style.*

*Attach an accepted tile -- `assets/mid_0.png` is a good one -- and ask for the
new art to match its style. Generators match a reference far better than they
obey a description.*

```bash
python3 tools/conform.py raw/roofsign.png
python3 tools/extract_lights.py
```

The engine places these on the **widest** roofs it can find, while the aircraft
warning lights go on the **tallest** -- so the two do not compete for the same
rooftops. Nothing happens until `assets/roofsign.png` exists; until then the
skyline just has its warning lights.

---

# Masks

The ambience system needs to know where every window, lamp bulb, star and sign
*is*, so it can light them individually. Two thousand coordinates is not
something anyone types by hand, so `tools/extract_lights.py` reads them from a
mask image per layer: same dimensions, black background, solid marker rectangles
in pure marker colours.

```
#FF00FF window     #00FFFF lamp bulb     #FFFF00 star     #00FF00 neon sign
```

**Do not ask the generator for these.** It will place them approximately, and
approximately is useless — a marker two pixels off means a window lights up
half-overlapping its own frame. There are two reliable routes:

1. **Derive them.** Ask for a "lights on" version of the layer as a second
   generation — identical to the first except every window is `#ffd98a` — and
   infer the rectangles from the bright pixels. This is the better path when the
   generator will hold rule 4.
2. **Draw them.** Open the conformed 384x256 layer in any pixel editor, add a
   layer, and drop solid marker rectangles over the windows. Tedious once per
   tile, exact forever after.

Either way, save as `assets/<layer>_mask_<n>.png` and run:

```bash
python3 tools/extract_lights.py     # -> src/lights.js
```

---

# When a generation comes back wrong

Almost all of them will, the first time. What to say:

| What you got | What to add to the prompt |
| --- | --- |
| A soft halo around the lights | "Absolutely no glow, bloom, halo, corona or light rays anywhere. Lights are flat blocks of solid colour with hard edges." |
| Blurry or ragged block edges | "Every art pixel is a solid 4x4 block of one colour on a strict grid aligned to the top-left corner. Blocky and crisp — like a Super Nintendo game, not like a painting." |
| Colours that aren't in the palette | Re-paste the hex list and add: "Do not invent shades. Do not blend between these colours. Every pixel must be exactly one of the listed hex values." |
| A building crossing the edge | "The leftmost 32 pixels and rightmost 32 pixels must be completely empty — no building, sign, railing or detail may touch or cross either edge." |
| Windows already lit | "Every window is unlit and dark. There is no light anywhere in this image. Do not add any warm, bright or yellow colour." |
| The lit version redrawn, not overlaid | "The two versions must be pixel-for-pixel identical except for the single element named. Copy the first image exactly and change only that element." |
| A caption, label or border | "No text or lettering of any kind. No border, frame or margin — the artwork fills the canvas edge to edge." |
| Buildings at a different scale to the last tile | Attach the previous tile and add: "Match this image exactly for building width, window size, window spacing and overall scale. It must sit seamlessly beside it." |
| A perspective view | "Perfectly flat side-on elevation. No perspective, no vanishing point, no angled walls, no rooftops visible." |
| The three building layers all the same height | This is the most likely thing to go wrong, and it hides two whole layers behind the third. Say it in storeys, not pixels: "these are 30-storey skyscrapers / 15-storey office towers / 5-storey street buildings", and attach the near-facade tile so it has something to be taller than. |

One habit worth more than any of the above: **attach the previous accepted tile
to every follow-up prompt** and ask for the new one to match it. Generators
are far better at matching a reference than at obeying a description.
