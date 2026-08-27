#!/usr/bin/env python3
"""
Conform every image in raw/ in one go, and say which ones need another try.

The per-file tool prints everything it measured, which is what you want when
you are looking at one image. Twenty-two of those is a wall of text you have to
read to find the two lines that matter, so this prints one row per file and
then a short list of what to go back to.

It also tells you what is still missing, which is the question you actually
have at this stage.

Usage:  python3 tools/conform_all.py [dir]      (default: raw/)
"""
import os
import sys
import glob

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from conform import conform, harmonise, HARMONISE, TARGETS, target_for  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# What a complete set looks like. Layers with variants need all of theirs, or
# the seeded tile picker will ask for an image that is not there.
EXPECTED = (["sky", "stars", "moon", "far", "lamp", "neon", "props", "main_character"]
            + [f"mid_{i}" for i in range(3)]
            + [f"near_{i}" for i in range(3)]
            + ["street_1"]
            + ["fg_1"]
            + [f"car_{i}" for i in range(3)])


def main():
    src_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "raw")
    files = sorted(glob.glob(os.path.join(src_dir, "*.png")))
    if not files:
        print(f"nothing to do -- no .png files in {src_dir}")
        return

    ok, needs_work, unknown = [], [], []
    print(f"{'file':<28} {'block':>5} {'var':>5} {'palette':>7}  notes")
    print("-" * 84)

    for f in files:
        name = os.path.splitext(os.path.basename(f))[0]
        try:
            r = conform(f)
        except ValueError as e:
            unknown.append(name)
            print(f"{name:<28} {'—':>5} {'—':>5} {'—':>7}  {e}")
            continue
        except Exception as e:                       # a corrupt or truncated download
            unknown.append(name)
            print(f"{name:<28} {'—':>5} {'—':>5} {'—':>7}  could not read: {e}")
            continue

        flag = "!!" if r["problems"] else "ok"
        extra = r["problems"][0][0] if r["problems"] else (r["notes"][-1] if r["notes"] else "")
        shown = r["stem"] if r["stem"] == name else f"{name} -> {r['stem']}"
        print(f"{shown:<28} {r['block']:>5} {r['variance']:>5.1f} "
              f"{r['palette']:>7.1f}  {flag} {extra[:40]}")
        (needs_work if r["problems"] else ok).append((r["stem"], r))

    print("-" * 84)
    print(f"{len(ok)} clean, {len(needs_work)} need another try"
          + (f", {len(unknown)} skipped" if unknown else ""))

    if needs_work:
        print("\nGo back to these:")
        for name, r in needs_work:
            print(f"\n  {name}")
            for what, hint in r["problems"]:
                print(f"    - {what}")
                print(f"      {hint}")

    # Check against what was actually WRITTEN, not what the downloads were
    # called: an aliased name like far-skyline.png produces assets/far.png, and
    # counting raw filenames would report far as still missing.
    # Layers that are one continuous surface have to agree with themselves, and
    # that can only be judged once the whole set is on disk.
    for layer, count in HARMONISE.items():
        res = harmonise(layer, count, os.path.join(ROOT, "assets"))
        if res and res[0]:
            print(f"\nharmonised {layer}: matched tone on {res[0]} tile-rows "
                  f"across {', '.join(res[1])}")

    have = {n for n, _ in ok} | {n for n, _ in needs_work}
    missing = [n for n in EXPECTED if n not in have]
    if missing:
        print(f"\nStill missing ({len(missing)}): " + ", ".join(missing))
    else:
        print("\nFull set. Next: npm run frames, then npm run lights.")


if __name__ == "__main__":
    main()
