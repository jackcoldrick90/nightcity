#!/usr/bin/env python3
"""
Turn the layer mask PNGs into src/lights.js.

Nobody hand-codes two thousand window coordinates. Each art layer ships with a
mask at the same dimensions -- black background, solid marker rectangles in
pure marker colours -- and this reads them into a generated table the ambience
system instantiates against.

  #FF00FF window   #00FFFF lamp bulb   #FFFF00 star   #00FF00 neon sign

Markers are axis-aligned rectangles, so this does not need general connected
components: it finds horizontal runs of a marker colour per row, then merges
runs in adjacent rows that overlap in x. Exact for rectangles, and fast.

New art means re-running this. It means no code edits.

There are two ways to get those rectangles, and it prefers the second:

  1. A hand-made mask image, if `<layer>_mask_<n>.png` exists.
  2. Failing that, read them straight out of the layer art by finding runs of the
     unlit-window colour. The palette reserves #1e1a35 for exactly this, and the
     prompts insist every window be drawn in it and left unlit -- so the art
     already carries the information a mask would have carried, and hand-marking
     two thousand windows was never going to happen.

Route 2 is why there is no mask-drawing step in the workflow. It only works
because the palette is locked and the prompt forbids pre-lit windows; if a
generation comes back with warm windows already painted in, its windows cannot
be found this way and it needs re-prompting anyway.

Usage:  python3 tools/extract_lights.py
Requires: pillow, numpy
"""
import os
from collections import Counter

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
OUT = os.path.join(ROOT, "src", "lights.js")

MARKERS = {
    "window": (255, 0, 255),
    "lamp":   (0, 255, 255),
    "star":   (255, 255, 0),
    "neon":   (0, 255, 0),
}

# (layer, [variant stems])
SOURCES = [
    ("stars", ["stars"]),
    ("far",   ["far"]),
    ("mid",   [f"mid_{i}" for i in range(3)]),
    ("near",  [f"near_{i}" for i in range(3)]),
]

STAR_LIT = (0xe8, 0xf0, 0xff)    # the palette slot reserved for a star

# An unlit window used to be found by looking for one exact colour, #1e1a35 --
# the palette slot reserved for it. That worked only while the palette was small
# enough that every dark window in every tile had nowhere else to snap to.
# Widening the palette to 50 harvested colours broke it silently: one tile's
# windows landed on #16112e instead and two thirds of them stopped being found.
#
# So the test is relative, not absolute. A window is a hole that is DARKER THAN
# THE WALL AROUND IT, whatever the wall happens to be, which is true of every
# generation regardless of what palette it was quantised to.
WIN_DARKER_BY = 3               # luminance below the tile's own median
LUM = np.array([0.30, 0.59, 0.11])

# Separating windows from everything else drawn in the same dark colour takes
# two filters, and the second one is the important one.
#
# SHAPE gets rid of the mouldings. The overwhelming majority of false positives
# are one-pixel-tall horizontal dashes -- cornices, sills, ledges, the shadow
# under a canopy -- so requiring two pixels in each direction removes most of
# them at a stroke. Note the aspect is NOT constrained to upright: real
# generations draw windows wider than tall as often as not, and assuming
# otherwise threw away 90% of a good tile.
WIN_MIN, WIN_MAX_W, WIN_MAX_H = 2, 14, 20

# REPETITION gets rid of the rest. Windows come in grids -- dozens of the same
# size in one tile -- while a cornice or a recess is a one-off at whatever size
# it happens to be. So keep only the sizes that recur. This is what makes mask
# images unnecessary: the regularity that makes something read as a window is
# also what makes it findable.
WIN_MIN_REPEATS = 4

