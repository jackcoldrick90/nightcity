#!/usr/bin/env python3
"""
Turn a generated image into art this engine can actually use.

Image generators cannot produce true pixel art. They produce a ~1536x1024
picture that LOOKS like pixel art: the blocks are roughly square, roughly on a
grid, and drawn from roughly the palette you asked for. "Roughly" is the whole
problem -- at 4x magnification a block that is 3.8px wide instead of 4 shows up
as a ragged edge, and a colour two shades off the palette shows up as a patch
that does not belong to the city.

This measures what the generator actually did and then forces it onto the grid:

  1. Work out the block size from the source width and the tile width you asked
     for -- a 1536px generation destined for a 384px tile is 4 -- and then MEASURE
     how disciplined the generator actually was at that size. That number is the
     honest answer to "is this really pixel art", and it is the one to act on.
  2. Downsample by that period using the MODAL colour of each block, not a
     point sample. Point sampling picks up whatever noise happens to sit at the
     sample point; the mode is what the block actually is.
  3. Quantise to assets/palette.png. Reports how far off the source was, which
     is the single most useful number for deciding whether to re-prompt.
  4. Resolve transparency -- a real alpha channel if there is one, otherwise
     key out a flat background colour.
  5. Check the gutter rule, because a tile that violates it will show a seam
     every 384 pixels forever and that is very hard to un-see later.

Usage:
    python3 tools/conform.py IN.png OUT.png [--key '#FF00FF'] [--block N]
                            [--height 256] [--no-gutter]

Requires: pillow, numpy
"""
import argparse
import os
import re
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PALETTE = os.path.join(ROOT, "assets", "palette.png")

TILE_W = 384
TILE_H = 256
GUTTER = 8

# Every asset the engine loads, and the shape it has to end up. Keyed on the
# output filename, so naming the raw download after its asset is enough to
# settle the size and whether the gutter rule applies -- there is nothing left
# for a person to remember or get wrong at the command line.
#
# Every generation is 1536x1024 and conforms to 384x256 the same way. What
# differs afterwards is what to do with the result:
#
#   tile   keep the full 384x256 and check the gutters -- it repeats
#   crop   trim to the artwork's own bounding box -- it is a sprite floating on
#          an otherwise empty canvas, and the empty canvas is not the sprite
#
#   canvas     the whole 384x256 frame is the asset, and the block size comes
#              from source width / 384
#   content     only the artwork matters. Generators will not hold a canvas size
#              -- these came back 1774x887, 2059x764, 1927x816 when asked for
#              1536x1024 -- so the canvas is ignored entirely: crop to the art,
#              then reduce by whatever integer factor lands nearest its target
#   character   as content, but scaled so the tallest pose is CHARACTER_H, which
#              is what every physics constant in src/player.js is derived from
#
# `frames` is how many cells a sprite sheet holds, so the width can be checked
# for divisibility: a four-frame neon sign that crops to 71px wide will slice
# into four frames of 17.75, and every frame after the first will be sheared.
#
#   name -> (expected w, expected h, check gutters?, crop?, frames)
TARGETS = {
    "sky":            (384, 256, True,  "canvas", None),
    "stars":          (384, 256, True,  "canvas", None),
    "far":            (384, 256, True,  "canvas", None),
    "mid":            (384, 256, True,  "canvas", None),
    "near":           (384, 256, True,  "canvas", None),
    "street":         (384, 256, True,  "canvas", None),
    "fg":             (384, 256, True,  "canvas", None),
    # The character sheet is NOT cropped: tools/extract_frames.py finds each
    # pose as a connected component, so it wants the sheet as generated.
    "main_character": (384, 256, False, "character", None),
    "pedestrians":    (384, 256, False, "character", None),
    "woman":          (384, 256, False, "character", None),
    "oldman":         (384, 256, False, "character", None),
    "dogwalker":      (384, 256, False, "character", None),
    "moon":           (22,  22,  False, "content", None),
    # The character is 30px, which puts a metre at about 17px, which makes a
    # 4.5m car 76px long. The near car was specified at 26px and read as a toy
    # parked next to a person. Distant cars are drawn smaller because they are
    # further away, not because a car is small.
    "car":            (76,  26,  False, "content", None),
    "car_0":          (34,  12,  False, "content", None),
    "car_1":          (38,  13,  False, "content", None),
    "car_2":          (76,  26,  False, "content", None),
    "car_3":          (76,  26,  False, "content", None),
    "car_4":          (76,  26,  False, "content", None),
    "car_5":          (76,  26,  False, "content", None),
    "car_6":          (160, 46,  False, "content", None),
    "lamp":           (16,  40,  False, "content", 2),
    "neon":           (112, 18,  False, "content", 4),
    "roofsign":       (80,  18,  False, "content", 4),
    "foliage":        (192, 44,  False, "content", 4),
    "props":          (96,  26,  False, "content", 6),
    "furniture":      (112, 46,  False, "content", 2),
}

