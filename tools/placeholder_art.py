#!/usr/bin/env python3
"""
Generate crude stand-in art for every layer and sprite the engine expects.

The point is not to look good. The point is that every file exists at exactly
the dimensions, alpha convention and mask convention that the real ChatGPT art
will have to satisfy, so the whole engine can be built and judged before a
single real asset arrives. If the city feels alive with flat rectangles, the
art will only improve it.

Conventions encoded here, and repeated in tools/PROMPTS.md for the generator:

  * Full-width layers are 384x256. They are drawn at y = -76 so their bottom
    edge meets the bottom of the 320x180 viewport; the visible band is image
    rows 76..256. Ground line is image y=226 (view y=150).
  * The leftmost and rightmost 8px of every tiling layer are GUTTER: empty sky
    or plain road, nothing crossing. That is what lets any tile follow any
    other without pixel-perfect continuity.
  * Masks are a second image at the same size, black background, with solid
    marker rectangles in pure marker colours:
        #FF00FF window   #00FFFF lamp bulb   #FFFF00 star   #00FF00 neon sign
  * Everything is on the locked palette. No glow, no shadow, no anti-aliasing:
    glow is drawn additively in code so it can pulse.

Usage:  python3 tools/placeholder_art.py
Requires: pillow
"""
import os
import random
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")

TILE_W, TILE_H = 384, 256
GROUND = 226            # image y of the walkable surface
GUTTER = 8

# Locked night palette. tools/conform.py quantises every generated image to
# exactly these, and every prompt in PROMPTS.md pastes the hex list.
PAL = {
    "sky_top":    (0x0b, 0x0f, 0x2a),
    "sky_mid":    (0x1a, 0x1b, 0x3d),
    "sky_low":    (0x2d, 0x24, 0x50),
    "sky_horizon":(0x4a, 0x30, 0x60),
    "far_1":      (0x1c, 0x1a, 0x38),
    "far_2":      (0x26, 0x22, 0x44),
    "mid_1":      (0x2a, 0x25, 0x47),
    "mid_2":      (0x34, 0x2d, 0x55),
    "near_1":     (0x21, 0x1d, 0x3a),
    "near_2":     (0x2c, 0x26, 0x48),
    "near_3":     (0x3a, 0x31, 0x58),
    "street_1":   (0x16, 0x14, 0x2b),
    "street_2":   (0x20, 0x1d, 0x38),
    "kerb":       (0x2e, 0x2a, 0x4a),
    "win_off":    (0x1e, 0x1a, 0x35),
    "win_on":     (0xff, 0xd9, 0x8a),
    "win_on2":    (0x8a, 0xd4, 0xff),
    "lamp_glow":  (0xff, 0xb5, 0x4a),
    "star":       (0xe8, 0xf0, 0xff),
    "neon_pink":  (0xff, 0x5f, 0xa2),
    "neon_cyan":  (0x4f, 0xe3, 0xff),
    "moon":       (0xff, 0xf4, 0xd6),
    "shadow":     (0x0a, 0x08, 0x18),
}

MARK_WINDOW = (0xFF, 0x00, 0xFF, 255)
MARK_LAMP   = (0x00, 0xFF, 0xFF, 255)
MARK_STAR   = (0xFF, 0xFF, 0x00, 255)
MARK_NEON   = (0x00, 0xFF, 0x00, 255)


def rgba(name, a=255):
    r, g, b = PAL[name]
    return (r, g, b, a)


def layer():
    return Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 0))


def mask():
    return Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 255))


def save(img, name):
    img.save(os.path.join(ASSETS, name))
    return name


# ---------------------------------------------------------------------------
# Sky and stars
# ---------------------------------------------------------------------------
def gen_sky():
    """Vertical gradient only. Zero horizontal variation, so it tiles trivially
    and the gutter rule is satisfied for free."""
    img = Image.new("RGBA", (TILE_W, TILE_H), (0, 0, 0, 255))
    d = ImageDraw.Draw(img)
    # Four flat bands rather than a smooth ramp: a smooth gradient would need
    # hundreds of colours and defeat the palette lock. Banding is the look.
    bands = [(0, 110, "sky_top"), (110, 165, "sky_mid"),
             (165, 205, "sky_low"), (205, 256, "sky_horizon")]
    for y0, y1, c in bands:
        d.rectangle([0, y0, TILE_W, y1], fill=rgba(c))
    return save(img, "sky.png")