# Aircraft warning lights: the red pulses on top of tall towers. Found from the
# silhouette rather than from any marker -- the top of a building is simply the
# topmost opaque pixel in each column, which needs no cooperation from the art.
#
# A tower top is a run of columns at the same height. Parapets and cornices make
# that height wobble by a pixel, so the run tolerates +/-1; requiring exact
# equality found seven roofs in one tile and none at all in two others.
BEACON_TOL = 1          # rows of wobble allowed along one roof
BEACON_MIN_W = 5        # columns; narrower than this is an aerial, not a roof
BEACON_TALLEST = 0.45   # keep only this share of a tile's roofs, the highest ones

# Rooftop signs go on the WIDEST roofs, while the warning lights above go on the
# TALLEST -- so the two never want the same rooftop. A sign needs somewhere to
# stand; a beacon just needs to be high.
# The sign is 20 wide, and the roofs in this art are mostly narrow -- one tile's
# widest is 68px, another's is 12. Anything larger only ever fits one tile in
# three, which is why the sign was specified small rather than the threshold
# lowered to let it overhang.
ROOFSIGN_MIN_W = 18
ROOFSIGN_MAX = 2        # per tile. These are landmarks, not decoration

TOL = 24        # a conformed mask can be a shade off pure; don't demand exact


def rects(mask_bool):
    """Merge horizontal runs across rows into rectangles."""
    h, w = mask_bool.shape
    open_rows = []          # [x0, x1, y0, y1] still growing
    done = []
    for y in range(h):
        row = mask_bool[y]
        runs = []
        x = 0
        while x < w:
            if row[x]:
                x0 = x
                while x < w and row[x]:
                    x += 1
                runs.append((x0, x - 1))
            else:
                x += 1
        nxt = []
        used = [False] * len(runs)
        for r in open_rows:
            hit = -1
            for i, (a, b) in enumerate(runs):
                # Same span, directly below: the rectangle continues.
                if not used[i] and a == r[0] and b == r[1] and r[3] == y - 1:
                    hit = i
                    break
            if hit >= 0:
                used[hit] = True
                r[3] = y
                nxt.append(r)
            else:
                done.append(r)
        for i, (a, b) in enumerate(runs):
            if not used[i]:
                nxt.append([a, b, y, y])
        open_rows = nxt
    done.extend(open_rows)
    return [[r[0], r[2], r[1] - r[0] + 1, r[3] - r[2] + 1] for r in done]


def windows(found):
    """Shape filter, then repetition filter."""
    keep = [r for r in found
            if WIN_MIN <= r[2] <= WIN_MAX_W and WIN_MIN <= r[3] <= WIN_MAX_H]
    freq = Counter((w, h) for _, _, w, h in keep)
    return [r for r in keep if freq[(r[2], r[3])] >= WIN_MIN_REPEATS]


def derive(path, colour, filt=None):
    """Find marker rectangles by exact colour in the layer art itself."""
    px = np.array(Image.open(path).convert("RGBA"))
    hit = (np.abs(px[..., :3].astype(np.int16) - np.array(colour, dtype=np.int16))
           .max(axis=2) <= TOL) & (px[..., 3] == 255)
    found = rects(hit)
    return filt(found) if filt else found


def derive_windows(path):
    """Find windows as the dark holes in a lighter wall."""
    px = np.array(Image.open(path).convert("RGBA"))
    op = px[..., 3] == 255
    if not op.any():
        return []
    lum = px[..., :3] @ LUM
    hit = op & (lum <= np.median(lum[op]) - WIN_DARKER_BY)
    return windows(rects(hit))


def roofs(path):
    """Flat runs along the top of the silhouette, tallest first."""
    px = np.array(Image.open(path).convert("RGBA"))
    op = px[..., 3] > 0
    tops = [int(np.where(op[:, x])[0].min()) if op[:, x].any() else None
            for x in range(op.shape[1])]

    runs, start, ref = [], None, None
    for x in range(len(tops) + 1):
        t = tops[x] if x < len(tops) else None
        if start is None:
            if t is not None:
                start, ref = x, t
        elif t is None or abs(t - ref) > BEACON_TOL:
            if x - start >= BEACON_MIN_W:
                runs.append((ref, start, x - start))
            start, ref = (x, t) if t is not None else (None, None)
    return runs