CANVAS_W, CANVAS_H = 384, 256      # tiles only
CHARACTER_H = 32                   # feet to head; see PHYS in src/player.js


def tallest_component(px):
    """Height of the biggest blob of opaque pixels -- one character pose."""
    op = px[..., 3] > 0
    h, w = op.shape
    seen = np.zeros_like(op)
    best = 0
    for y0 in range(h):
        for x0 in range(w):
            if not op[y0, x0] or seen[y0, x0]:
                continue
            stack, ys, n = [(y0, x0)], [], 0
            seen[y0, x0] = True
            while stack:
                cy, cx = stack.pop()
                ys.append(cy)
                n += 1
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and op[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            stack.append((ny, nx))
            if n > 40:
                best = max(best, max(ys) - min(ys) + 1)
    return best

# Layers the engine draws from several interchangeable tiles. A bare `street.png`
# for one of these is silently useless -- src/layers.js asks for street_0, _1 and
# _2 and would never load it -- so refuse it and say what to call it instead.
VARIANTS = {"mid": 3, "near": 3, "street": 3, "car": 7}


# Assets specified as horizontally uniform. The sky prompt asks for flat bands
# with no left-to-right variation at all, and a generator will still wobble the
# boundary between two bands by a row here and there. That is not worth a
# re-prompt when the requirement can simply be enforced: snap every row to its
# own most common colour. It also removes the only thing that could ever have
# put a seam in this layer.
ROW_UNIFORM = {"sky"}

# Layers whose artwork stands on the street. Tell a generator "a common baseline
# at row 904" and it will draw a fine row of buildings ending wherever it likes
# -- 40 pixels short, in practice, leaving the whole city hovering above its own
# pavement. The baseline is not a matter of opinion, so it is enforced: shift the
# content until its lowest opaque row lands on the ground line.
#
# It matters more than it looks. Every tile has to agree on this row or the
# street steps up and down as you walk, and every tile comes from a separate
# generation.
# name -> (row, which edge of the artwork must land on it)
#
# Buildings hang from their feet: their LOWEST pixel is where they meet the
# pavement, so that is what gets pinned to the ground line.
#
# The street is the other way round. Its TOPMOST pixel is the pavement surface --
# the line the character actually walks on -- and its road runs off the bottom of
# the screen. Pinning its lowest pixel instead puts the pavement wherever the
# artwork's proportions happen to land it, which in practice meant the character
# standing 21px out in the middle of the road.
GROUNDED = {
    "far":    (226, "bottom"),
    "mid":    (226, "bottom"),
    "near":   (226, "bottom"),
    "street": (226, "top"),
}

# Layers whose art legitimately runs edge to edge, so "leave the gutters empty"
# cannot apply: the road and pavement are continuous horizontal bands, and a gap
# in them would be the seam, not the fix.
#
# The rule that does apply is that the outer columns must be plain, so they
# match whatever tile lands beside them. Enforce it by extending the nearest
# interior column outwards -- which strips the paving joints and road dashes out
# of the gutters and leaves both edges as the same flat band colours. Both tiles
# then present identical columns at the join, which is seamless by construction.
EDGE_EXTEND = {"street", "fg"}


def typical_column(px, lo, hi):
    """Index of the most ordinary column in a range: the one whose opaque count
    is the median. Blindly taking the column adjacent to the gutter risks
    landing on a railing post or a doorway and smearing it eight pixels wide."""
    cols = range(lo, hi)
    counts = [(int((px[:, x, 3] > 0).sum()), x) for x in cols]
    counts.sort()
    return counts[len(counts) // 2][1]


def extend_edges(px, gutter=GUTTER):
    """Fill each gutter by repeating a representative interior column."""
    out = px.copy()
    out[:, :gutter] = px[:, typical_column(px, gutter, gutter + 24):][:, :1]
    w = px.shape[1]
    out[:, -gutter:] = px[:, typical_column(px, w - gutter - 24, w - gutter):][:, :1]
    return out


# Layers with a continuous horizontal feature that has to agree across every
# tile: the foreground railing. Its top rail came back at row 229 in one tile and
# 221 in another, so the railing stepped eight pixels wherever those two met.
#
# Same class of problem as the ground line, and the same fix -- find the feature
# and pin it, rather than hoping three separate generations agree.
RAIL_ALIGN = {"fg": 229}
RAIL_COVERAGE = 0.5      # a row this solid across the tile is the rail, not clutter


def align_rail(px, row):
    """Shift so the topmost near-solid row lands on `row`."""
    solid = (px[..., 3] > 0).mean(axis=1) > RAIL_COVERAGE
    if not solid.any():
        return px, 0
    dy = row - int(np.where(solid)[0].min())
    if dy == 0:
        return px, 0
    out = np.zeros_like(px)
    h = px.shape[0]
    if dy > 0:
        out[dy:] = px[:h - dy]
    else:
        out[:h + dy] = px[-dy:]
    return out, dy


def sit_on_ground(px, row, edge="bottom"):
    """Shift the artwork vertically so its lowest opaque pixel lands on `row`.

    Returns the image, the shift, and how many opaque pixels fell off the canvas
    -- which is the only thing worth warning about. A large shift that loses
    nothing is just a generator being a generator."""
    op = px[..., 3] > 0
    if not op.any():
        return px, 0, 0
    rows = np.where(op.any(axis=1))[0]
    dy = row - int(rows.max() if edge == "bottom" else rows.min())
    if dy == 0:
        return px, 0, 0
    out = np.zeros_like(px)
    h = px.shape[0]
    if dy > 0:
        out[dy:] = px[:h - dy]
        lost = int(op[h - dy:].sum())
    else:
        out[:h + dy] = px[-dy:]
        lost = int(op[:-dy].sum())
    return out, dy, lost


def flatten_rows(px):
    """Force each row to its modal colour."""
    out = px.copy()
    fixed = 0
    for y in range(px.shape[0]):
        row = px[y]
        vals, counts = np.unique(row.reshape(-1, row.shape[-1]), axis=0, return_counts=True)
        mode = vals[counts.argmax()]
        if (row != mode).any():
            out[y] = mode
            fixed += 1
    return out, fixed


# Layers where a lone pixel is meaningful and must survive. A star IS one pixel.
SPECKLE_KEEP = {"stars", "moon"}


def despeckle(px):
    """Replace pixels that match none of their four neighbours.

    Generators dither. At full size the dithering reads as texture; reduced by
    four it becomes single stray pixels sitting on flat colour, and a few
    thousand of those across the frame is what makes an otherwise clean image
    look grainy. Up to 3.3% of a conformed tile was this.

    A pixel is replaced by the most common colour among its eight neighbours,
    which fills it back into whatever surface it was sitting on."""
    h, w = px.shape[:2]
    rgba = px.astype(np.int16)
    matches = np.zeros((h, w), bool)
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        sh = np.roll(np.roll(rgba, dy, 0), dx, 1)
        matches |= np.abs(rgba - sh).max(axis=2) <= 8
    lone = ~matches & (px[..., 3] > 0)
    ys, xs = np.where(lone)
    out = px.copy()
    for y, x in zip(ys, xs):
        ring = []
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy == dx == 0:
                    continue
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w:
                    ring.append(tuple(px[ny, nx]))
        if ring:
            out[y, x] = max(set(ring), key=ring.count)
    return out, int(lone.sum())


def crop_to_content(px):
    """Trim to the opaque bounding box."""
    op = px[..., 3] > 0
    if not op.any():
        return px, (0, 0)
    ys, xs = np.where(op)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    return px[y0:y1, x0:x1], (int(x0), int(y0))


def aliases():
    """Map each prompt file's slug to the asset(s) it produces.

    People name the download after the prompt they just used -- `far-skyline.png`
    from `04-far-skyline.txt` -- which is the obvious thing to do and was not
    what the tool accepted. Rather than police it, read prompts/ and accept both.
    Built at runtime so it cannot drift from the prompt files."""
    out = {}
    d = os.path.join(ROOT, "prompts")
    if not os.path.isdir(d):
        return out
    for f in sorted(os.listdir(d)):
        if not f.endswith(".txt"):
            continue
        # Read the whole leading comment block, not a fixed number of lines --
        # a multi-image prompt carries an extra "RUN THIS N TIMES" line, which
        # pushed the filenames past a two-line window.
        head = []
        for ln in open(os.path.join(d, f)):
            if not ln.startswith("#"):
                break
            head.append(ln)
        head = "".join(head)
        names = re.findall(r"([a-z0-9_]+)\.png", head)
        slug = re.sub(r"^\d+[a-z]?-", "", os.path.splitext(f)[0])
        if names:
            out[slug] = list(dict.fromkeys(names))
    return out


def target_for(name):
    """Look up a target by asset name, ignoring any _0/_1/_2 variant suffix."""
    stem = os.path.splitext(os.path.basename(name))[0]
    base = re.sub(r"_\d+$", "", stem)
    # An exact match wins, so a single variant can differ from its siblings.
    return stem, TARGETS.get(stem) or TARGETS.get(base)


def load_palette():
    px = np.array(Image.open(PALETTE).convert("RGB"))
    flat = px.reshape(-1, 3)
    # The palette image is a strip of swatches; unique rows are the colours.
    return np.unique(flat, axis=0).astype(np.int16)


def detect_block(px, lo=2, hi=10):
    """Find the block size the generator actually used.

    For each candidate period, measure how much colour varies WITHIN a block.
    True pixel art has near-zero within-block variance at the right period.

    The catch, and it is not obvious: EVERY DIVISOR of the true block size also
    scores zero. A 4x4 block is uniform, so period 2 and period 1 are uniform
    too. Taking the minimum therefore reports 2 for 4x4 art, every time. The
    answer is the LARGEST period that still scores near zero."""
    g = px[..., :3].astype(np.float32).mean(axis=2)
    h, w = g.shape
    scores = {}
    for n in range(lo, hi + 1):
        hh, ww = (h // n) * n, (w // n) * n
        if hh < n * 4 or ww < n * 4:
            continue
        blocks = g[:hh, :ww].reshape(hh // n, n, ww // n, n)
        # Mean absolute deviation from each block's own mean.
        dev = np.abs(blocks - blocks.mean(axis=(1, 3), keepdims=True)).mean()
        scores[n] = float(dev)
    floor = min(scores.values())
    tol = max(floor * 1.25, floor + 0.4)
    best = max(n for n, v in scores.items() if v <= tol)
    return best, scores


def downsample(px, n):
    """Area-average per n x n block: colour from the OPAQUE pixels only, alpha
    from coverage.

    Three methods were measured against real generations:

      modal   the most common colour in the block. Robust in theory, worst in
              practice -- when art is nearly-but-not-exactly on the 4x4 grid,
              whichever colour happens to win a tie flips from block to block
              along every edge, and the silhouettes come out visibly chewed.
      point   one sample per block. Clean, but it is one pixel deciding for
              sixteen, so it keeps whatever anti-aliasing noise it landed on.
      area    this. Averages the block, which is what a downscale should do.

    The important detail is excluding transparent pixels from the colour
    average. A block half-covered by a wall should take the wall's colour, not a
    blend of wall and empty space -- otherwise every silhouette gets a dark
    fringe, which then survives palette snapping as a ragged outline.
    """
    h, w = px.shape[:2]
    hh, ww = (h // n) * n, (w // n) * n
    b = px[:hh, :ww].astype(np.float32).reshape(hh // n, n, ww // n, n, px.shape[2])
    b = b.transpose(0, 2, 1, 3, 4).reshape(hh // n, ww // n, n * n, px.shape[2])
    if px.shape[2] == 4:
        op = b[..., 3] > 128
        cov = op.mean(axis=2)
        rgb = (b[..., :3] * op[..., None]).sum(axis=2) / np.maximum(op.sum(axis=2), 1)[..., None]
        # Half-covered counts as covered: it keeps thin details (railings, a
        # lamp post) from dissolving, and the palette snap cleans up the rest.
        a = np.where(cov >= 0.5, 255, 0)
        return np.dstack([np.round(rgb), a]).astype(np.uint8)
    return np.round(b.mean(axis=2)).astype(np.uint8)


def _modal_downsample_unused(px, n):
    """Kept for reference only -- see the note in downsample()."""
    h, w = px.shape[:2]
    hh, ww = (h // n) * n, (w // n) * n
    px = px[:hh, :ww]
    out = np.zeros((hh // n, ww // n, px.shape[2]), dtype=px.dtype)
    blocks = px.reshape(hh // n, n, ww // n, n, px.shape[2]).transpose(0, 2, 1, 3, 4)
    flat = blocks.reshape(hh // n, ww // n, n * n, px.shape[2])
    for y in range(flat.shape[0]):
        for x in range(flat.shape[1]):
            cell = flat[y, x]
            # Pack to a single integer so np.unique can count whole colours
            # rather than channels independently.
            key = (cell[:, 0].astype(np.int64) << 24 | cell[:, 1].astype(np.int64) << 16
                   | cell[:, 2].astype(np.int64) << 8
                   | (cell[:, 3].astype(np.int64) if cell.shape[1] > 3 else 0))
            vals, counts = np.unique(key, return_counts=True)
            out[y, x] = cell[np.argmax(key == vals[np.argmax(counts)])]
    return out


def quantise(rgb, pal, opaque):
    """Nearest palette colour per pixel.

    Returns the image, the MEDIAN distance each opaque pixel had to travel, and
    the share of them that travelled a long way.

    Two things had to be got right here, both learned from false alarms:

    * Only opaque pixels count. Transparent ones carry RGB (0,0,0), black is not
      in the palette, and averaging them in makes the emptiest sprite look like
      the worst generation.
    * The MEDIAN, not the mean. A star field is a few dozen opaque pixels, a
      handful of which are anti-aliased halo. Those few sit far from every
      palette colour and drag a mean over the threshold, condemning a generation
      whose actual output is two palette colours and nothing else. The median
      says what the typical pixel did; `far` says how many were outliers.
    """
    flat = rgb.reshape(-1, 3).astype(np.int16)
    # Weighted RGB: green carries most of the perceived brightness, so an
    # unweighted distance happily swaps a blue for a green of the same value.
    w = np.array([0.30, 0.59, 0.11], dtype=np.float32)
    d = (((flat[:, None, :] - pal[None, :, :]).astype(np.float32) ** 2) * w).sum(axis=2)
    idx = d.argmin(axis=1)
    per = np.sqrt(d[np.arange(len(idx)), idx])
    m = opaque.reshape(-1)
    if not m.any():
        return pal[idx].reshape(rgb.shape).astype(np.uint8), 0.0, 0.0
    dist = float(np.median(per[m]))
    far = float((per[m] > 30).mean())
    return pal[idx].reshape(rgb.shape).astype(np.uint8), dist, far


def clear_gutters(px, gutter=GUTTER):
    """Blank whatever little sticks into the gutters, if it really is little.

    Generators land close but not exact -- a tile whose towers clear the edge by
    seven columns when the rule asks for eight is not a bad generation, and
    re-rolling it to move one column is a waste of everyone's time. Erasing that
    column is invisible at any parallax.

    Returns None when the intrusion is too big to erase honestly, so a genuine
    "a building crosses the tile edge" still gets reported.
    """
    op = px[..., 3] > 0
    total = int(op.sum())
    intruding = int(op[:, :gutter].sum() + op[:, -gutter:].sum())
    if total == 0 or intruding / total > 0.02:
        return None
    out = px.copy()
    out[:, :gutter] = 0
    out[:, -gutter:] = 0
    return out, intruding


def check_gutters(rgba):
    """The leftmost and rightmost GUTTER columns must be empty or uniform, so
    any tile can follow any other without a visible seam."""
    problems = []
    for name, band in (("left", rgba[:, :GUTTER]), ("right", rgba[:, -GUTTER:])):
        if (band[..., 3] == 0).all():
            continue                       # fully transparent: fine
        # Uniform per row is enough -- a sky gradient varies down, not across.
        # Alpha has to be part of the comparison: a row of transparent pixels
        # all carry RGB (0,0,0), so an RGB-only check calls a row uniform when
        # half of it is a building and half of it is a hole.
        varies = (band != band[:, :1]).any(axis=(1, 2))
        bad = int(varies.sum())
        if bad:
            problems.append(f"{name} gutter has content on {bad} of {band.shape[0]} rows")
    return problems


def resolve(src, dst=None, width=None, height=None, no_gutter=False, rows_uniform=False):
    """Settle everything the asset name implies. Raises ValueError on a name
    the engine does not recognise, because a typo'd filename silently producing
    a wrongly-sized asset is far worse than a refusal."""
    stem, target = target_for(src)
    if target is None:
        alias = aliases()
        # "far-skyline_2.png" -> the third output of the far-skyline prompt.
        m = re.match(r"^(.*?)[_-](\d+)$", stem)
        base, idx = (m.group(1), int(m.group(2))) if m else (stem, None)
        outs = alias.get(base) or alias.get(stem)
        if outs and len(outs) == 1 and idx is None:
            stem = os.path.splitext(outs[0])[0]
            _, target = target_for(stem)
        elif outs and idx is not None and idx < len(outs):
            stem = os.path.splitext(outs[idx])[0]
            _, target = target_for(stem)
        elif outs:
            raise ValueError(
                f"'{stem}' could be any of: " + ", ".join(outs)
                + f". Rename it to one of those (it is the {len(outs)}-image prompt).")
    if target is None:
        raise ValueError(
            f"don't know what '{stem}' is. Name the file after its asset "
            f"(optionally with a _0/_1/_2 suffix). Known: " + ", ".join(sorted(TARGETS)))
    if stem in VARIANTS:
        n = VARIANTS[stem]
        raise ValueError(
            f"'{stem}' needs a variant number -- the engine draws this layer from "
            f"{n} interchangeable tiles. Rename it to one of: "
            + ", ".join(f"{stem}_{i}.png" for i in range(n)))
    tw, th, gutters, crop, frames = target
    base = re.sub(r"_\d+$", "", stem)
    return dict(
        stem=stem,
        dst=dst or os.path.join(ROOT, "assets", stem + ".png"),
        # Sprites are conformed to the full canvas first and cropped after, so
        # the block size always comes from the same 1536 -> 384 arithmetic.
        width=width or (CANVAS_W if crop else tw),
        height=height or (CANVAS_H if crop else th),
        fit=crop,
        expect=(tw, th),
        crop=crop,
        frames=frames,
        no_gutter=no_gutter or not gutters,
        rows_uniform=rows_uniform or base in ROW_UNIFORM,
        grounded=GROUNDED.get(base),
        rail=RAIL_ALIGN.get(base),
        edge_extend=base in EDGE_EXTEND,
    )


MAGENTA = np.array([255, 0, 255], dtype=np.int16)


def rgb_light(px):
    lum = px[..., :3].astype(np.float32) @ np.array([0.30, 0.59, 0.11], dtype=np.float32)
    return lum > CHECKER_LUM

# The only layer that is meant to be fully opaque. Everything else needs holes
# for what is behind it to show through.
OPAQUE_LAYERS = {"sky"}
CHECKER_LUM = 180        # above this is "near-white", which the palette has none of


def looks_like_a_checkerboard(rgb, alpha):
    """Detect a generator drawing the transparency checkerboard as real pixels.

    It is a common failure and an unmistakable one: the image comes back with no
    alpha channel at all and more than half of it near-white, in a colour the
    locked palette does not contain.

    But "near-white" alone is not enough to identify the hole. A police car has
    white lettering on its door and a near-white headlight; keying every light
    pixel deleted both -- 43,761 pixels of real artwork on the first one of these
    that came through. The background is the light region CONNECTED TO THE BORDER.
    Anything light and surrounded by dark is something that was drawn on purpose.
    """
    if (alpha != 255).any():
        return None
    lum = rgb.astype(np.float32) @ np.array([0.30, 0.59, 0.11], dtype=np.float32)
    light = lum > CHECKER_LUM
    if light.mean() <= 0.20:
        return None

    h, w = light.shape
    reached = np.zeros_like(light)
    stack = []
    for x in range(w):
        for y in (0, h - 1):
            if light[y, x]:
                reached[y, x] = True
                stack.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if light[y, x] and not reached[y, x]:
                reached[y, x] = True
                stack.append((y, x))
    while stack:
        y, x = stack.pop()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and light[ny, nx] and not reached[ny, nx]:
                reached[ny, nx] = True
                stack.append((ny, nx))
    return reached


def conform(src, dst=None, key=None, block=None, width=None, height=None,
            no_gutter=False, rows_uniform=False):
    """Do the work. Collects its findings rather than printing them, so the
    single-file and batch entry points can present them differently."""
    r = resolve(src, dst, width, height, no_gutter, rows_uniform)
    notes, problems = [], []

    img = Image.open(src).convert("RGBA")
    px = np.array(img)
    r["source"] = f"{img.width}x{img.height}"

    # Prefer arithmetic over detection. Detection alone cannot tell 4 from 10 on
    # a sky gradient -- flat art has near-zero variance at every period, so any
    # "find the best period" rule is guessing between answers that all score
    # perfectly. The source width and the tile width already say what the block
    # is; detection's job is to check the generator honoured it, not to find it.
    detected, scores = detect_block(px)
    if block:
        n, why = block, "given"
    elif r["fit"] != "canvas":
        # Sprites: the canvas is whatever the generator felt like, so there is
        # no arithmetic to do here. Crop to the artwork now and let the scale be
        # settled below by what the artwork actually is, rather than by the
        # frame it happened to arrive in.
        px, _ = crop_to_content(px)
        n, why = 1, "sprite -- scaled after cropping"
    elif img.width % r["width"] == 0:
        n, why = img.width // r["width"], f"{img.width}/{r['width']}"
    else:
        n, why = detected, "detected"
        problems.append((f"source width {img.width} is not a multiple of the "
                         f"{r['width']}px tile",
                         "Ask for exactly 1536x1024, or pass --width/--block."))
    r["block"] = n
    # At block 1 there is nothing to measure within a block, so fall back to the
    # detector's own best guess -- it still answers "did the generator hold a
    # grid at all", which is the question the number exists for.
    r["variance"] = scores.get(n, scores.get(detected, 0.0))
    if r["variance"] > 6:
        problems.append(("high within-block variance -- the generator did not hold the grid",
                         "Downsampling will blur. Re-prompt with the block-size rule."))

    small = downsample(px, n) if n > 1 else px
    if n > 1:
        notes.append(f"downsampled to {small.shape[1]}x{small.shape[0]}")

    alpha = small[..., 3]

    if re.sub(r"_\d+$", "", r["stem"]) not in OPAQUE_LAYERS:
        checker = looks_like_a_checkerboard(small[..., :3], alpha)
        if checker is not None:
            alpha = np.where(checker, 0, 255).astype(np.uint8)
            kept = int(((rgb_light(small)) & ~checker).sum())
            notes.append(f"no alpha channel and {checker.mean():.0%} near-white -- "
                         f"the transparency checkerboard was drawn as pixels; keyed out"
                         + (f" (kept {kept}px of light artwork)" if kept else ""))
            key = key or "handled"

    # Auto-key magenta. Magenta is not in the palette and never will be, so a
    # large field of it can only be the "I cannot do transparency" fallback the
    # prompt offers -- there is nothing to ask the user about.
    if key in (None,) and True:
        frac = (np.abs(small[..., :3].astype(np.int16) - MAGENTA).max(axis=2) < 40).mean()
        if frac > 0.05:
            key = "#FF00FF"
            notes.append(f"magenta background detected ({frac:.0%}) -- keying it out")
    if key and key != "handled":
        k = np.array([int(key.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.int16)
        near = np.abs(small[..., :3].astype(np.int16) - k).max(axis=2) < 40
        alpha = np.where(near, 0, 255).astype(np.uint8)
        notes.append(f"keyed out {key}: {int((alpha == 0).sum())} px transparent")
    elif key != "handled":
        # Hard edges only. A semi-transparent edge pixel is an anti-aliased one,
        # and anti-aliasing is the thing this whole pipeline exists to remove.
        soft = int(((alpha > 0) & (alpha < 255)).sum())
        if soft:
            notes.append(f"{soft} semi-transparent px forced to hard edges")
        alpha = np.where(alpha > 128, 255, 0).astype(np.uint8)

    rgb, dist, far = quantise(small[..., :3], load_palette(), alpha == 255)
    r["palette"], r["far"] = dist, far
    sparse = float((alpha == 0).mean()) > 0.8
    off = dist >= 12 or far > 0.25
    if off and not sparse:
        # A dense layer that is off-palette has large areas of the wrong colour.
        # Quantising will not save it -- whole buildings shift hue.
        problems.append((f"off-palette (median distance {dist:.1f}, "
                         f"{far:.0%} of pixels well off)",
                         "Re-prompt with the hex list and 'do not invent shades'."))
    elif off:
        # A sparse layer that is off-palette is almost always soft edges rather
        # than wrong colours: a star is a handful of pixels, most of them the
        # anti-aliased skirt. The modal downsample eats most of that and the
        # survivors snap to a neighbouring palette colour, which usually looks
        # right. Usually -- so this is a "go and look", not a verdict.
        notes.append(f"soft edges: {far:.0%} of pixels snapped a long way. "
                     f"Mostly harmless on sparse art -- eyeball the result")

    out = np.dstack([rgb, alpha])

    if r["rows_uniform"]:
        out, fixed = flatten_rows(out)
        if fixed:
            notes.append(f"flattened {fixed} row(s) that were not horizontally uniform")

    h, w = out.shape[:2]
    if r["fit"] == "canvas" and (w != r["width"] or h != r["height"]):
        canvas = np.zeros((r["height"], r["width"], 4), dtype=np.uint8)
        cw, ch = min(w, r["width"]), min(h, r["height"])
        # Bottom-align: the ground line is what has to match, not the sky.
        canvas[r["height"] - ch:, :cw] = out[h - ch:, :cw]
        notes.append(f"fitted {w}x{h} -> {r['width']}x{r['height']} (bottom-aligned)")
        if w != r["width"]:
            problems.append(("width did not land on the tile width",
                             "The gutter check is then measuring a crop, not the "
                             "art -- fix the block size or source dimensions first."))
        out = canvas

    if re.sub(r"_\d+$", "", r["stem"]) not in SPECKLE_KEEP:
        out, n = despeckle(out)
        if n:
            notes.append(f"despeckled {n} stray px "
                         f"({n / max(1, int((out[..., 3] > 0).sum())):.1%} of the artwork)")

    if r["grounded"] is not None:
        out, dy, lost = sit_on_ground(out, *r["grounded"])
        if dy:
            notes.append(f"shifted {dy:+d}px so the artwork stands on the ground line")
            if lost and r["grounded"][1] == "top":
                notes.append(f"{lost}px of road ran off the bottom of the frame, "
                             f"which is where the road is supposed to go")
            elif lost:
                problems.append((f"shifting {dy:+d}px onto the ground line clipped "
                                 f"{lost} px off the canvas",
                                 "The artwork is too tall for the tile once it is standing "
                                 "on the street. Re-prompt with the baseline row restated."))
    if r["fit"] in ("content", "character"):
        out, at = crop_to_content(out)
        h, w = out.shape[:2]
        ew, eh = r["expect"]

        # Generators fill frames and ignore stated canvas sizes -- these sheets
        # came back 1774x887, 2059x764 and 1927x816 when asked for 1536x1024.
        # Neither the canvas nor the requested pixel size is worth arguing with:
        # crop to the art, then reduce by whatever integer factor lands nearest
        # the target. Integer only, so the result stays on the pixel grid.
        if r["fit"] == "character":
            # Scale by the CHARACTER, not the sheet. The sheet's dimensions are
            # arbitrary; the pose height is what every number in PHYS derives
            # from, so that is the thing that has to land.
            pose = tallest_component(out)
            k = max(1, round(pose / CHARACTER_H)) if pose else 1
            notes.append(f"tallest pose {pose}px -> reducing by {k} for a "
                         f"{CHARACTER_H}px character")
        else:
            # Pick the integer reduction that gets closest on BOTH axes. Using
            # width alone came out half-height on the lamp sheet, whose cells are
            # far taller than they are wide.
            k = min(range(1, 33), key=lambda t: abs(w / t - ew) + abs(h / t - eh))
        if k >= 2:
            out = downsample(out, k)
            h, w = out.shape[:2]
        notes.append(f"cropped and scaled to {w}x{h}"
                     + ("" if r["fit"] == "character" else f" (target ~{ew}x{eh})"))

        if r["frames"] and w % r["frames"]:
            # Pad rather than refuse. A sheet a few columns short of a clean
            # division is not a bad generation, and transparent padding on the
            # right shifts nothing that is already placed.
            pad = r["frames"] - (w % r["frames"])
            out = np.pad(out, ((0, 0), (0, pad), (0, 0)))
            w += pad
            notes.append(f"padded {pad}px so the width divides into {r['frames']} frames")
        if r["fit"] == "content" and max(w / ew, ew / w) > 2.0:
            problems.append((f"ended up {w}x{h}, target was ~{ew}x{eh}",
                             "More than double or half the intended size -- check the "
                             "sheet has the right number of cells and nothing else in it."))

    if r["rail"] is not None:
        out, dy = align_rail(out, r["rail"])
        if dy:
            notes.append(f"shifted {dy:+d}px so the railing lines up with the other tiles")

    if r["edge_extend"]:
        out = extend_edges(out)
        notes.append("extended the edges into the gutters so the join is continuous")

    if not r["no_gutter"] and check_gutters(out):
        trimmed = clear_gutters(out)
        if trimmed:
            out, n = trimmed
            notes.append(f"trimmed {n}px out of the gutters so tiles join cleanly")

    if not r["no_gutter"]:
        for g in check_gutters(out):
            problems.append((g, "Tiles will show a seam. Re-prompt: the outer 8px "
                                "must be empty sky or plain road, nothing crossing."))

    Image.fromarray(out).save(r["dst"])
    r["notes"], r["problems"] = notes, problems
    return r


def report(r):
    print(f"source {r['source']}")
    print(f"  block size: {r['block']};  measured variance: {r['variance']:.1f}")
    for n in r["notes"]:
        print("  " + n)
    print(f"  palette: median distance {r['palette']:.1f} "
          f"({'clean' if r['palette'] < 12 and r['far'] <= 0.25 else 'OFF-PALETTE'})")
    for what, hint in r["problems"]:
        print(f"  !! {what}")
        print(f"     {hint}")
    print("wrote", r["dst"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", help="the raw download, named after its asset "
                                "(raw/sky.png, raw/mid_0.png, ...)")
    ap.add_argument("dst", nargs="?", help="output path; defaults to assets/<same name>")
    ap.add_argument("--key", help="background colour to make transparent "
                                  "(magenta is detected automatically)")
    ap.add_argument("--block", type=int, help="override the detected block size")
    ap.add_argument("--height", type=int, help="override the target height")
    ap.add_argument("--width", type=int, help="override the target width")
    ap.add_argument("--no-gutter", action="store_true", help="skip the gutter check")
    ap.add_argument("--rows-uniform", action="store_true",
                    help="force every row to one colour (automatic for the sky)")
    a = ap.parse_args()
    try:
        report(conform(a.src, a.dst, a.key, a.block, a.width, a.height,
                       a.no_gutter, a.rows_uniform))
    except ValueError as e:
        ap.error(str(e))


if __name__ == "__main__":
    main()


# ---------------------------------------------------------------------------
# Cross-tile harmonisation
# ---------------------------------------------------------------------------
# Some layers are one continuous surface split across several tiles. The street
# is: a road does not change brightness because you walked 384 pixels. But each
# tile is a separate generation, and separate generations disagree -- measured
# across these three, the pavement varied by 10 luminance points, the kerb by 18,
# and one tile's road carried texture while the other two were perfectly flat.
#
# Every other agreement in this pipeline is enforced rather than requested (the
# ground line, the railing height, the palette), and this is the same thing one
# level up: it cannot be judged from a single file, so it happens after the whole
# set is conformed.
#
# Tone is matched row by row and texture is left alone. Shifting each row onto a
# common brightness makes a textured stretch read as a rougher patch of the same
# road rather than as a different tile.
HARMONISE = {"street": 3}


def harmonise(layer, count, assets):
    paths = [os.path.join(assets, f"{layer}_{i}.png") for i in range(count)]
    if not all(os.path.exists(p) for p in paths):
        return None
    tiles = [np.array(Image.open(p).convert("RGBA")).astype(np.float32) for p in paths]
    pal = load_palette()
    lum = np.array([0.30, 0.59, 0.11], dtype=np.float32)

    shifted = 0
    for y in range(tiles[0].shape[0]):
        rows = [t[y] for t in tiles]
        opaque = [r[r[..., 3] > 128] for r in rows]
        if any(len(o) == 0 for o in opaque):
            continue                      # a row not every tile has: leave it
        means = [float((o[:, :3] @ lum).mean()) for o in opaque]
        target = float(np.median(means))
        for t, m in zip(tiles, means):
            d = target - m
            if abs(d) < 0.5:
                continue
            sel = t[y, :, 3] > 128
            t[y, sel, :3] = np.clip(t[y, sel, :3] + d, 0, 255)
            shifted += 1

    out = []
    for p, t in zip(paths, tiles):
        alpha = t[..., 3].astype(np.uint8)
        rgb, _, _ = quantise(t[..., :3].astype(np.int16), pal, alpha == 255)
        Image.fromarray(np.dstack([rgb, alpha])).save(p)
        out.append(os.path.basename(p))
    return shifted, out