def gen_stars(rng):
    img, msk = layer(), mask()
    d, m = ImageDraw.Draw(img), ImageDraw.Draw(msk)
    for _ in range(90):
        x = rng.randrange(GUTTER, TILE_W - GUTTER)
        y = rng.randrange(76, 190)
        # Stars thin out toward the horizon, where the city glow washes them out.
        if rng.random() > (190 - y) / 114 * 0.85 + 0.15:
            continue
        d.point((x, y), fill=rgba("star"))
        m.point((x, y), fill=MARK_STAR)
    save(msk, "stars_mask.png")
    return save(img, "stars.png")


def gen_moon():
    """Body only. The halo is a code-drawn additive gradient so it can pulse --
    baking it in would freeze it."""
    s = 22
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([1, 1, s - 2, s - 2], fill=rgba("moon"))
    # A couple of maria, so it is not a featureless disc.
    d.ellipse([6, 6, 10, 10], fill=rgba("sky_horizon"))
    d.ellipse([12, 13, 15, 16], fill=rgba("sky_horizon"))
    return save(img, "moon.png")


# ---------------------------------------------------------------------------
# Skyline layers
# ---------------------------------------------------------------------------
def towers(d, rng, base, top_lo, top_hi, colours, w_lo, w_hi):
    """Walk a row of flat-topped blocks across the tile, respecting gutters.
    Returns the placed (x0, y0, x1) rects for window marking."""
    out = []
    x = GUTTER
    while x < TILE_W - GUTTER:
        w = rng.randrange(w_lo, w_hi)
        if x + w > TILE_W - GUTTER:
            w = TILE_W - GUTTER - x
        if w < w_lo // 2:
            break
        top = rng.randrange(top_lo, top_hi)
        c = colours[rng.randrange(len(colours))]
        d.rectangle([x, top, x + w - 1, base], fill=rgba(c))
        out.append((x, top, x + w - 1))
        x += w + rng.choice([0, 0, 1, 2])
    return out


def window_grid(d, m, x0, top, x1, base, step_x, step_y, wx, wy, rng, density):
    """Punch an unlit window grid into a block and mark each one on the mask.
    The base art is the UNLIT building: lighting a window is an additive draw,
    so nothing ever has to be erased."""
    n = 0
    y = top + step_y
    while y + wy < base - 2:
        x = x0 + 2
        while x + wx < x1 - 1:
            if rng.random() < density:
                d.rectangle([x, y, x + wx - 1, y + wy - 1], fill=rgba("win_off"))
                m.rectangle([x, y, x + wx - 1, y + wy - 1], fill=MARK_WINDOW)
                n += 1
            x += step_x
        y += step_y
    return n


def gen_far(rng):
    """Distant silhouettes. One tile only -- at 0.15 parallax nobody clocks a
    repeating skyline, so this is not worth three variants."""
    img = layer()
    d = ImageDraw.Draw(img)
    towers(d, rng, 220, 90, 180, ["far_1", "far_2"], 14, 34)
    return save(img, "far.png")


def gen_mid(rng, i):
    img, msk = layer(), mask()
    d, m = ImageDraw.Draw(img), ImageDraw.Draw(msk)
    blocks = towers(d, rng, 222, 60, 170, ["mid_1", "mid_2"], 22, 46)
    total = 0
    for (x0, top, x1) in blocks:
        total += window_grid(d, m, x0, top, x1, 222, 5, 7, 2, 3, rng, 0.72)
    save(msk, f"mid_mask_{i}.png")
    print(f"  mid_{i}: {len(blocks)} blocks, {total} windows")
    return save(img, f"mid_{i}.png")