def beacons(path):
    """One warning light at the centre of each of the tallest roofs."""
    runs = roofs(path)
    if not runs:
        return []
    runs.sort(key=lambda r: r[0])                 # smallest top row = tallest
    keep = runs[:max(1, int(len(runs) * BEACON_TALLEST))]
    # Sit the light just above the parapet, not on it.
    return [[r[1] + r[2] // 2, max(0, r[0] - 2), 1, 1] for r in keep]


def roofsigns(path):
    """One or two of the widest roofs in the tile, as places a sign can stand."""
    runs = [r for r in roofs(path) if r[2] >= ROOFSIGN_MIN_W]
    if not runs:
        return []
    runs.sort(key=lambda r: -r[2])                # widest first
    return [[r[1] + r[2] // 2, r[0], 1, 1] for r in runs[:ROOFSIGN_MAX]]


# Where a word sign stands on a near building.
#
# The first attempt looked for whatever stood proud of the roofline, reasoning
# that a rooftop box is a bump on the silhouette. It is -- but so is every water
# tower, aerial and air-conditioning unit, and those are narrow things high in
# the air with sky all round them. A sign on one reads as floating, because
# nothing visually connects it to the building underneath.
#
# The main roof is the right anchor: the wide flat parapet that a building's top
# row of windows sits below. A sign there is unmistakably ON that building.
ROOFTOP_MIN_W = 28      # a main roof, not a vent or a stair head
ROOFTOP_MAX = 2         # per tile; signs are landmarks, not bunting


ROOFTOP_MERGE = 4       # rows two runs may differ by and still be one roof


def rooftops(path):
    """The widest flat roofs in a tile -- a building's main parapet.

    Runs are merged before measuring. A real roofline is broken into short
    stretches by parapets, stair heads and vents, so asking for one unbroken run
    of 28px found roofs in one tile and none at all in the other two: their
    longest single run is 22px and 16px. Merging neighbouring runs that sit
    within a few rows of each other recovers the roof the eye actually sees.
    """
    runs = sorted(roofs(path), key=lambda r: r[1])
    merged = []          # (parapet row, x, total width, width of the widest part)
    for top, x, w in runs:
        prev = merged[-1] if merged else None
        joins = (prev and abs(prev[0] - top) <= ROOFTOP_MERGE
                 and x - (prev[1] + prev[2]) <= 6)
        if joins:
            # Take the row of the WIDEST part, not the highest.
            #
            # Using the highest meant a stair head or a parapet corner set the
            # roof line for the whole group, and the sign ended up floating in
            # the sky above the actual roof. The row most of the roof is at is
            # the row the eye reads as the roof.
            top_row, widest = (top, w) if w > prev[3] else (prev[0], prev[3])
            merged[-1] = (top_row, prev[1], x + w - prev[1], widest)
        else:
            merged.append((top, x, w, w))
    wide = [r for r in merged if r[2] >= ROOFTOP_MIN_W]
    wide.sort(key=lambda r: -r[2])
    return [[r[1], r[0], r[2], 1] for r in wide[:ROOFTOP_MAX]]


# Shopfronts: the ground-floor window groups a fascia sign hangs over.
#
# Found by taking the lowest band of windows and clustering them by horizontal
# gaps -- a run of panes with no gap is one shop, and a gap of more than a few
# pixels is the wall between two of them. No marker needed, and it adapts to
# whatever the facade art happens to contain.
SHOP_BAND = 78          # percentile of window rows counted as ground floor
SHOP_GAP = 10           # px between panes that separates one shop from the next
SHOP_MIN_W = 24         # narrower than this and no word will fit over it


def shopfronts(path):
    wins = derive_windows(path)
    if not wins:
        return []
    rows = sorted(r[1] for r in wins)
    cut = rows[int(len(rows) * SHOP_BAND / 100)]
    ground = sorted([r for r in wins if r[1] >= cut], key=lambda r: r[0])
    if not ground:
        return []

    groups, cur = [], [ground[0]]
    for r in ground[1:]:
        if r[0] - (cur[-1][0] + cur[-1][2]) > SHOP_GAP:
            groups.append(cur)
            cur = [r]
        else:
            cur.append(r)
    groups.append(cur)

    out = []
    for g in groups:
        x0 = g[0][0]
        w = g[-1][0] + g[-1][2] - x0
        if w >= SHOP_MIN_W:
            out.append([x0, min(r[1] for r in g), w, 1])
    return out


# Places a pigeon can stand: points spread along every roof edge in a tile.
#
# Reuses the same roof-run detection as the warning lights and the word signs --
# a roof is a roof whatever you want to put on it.
PERCH_STEP = 9          # px between candidate spots along one roof
PERCH_MIN_W = 10        # a ledge narrower than this is not worth landing on


def perches(path):
    out = []
    for top, x, w in roofs(path):
        if w < PERCH_MIN_W:
            continue
        for px in range(x + 3, x + w - 3, PERCH_STEP):
            out.append([px, top, 1, 1])
    return out


def read(path):
    px = np.array(Image.open(path).convert("RGB")).astype(np.int16)
    out = {}
    for name, colour in MARKERS.items():
        d = np.abs(px - np.array(colour, dtype=np.int16)).max(axis=2)
        found = rects(d <= TOL)
        if found:
            out[name] = sorted(found, key=lambda r: (r[0], r[1]))
    return out


def main():
    lines = [
        "// AUTO-GENERATED from the assets/*_mask.png files by tools/extract_lights.py",
        "// Per layer, per tile variant: marker rectangles as [x, y, w, h] in tile",
        "// pixels. The ambience system instantiates these against each visible tile,",
        "// so a light's identity is (layer, tile index, rect index) -- which is what",
        "// lets two tiles of the same variant light up differently.",
        "export const LIGHTS = {",
    ]
    counts = {}
    for layer, files in SOURCES:
        lines.append(f"  {layer}: [")
        for stem in files:
            mask = os.path.join(ASSETS, f"{stem.split('_')[0]}_mask"
                                        f"{stem[len(stem.split('_')[0]):]}.png")
            art = os.path.join(ASSETS, f"{stem}.png")
            if os.path.exists(mask):
                found, how = read(mask), "mask"
            elif os.path.exists(art):
                # No mask: read the markers out of the artwork itself.
                if layer == "stars":
                    found = {"star": derive(art, STAR_LIT)}
                else:
                    found = {"window": derive_windows(art)}
                    if layer in ("mid", "far"):
                        found["beacon"] = beacons(art)
                        found["roofsign"] = roofsigns(art)
                    if layer == "near":
                        found["roofbox"] = rooftops(art)
                        found["shopfront"] = shopfronts(art)
                        found["perch"] = perches(art)
                found = {k: sorted(v, key=lambda r: (r[0], r[1])) for k, v in found.items() if v}
                how = "derived from art"
            else:
                print(f"  !! missing both {os.path.basename(mask)} and {stem}.png")
                lines.append("    {},")
                continue
            f = f"{stem} ({how})"
            for k, v in found.items():
                counts[k] = counts.get(k, 0) + len(v)
            body = ", ".join(
                f"{k}: [{','.join('[' + ','.join(map(str, r)) + ']' for r in v)}]"
                for k, v in sorted(found.items())
            )
            lines.append("    { " + body + " },")
            print(f"  {f}: " + ", ".join(f"{len(v)} {k}" for k, v in sorted(found.items())))
        lines.append("  ],")
    lines.append("};")

    with open(OUT, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print("totals:", ", ".join(f"{v} {k}" for k, v in sorted(counts.items())))
    print("wrote", OUT, f"({os.path.getsize(OUT) // 1024}KB)")


if __name__ == "__main__":
    main()
