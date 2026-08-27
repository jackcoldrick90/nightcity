#!/usr/bin/env python3
"""
Build assets/palette.png from the art that actually exists.

The original palette was invented before any real art did -- 23 colours picked
by hand to drive the placeholder generator. Locking twenty-two real generations
to it turned out to be destructive: a facade tile arrived with 1,841 distinct
colours and left with 11. Every bit of shading, every difference between one
wall and the next, every soft edge, collapsed into a handful of flat purples.
That is what made the city look muddy, and it is why nothing receded into the
distance -- there were no mid-tones left to put the far layers in.

So: harvest the colours from the sources instead of imposing them. The palette
stays locked and shared, which is what keeps twenty-two separate generations
looking like one place; it is just derived from the art rather than from a guess
made before the art existed.

Some colours are non-negotiable and are forced in:

  * the light colours the engine draws with (lamp, star, neon, lit windows) --
    ambience.js names them by hex, and they must round-trip exactly
  * #1e1a35, the unlit window -- extract_lights.py finds every window in the
    city by looking for precisely this colour, so shifting it by one step would
    blind the whole lighting system

Usage:  python3 tools/build_palette.py [N]        (default 48 colours)
"""
import os
import sys
import glob
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Must survive verbatim. See the docstring.
KEEP = [
    (0x1e, 0x1a, 0x35),   # unlit window -- extract_lights.py keys on this
    (0xff, 0xd9, 0x8a),   # lit window, warm
    (0x8a, 0xd4, 0xff),   # lit window, cool
    (0xff, 0xb5, 0x4a),   # lamp
    (0xe8, 0xf0, 0xff),   # star
    (0xff, 0x5f, 0xa2),   # neon pink
    (0x4f, 0xe3, 0xff),   # neon cyan
    (0xff, 0xf4, 0xd6),   # moon
]


def sample(paths, per_image=60000):
    """Collect pixels from every source, at the scale they will be used."""
    out = []
    for p in paths:
        px = np.array(Image.open(p).convert("RGBA"))
        n = max(1, px.shape[1] // 384)
        px = px[::n, ::n]
        px = px[px[..., 3] > 128][:, :3]
        if len(px) > per_image:
            px = px[np.random.default_rng(0).choice(len(px), per_image, replace=False)]
        out.append(px.astype(np.float32))
    return np.concatenate(out)


def kmeans(px, k, iters=24, seed=0):
    """Plain k-means, seeded from a spread of the data so the dark end -- which
    is most of a night scene -- does not swallow every centre."""
    rng = np.random.default_rng(seed)
    lum = px @ np.array([0.30, 0.59, 0.11], dtype=np.float32)
    order = np.argsort(lum)
    centres = px[order[np.linspace(0, len(px) - 1, k).astype(int)]].copy()
    for _ in range(iters):
        d = ((px[:, None, :] - centres[None, :, :]) ** 2).sum(axis=2)
        who = d.argmin(axis=1)
        for i in range(k):
            m = who == i
            if m.any():
                centres[i] = px[m].mean(axis=0)
    return np.clip(np.round(centres), 0, 255).astype(np.uint8)


def main():
    k = int(sys.argv[1]) if len(sys.argv) > 1 else 48
    paths = sorted(glob.glob(os.path.join(ROOT, "raw", "*.png")))
    if not paths:
        sys.exit("no sources in raw/")
    print(f"sampling {len(paths)} source images...")
    px = sample(paths)
    print(f"  {len(px)} pixels, {len(np.unique(px.astype(np.uint8), axis=0))} distinct colours")

    # Leave room for the forced colours, then drop any harvested centre that is
    # nearly one of them so the palette does not spend two slots on one colour.
    keep = np.array(KEEP, dtype=np.uint8)
    centres = kmeans(px, max(4, k - len(keep)))
    far = [c for c in centres
           if np.abs(c.astype(np.int16) - keep.astype(np.int16)).max(axis=1).min() > 8]
    pal = np.array(list(keep) + far, dtype=np.uint8)

    lum = pal @ np.array([0.30, 0.59, 0.11])
    pal = pal[np.argsort(lum)]
    print(f"  -> {len(pal)} colours, brightness {lum.min():.0f}-{lum.max():.0f}")
    mids = int(((lum > 60) & (lum < 150)).sum())
    print(f"  {mids} of them are mid-tones (the old palette had 0)")

    sw = 16
    img = Image.new("RGB", (sw * len(pal), sw))
    for i, c in enumerate(pal):
        img.paste(tuple(int(v) for v in c), (i * sw, 0, (i + 1) * sw, sw))
    img.save(os.path.join(ROOT, "assets", "palette.png"))
    print("wrote assets/palette.png")


if __name__ == "__main__":
    main()
