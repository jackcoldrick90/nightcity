#!/usr/bin/env python3
"""
Regenerate src/frames.js from assets/main_character.png.

Ported from ~/Desktop/dev/interactivecv, where it was written against a sheet
of 138px-tall characters. This project's sheet is conformed to the tile grid
first, so the character is 32px tall -- roughly a quarter the size, and every
area and distance threshold below is scaled to match. The algorithm is
unchanged and is the reason this file was worth copying rather than rewriting.

Three stages:

  1. Find every sprite as a connected component of opaque pixels, then group
     those into rows by their baseline. Horizontal band cuts do NOT work here:
     the shoot and jump rows genuinely overlap in y (shoot ends at y688, the
     tucked jump pose starts at y665) while also overlapping in x, so any single
     cut line slices a sprite. Doing it by component sidesteps the problem, and
     baselines separate the rows cleanly (>=95px between rows, <=21px within).

  2. Separate loose FX blobs from character poses. The shoot row draws a muzzle
     flash detached from the gun and a free-flying bullet; neither is a pose, so
     both are classified out rather than inflating that row's count. The row
     itself is detected but not emitted -- the game has no shooting.

  3. Solve a per-frame horizontal anchor by registering each frame's silhouette
     against the animation's mean silhouette. Geometric anchors all fail
     somewhere: an extended punch/point/gun arm drags the bbox centre, and the
     character's bent arms sit at waist height so they pollute a pelvis band.
     Silhouette registration locks onto torso mass instead, which is what the eye
     actually tracks.

Usage:  python3 tools/extract_frames.py
Requires: pillow, numpy
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHEET = os.path.join(ROOT, "assets", "main_character.png")
OUT = os.path.join(ROOT, "src", "frames.js")

# Both are overridable, because the pedestrian sheet needs exactly the same
# treatment -- connected-component slicing and silhouette-registered anchors --
# on a different file with different rows:
#
#   python3 tools/extract_frames.py --sheet assets/pedestrians.png \
#           --out src/ped_frames.js --rows ped0:6,ped1:6,ped2:6

# (name, expected character poses, emit), ordered top to bottom by baseline.
# Every row on the sheet has to be listed so the baseline clustering can assert
# it found them all, but `emit=False` keeps a row out of src/frames.js. The
# shoot row is deliberately not emitted: the game has no shooting.
ROWS = [
    ("idle",     4, True),
    ("walk",     6, True),
    ("run",      6, True),
    ("jump",     4, True),
    ("interact", 2, True),
]

# All scaled from the original sheet's 138px character to this one's 32px.
MAIN_MIN = 90       # opaque px; below this a blob is FX, not a character pose
BULLET_MAX = 12     # opaque px; the smallest loose blob would be this size
FX_MERGE_GAP = 14   # px an FX blob may sit from the pose it belongs to
MIN_BLOB = 8        # opaque px; below this is stray noise
ROW_TOL = 10        # px of baseline spread allowed within one row

CAN_W, CAN_H = 80, 70     # common canvas for silhouette registration
SEARCH = 3                # +/- px searched when registering a frame


def load_mask():
    a = np.array(Image.open(SHEET).convert("RGBA"))
    # Transparent backdrop, but the art carries faint non-zero RGB there.
    return (a[:, :, 3] > 40) & (a[:, :, :3].astype(int).sum(axis=2) > 30)


def components(mask):
    """Every connected blob of opaque pixels, 8-connected, as bbox + area."""
    h, w = mask.shape
    seen = np.zeros(mask.shape, bool)
    out = []
    ys, xs = np.nonzero(mask)
    for i in range(len(ys)):
        sy, sx = ys[i], xs[i]
        if seen[sy, sx]:
            continue
        stack = [(sy, sx)]
        seen[sy, sx] = True
        miny = maxy = sy
        minx = maxx = sx
        n = 0
        while stack:
            y, x = stack.pop()
            n += 1
            if y < miny: miny = y
            if y > maxy: maxy = y
            if x < minx: minx = x
            if x > maxx: maxx = x
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        if n >= MIN_BLOB:
            out.append(dict(x=int(minx), y=int(miny),
                            w=int(maxx - minx + 1), h=int(maxy - miny + 1), n=int(n)))
    return out


def union(a, b):
    x0 = min(a["x"], b["x"]); y0 = min(a["y"], b["y"])
    x1 = max(a["x"] + a["w"], b["x"] + b["w"])
    y1 = max(a["y"] + a["h"], b["y"] + b["h"])
    return dict(x=x0, y=y0, w=x1 - x0, h=y1 - y0, n=a["n"] + b["n"])


def gap(a, b):
    dx = max(0, max(a["x"] - (b["x"] + b["w"]), b["x"] - (a["x"] + a["w"])))
    dy = max(0, max(a["y"] - (b["y"] + b["h"]), b["y"] - (a["y"] + a["h"])))
    return max(dx, dy)


def build_rows(mask):
    """Group sprite components into named rows; return (rows, bullet)."""
    comps = components(mask)
    poses = [c for c in comps if c["n"] >= MAIN_MIN]
    small = [c for c in comps if c["n"] < MAIN_MIN]

    bullets = [c for c in small if c["n"] <= BULLET_MAX]
    assert len(bullets) <= 1, f"expected at most one projectile blob, got {len(bullets)}"
    bullet = bullets[0] if bullets else None

    # Attach loose FX (the muzzle flash) to the pose it belongs to.
    for f in small:
        if f is bullet:
            continue
        near = min(poses, key=lambda p: gap(p, f))
        if gap(near, f) <= FX_MERGE_GAP:
            poses[poses.index(near)] = union(near, f)

    # Cluster by baseline: sprites in a row share a floor line, and rows are far
    # better separated by baseline than by any horizontal cut.
    poses.sort(key=lambda c: c["y"] + c["h"])
    grouped = []
    for c in poses:
        base = c["y"] + c["h"]
        if grouped and base - (grouped[-1][-1]["y"] + grouped[-1][-1]["h"]) <= ROW_TOL:
            grouped[-1].append(c)
        else:
            grouped.append([c])

    assert len(grouped) == len(ROWS), \
        f"found {len(grouped)} rows, expected {len(ROWS)}: " \
        f"{[(len(g), g[0]['y'] + g[0]['h']) for g in grouped]}"

    rows = {}
    for (name, expect, _emit), group in zip(ROWS, grouped):
        assert len(group) == expect, f"row {name}: got {len(group)} poses, expected {expect}"
        group.sort(key=lambda c: c["x"])
        rows[name] = group
    return rows, bullet


def mass_median(mask, f):
    """Column holding half the frame's opaque mass, measured from its left edge.

    Far more robust than the bbox centre when a limb extends: a thin gun arm
    widens the bbox by its full length but adds only a little mass, so the bbox
    centre moves roughly twice as far as the median does.
    """
    cell = mask[f["y"]:f["y"] + f["h"], f["x"]:f["x"] + f["w"]]
    weights = cell.sum(axis=0).astype(float)
    cumulative = np.cumsum(weights)
    return float(np.searchsorted(cumulative, cumulative[-1] / 2))


def place(mask, f, dx):
    """Frame silhouette on the shared canvas: bottom-aligned, shifted by dx."""
    cell = mask[f["y"]:f["y"] + f["h"], f["x"]:f["x"] + f["w"]]
    buf = np.zeros((CAN_H, CAN_W), bool)
    x0 = int(round(CAN_W / 2 - f["w"] / 2 + dx))
    buf[CAN_H - f["h"]:, x0:x0 + f["w"]] = cell
    return buf


def register(mask, frames):
    """Per-frame dx that best aligns each silhouette to the animation mean."""
    # Legs swing through a gait cycle; the torso does not. Weight it higher.
    weight = np.ones((CAN_H, CAN_W), np.float32)
    weight[int(CAN_H * 0.62):] = 0.45

    # Start from aligned mass medians rather than aligned bbox centres. The
    # refinement below is a fixed-point iteration against the mean silhouette,
    # so it only finds a local optimum -- and when several frames in a row share
    # the same bias (the two gun-extended shoot poses, say) they drag that mean
    # with them and the iteration happily sits in the wrong place. A robust
    # starting point is what keeps it honest.
    dxs = [f["w"] / 2 - mass_median(mask, f) for f in frames]
    mean = sum(dxs) / len(dxs)
    dxs = [d - mean for d in dxs]

    for _ in range(12):
        ref = np.stack([place(mask, f, d).astype(np.float32)
                        for f, d in zip(frames, dxs)]).mean(axis=0) * weight
        nxt = []
        for f, d in zip(frames, dxs):
            best, best_dx = None, d
            for cand in np.arange(d - SEARCH, d + SEARCH + 0.01, 1.0):
                score = (place(mask, f, cand).astype(np.float32) * weight * ref).sum()
                if best is None or score > best:
                    best, best_dx = score, float(cand)
            nxt.append(best_dx)
        mean = sum(nxt) / len(nxt)          # zero-mean: no net drift per animation
        nxt = [v - mean for v in nxt]
        if max(abs(nxt[i] - dxs[i]) for i in range(len(frames))) < 0.5:
            return nxt
        dxs = nxt
    return dxs


def parse_args():
    import argparse
    global SHEET, OUT, ROWS
    ap = argparse.ArgumentParser()
    ap.add_argument("--sheet")
    ap.add_argument("--out")
    ap.add_argument("--rows", help="name:count,name:count,... top to bottom")
    a = ap.parse_args()
    if a.sheet:
        SHEET = os.path.join(ROOT, a.sheet)
    if a.out:
        OUT = os.path.join(ROOT, a.out)
    if a.rows:
        ROWS = [(n, int(c), True) for n, c in
                (r.split(":") for r in a.rows.split(","))]


def main():
    parse_args()
    mask = load_mask()
    lines = [
        "// AUTO-GENERATED from assets/main_character.png by tools/extract_frames.py",
        "// Run `npm run frames` after conforming a new character sheet.",
        "// Each frame: x,y,w,h = source rect on the sheet.",
        "//   ax,ay = anchor inside that rect. The anchor is the character's ground-contact",
        "//   point: ay is the sole of the lowest foot, ax is a torso-registered centre line",
        "//   solved by silhouette cross-correlation so swinging limbs don't shift the body.",
        "export const SHEET = { src: 'assets/main_character.png' };",
        "export const FRAMES = {",
    ]
    rows, _bullet = build_rows(mask)
    for name, _expect, emit in ROWS:
        if not emit:
            print(f"{name:6s} skipped (not used by the game)")
            continue
        frames = rows[name]
        dxs = register(mask, frames)
        print(f"{name:6s} {len(frames)} frames  h={[f['h'] for f in frames]}  "
              f"dx={[round(d, 1) for d in dxs]}")
        lines.append(f"  {name}: [")
        for f, d in zip(frames, dxs):
            ax = round(f["w"] / 2 - d, 1)
            lines.append(f"    {{ x:{f['x']}, y:{f['y']}, w:{f['w']}, h:{f['h']}, "
                         f"ax:{ax}, ay:{f['h']} }},")
        lines.append("  ],")
    lines.append("};")

    with open(OUT, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