def gen_near(rng, i):
    """Near facades: shorter, wider, with bigger windows, a shopfront band and
    a lamp post. Lamp bulbs are marked on the mask like windows are."""
    img, msk = layer(), mask()
    d, m = ImageDraw.Draw(img), ImageDraw.Draw(msk)
    blocks = towers(d, rng, GROUND, 100, 190, ["near_1", "near_2", "near_3"], 40, 76)
    total = 0
    for (x0, top, x1) in blocks:
        total += window_grid(d, m, x0, top, x1, GROUND - 22, 8, 11, 4, 5, rng, 0.66)
        # Shopfront band along the bottom of each facade, split into panes by
        # mullions. One unbroken pane the width of a building turns into a
        # searchlight the moment it lights: a lit rect reads as bright in
        # proportion to its AREA, not its colour, so the fix is smaller panes
        # rather than a darker yellow.
        d.rectangle([x0, GROUND - 20, x1, GROUND], fill=rgba("near_1"))
        px = x0 + 3
        while px + 8 < x1 - 3:
            d.rectangle([px, GROUND - 15, px + 7, GROUND - 5], fill=rgba("win_off"))
            m.rectangle([px, GROUND - 15, px + 7, GROUND - 5], fill=MARK_WINDOW)
            px += 10
            total += 1
    # One neon sign per tile, on a block that is wide enough to carry it.
    wide = [b for b in blocks if b[2] - b[0] > 50]
    if wide:
        x0, top, x1 = wide[rng.randrange(len(wide))]
        sx, sy = x0 + 6, top + 8
        d.rectangle([sx, sy, sx + 17, sy + 8], fill=rgba("near_1"))
        m.rectangle([sx, sy, sx + 17, sy + 8], fill=MARK_NEON)
    # Lamp post: pole baked into the layer, bulb marked for the flicker emitter.
    lx = rng.randrange(60, TILE_W - 60)
    d.rectangle([lx, GROUND - 34, lx + 1, GROUND], fill=rgba("kerb"))
    d.rectangle([lx - 2, GROUND - 37, lx + 3, GROUND - 35], fill=rgba("kerb"))
    m.rectangle([lx - 2, GROUND - 37, lx + 3, GROUND - 35], fill=MARK_LAMP)
    save(msk, f"near_mask_{i}.png")
    print(f"  near_{i}: {len(blocks)} facades, {total} windows, 1 lamp")
    return save(img, f"near_{i}.png")


def gen_street(rng, i):
    """The walkable plane. Pavement, kerb, road. Fully opaque below the ground
    line and empty above it, so it composites over the facades cleanly."""
    img = layer()
    d = ImageDraw.Draw(img)
    d.rectangle([0, GROUND, TILE_W, GROUND + 8], fill=rgba("street_2"))
    d.rectangle([0, GROUND + 8, TILE_W, GROUND + 10], fill=rgba("kerb"))
    d.rectangle([0, GROUND + 10, TILE_W, TILE_H], fill=rgba("street_1"))
    # Paving joints, and a dashed centre line on the road. Both have to finish
    # clear of the gutters, not merely start inside them -- a 6px dash begun at
    # x=372 runs to 377 and puts content in the right gutter, which is a seam
    # every 384px forever. tools/conform.py caught exactly that here.
    for x in range(GUTTER, TILE_W - GUTTER, 11):
        d.rectangle([x, GROUND + 1, x, GROUND + 6], fill=rgba("street_1"))
    for x in range(GUTTER + (i * 5) % 14, TILE_W - GUTTER - 6, 14):
        d.rectangle([x, GROUND + 20, x + 5, GROUND + 20], fill=rgba("kerb"))
    return save(img, f"street_{i}.png")


def gen_fg(rng, i):
    """Foreground clutter, drawn OVER the player at 1.35 parallax. Sparse on
    purpose -- this layer sweeps past fast and clutter here reads as noise."""
    img = layer()
    d = ImageDraw.Draw(img)
    # Railing along the bottom of the frame.
    d.rectangle([0, 248, TILE_W, 249], fill=rgba("shadow"))
    for x in range(GUTTER, TILE_W - GUTTER, 16):
        d.rectangle([x, 248, x, TILE_H], fill=rgba("shadow"))
    if i == 1:
        # A bin, well inside the gutters.
        bx = 140
        d.rectangle([bx, 236, bx + 9, TILE_H], fill=rgba("shadow"))
    return save(img, f"fg_{i}.png")


# ---------------------------------------------------------------------------
# Sprites
# ---------------------------------------------------------------------------
def gen_lamp():
    """Two states side by side: off, on. Same image, only the bulb differs --
    so lighting it cannot shift the post."""
    w, h = 8, 40
    img = Image.new("RGBA", (w * 2, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k in range(2):
        ox = k * w
        d.rectangle([ox + 3, 4, ox + 4, h - 1], fill=rgba("kerb"))
        d.rectangle([ox + 1, 1, ox + 6, 3], fill=rgba("kerb"))
        d.rectangle([ox + 2, 2, ox + 5, 3],
                    fill=rgba("lamp_glow") if k else rgba("win_off"))
    return save(img, "lamp.png")


def gen_cars():
    """Side profile, two sizes. Distant cars are barely more than a lit smear,
    which is exactly right at 0.35 parallax."""
    names = []
    for i, (w, h, body) in enumerate([(11, 5, "far_2"), (13, 5, "mid_2"), (26, 11, "near_3")]):
        img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.rectangle([0, h - 3, w - 1, h - 1], fill=rgba(body))
        d.rectangle([2, 0, w - 3, h - 3], fill=rgba(body))
        d.point((w - 1, h - 3), fill=rgba("win_on"))      # headlight
        d.point((0, h - 3), fill=rgba("neon_pink"))       # taillight
        names.append(save(img, f"car_{i}.png"))
    return names


def gen_neon():
    """Four frames of a sign: two lit states, a dropout, and a half-buzz."""
    w, h = 18, 9
    img = Image.new("RGBA", (w * 4, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    states = [("neon_pink", 1.0), ("neon_cyan", 1.0), (None, 0.0), ("neon_pink", 0.5)]
    for k, (c, frac) in enumerate(states):
        ox = k * w
        if c is None:
            continue
        d.rectangle([ox + 1, 1, ox + int((w - 2) * frac), 2], fill=rgba(c))
        d.rectangle([ox + 1, 5, ox + int((w - 2) * frac), 6], fill=rgba(c))
    return save(img, "neon.png")


def gen_props():
    """Three interactables, each in two states side by side: dormant, then
    active. Paired states, same as the lamp -- only the lit element differs, so
    reacting to the player cannot make the prop shift a pixel."""
    cw, ch = 16, 26
    kinds = ["door", "vending", "busker"]
    img = Image.new("RGBA", (cw * len(kinds) * 2, ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for i, kind in enumerate(kinds):
        for st in range(2):
            ox = (i * 2 + st) * cw
            lit = rgba("win_on") if st else rgba("win_off")
            if kind == "door":
                d.rectangle([ox + 3, ch - 20, ox + 12, ch - 1], fill=rgba("near_1"))
                d.rectangle([ox + 4, ch - 18, ox + 11, ch - 3], fill=lit)
            elif kind == "vending":
                d.rectangle([ox + 4, ch - 18, ox + 11, ch - 1], fill=rgba("near_3"))
                d.rectangle([ox + 5, ch - 16, ox + 10, ch - 7],
                            fill=rgba("neon_cyan") if st else rgba("win_off"))
            else:  # busker: a figure and an instrument
                d.rectangle([ox + 6, ch - 13, ox + 9, ch - 1], fill=rgba("neon_cyan"))
                d.ellipse([ox + 5, ch - 18, ox + 10, ch - 13], fill=rgba("win_on"))
                d.rectangle([ox + 10, ch - 12, ox + 12, ch - 8],
                            fill=rgba("neon_pink") if st else rgba("near_3"))
    return save(img, "props.png")


# ---------------------------------------------------------------------------
# Character
# ---------------------------------------------------------------------------
CH_ROWS = [("idle", 4), ("walk", 6), ("run", 6), ("jump", 4), ("interact", 2)]
CELL_W, CELL_H = 26, 40
CH_H = 32          # feet-to-head, the number every physics constant derives from


def draw_pose(d, ox, oy, row, k):
    """A blob with articulated legs and arms. Crude, but it has a consistent
    baseline and only the limbs move between frames -- which are the two
    properties the anchor solver actually depends on."""
    import math
    cx = ox + CELL_W // 2
    foot = oy + CH_H
    lean, lift = 0, 0
    if row == "run":
        lean = 2
    if row == "jump":
        lift = [0, 3, 5, 1][k]
    hip = foot - 13 - lift
    head_r = 4

    # Legs
    if row in ("walk", "run"):
        phase = k / (6.0) * 2 * math.pi
        amp = 5 if row == "walk" else 7
        for sgn, ph in ((1, phase), (-1, phase + math.pi)):
            dx = int(round(math.sin(ph) * amp))
            d.line([cx, hip, cx + dx, foot], fill=rgba("street_1"), width=2)
    elif row == "jump":
        tuck = [0, 3, 6, 1][k]
        d.line([cx, hip, cx - 3, foot - tuck], fill=rgba("street_1"), width=2)
        d.line([cx, hip, cx + 4, foot - tuck - 1], fill=rgba("street_1"), width=2)
    else:
        d.line([cx - 2, hip, cx - 2, foot], fill=rgba("street_1"), width=2)
        d.line([cx + 2, hip, cx + 2, foot], fill=rgba("street_1"), width=2)

    # Torso
    bob = 1 if (row == "idle" and k in (1, 2)) else 0
    d.rectangle([cx - 3 + lean, hip - 11 + bob, cx + 3 + lean, hip], fill=rgba("neon_cyan"))

    # Arms
    if row in ("walk", "run"):
        phase = k / 6.0 * 2 * math.pi
        amp = 4 if row == "walk" else 6
        for sgn, ph in ((1, phase + math.pi), (-1, phase)):
            dx = int(round(math.sin(ph) * amp))
            d.line([cx + lean, hip - 9 + bob, cx + dx + lean, hip - 2],
                   fill=rgba("mid_2"), width=1)
    elif row == "interact":
        reach = [3, 7][k]
        d.line([cx + lean, hip - 9, cx + reach, hip - 10], fill=rgba("mid_2"), width=1)
        d.line([cx + lean, hip - 9, cx - 2, hip - 2], fill=rgba("mid_2"), width=1)
    elif row == "jump":
        d.line([cx + lean, hip - 9, cx + 5, hip - 13], fill=rgba("mid_2"), width=1)
        d.line([cx + lean, hip - 9, cx - 4, hip - 12], fill=rgba("mid_2"), width=1)
    else:
        d.line([cx - 3, hip - 9 + bob, cx - 4, hip - 1], fill=rgba("mid_2"), width=1)
        d.line([cx + 3, hip - 9 + bob, cx + 4, hip - 1], fill=rgba("mid_2"), width=1)

    # Head
    hy = hip - 11 - head_r + bob
    d.ellipse([cx - head_r + lean, hy - head_r, cx + head_r + lean, hy + head_r],
              fill=rgba("win_on"))


def gen_character():
    cols = max(n for _, n in CH_ROWS)
    img = Image.new("RGBA", (cols * CELL_W, len(CH_ROWS) * CELL_H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for r, (row, n) in enumerate(CH_ROWS):
        for k in range(n):
            draw_pose(d, k * CELL_W, r * CELL_H + (CELL_H - CH_H) // 2 - 2, row, k)
    save(img, "main_character.png")
    # No frames.js here. The sheet goes through tools/extract_frames.py exactly
    # as real art will -- writing the frame table from the generator would be
    # easier (it knows where it put every pose) but would mean the placeholder
    # path and the real path were different code, and the placeholder would stop
    # being a test of the pipeline.
    print("  character: %d rows -> assets/main_character.png "
          "(now run: npm run frames)" % len(CH_ROWS))


def gen_palette():
    """The palette as an image, so it can be pasted into a prompt as a
    reference and fed to conform.py as the quantisation target."""
    sw = 16
    img = Image.new("RGBA", (sw * len(PAL), sw), (0, 0, 0, 255))
    d = ImageDraw.Draw(img)
    for i, name in enumerate(PAL):
        d.rectangle([i * sw, 0, (i + 1) * sw - 1, sw], fill=rgba(name))
    return save(img, "palette.png")


def main():
    os.makedirs(ASSETS, exist_ok=True)
    rng = random.Random(20260825)     # fixed: the placeholder city is stable too
    print("layers:")
    gen_sky(); gen_stars(rng); gen_moon(); gen_far(rng)
    for i in range(3):
        gen_mid(rng, i)
    for i in range(3):
        gen_near(rng, i)
    for i in range(3):
        gen_street(rng, i)
    for i in range(2):
        gen_fg(rng, i)
    print("sprites:")
    gen_lamp(); gen_cars(); gen_neon(); gen_props(); gen_character(); gen_palette()
    print("wrote", len(os.listdir(ASSETS)), "files to assets/")
    print("next: npm run lights && npm run frames")


if __name__ == "__main__":
    main()
