#!/usr/bin/env python3
"""
Split tools/SOUND_PROMPTS.md into paste-ready prompt files, one per sound.

Same idea as build_prompts.py, and simpler: unlike the art prompts, these need
no shared preamble. The palette had to be repeated into every image generation
or the city stopped matching; a sound generator has no equivalent, and the rules
that matter (mono, seamless, headroom) are settings rather than prompt text.

So each file is just that one sound's prompt, ready to paste.

Usage:  python3 tools/build_sound_prompts.py   ->  prompts/sound/NN-name.txt
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "tools", "SOUND_PROMPTS.md")
OUT = os.path.join(ROOT, "prompts", "sound")

# "## 7. bus_brake.wav — the air brake"
HEADING = re.compile(r"^## (\d+)\. (\S+?)\.wav\b")


def main():
    os.makedirs(OUT, exist_ok=True)
    for stale in os.listdir(OUT):
        os.remove(os.path.join(OUT, stale))

    lines = open(SRC).read().splitlines()
    written = []
    for i, ln in enumerate(lines):
        m = HEADING.match(ln)
        if not m:
            continue
        num, name = m.group(1), m.group(2)
        # The first blockquote after the heading is the prompt.
        body = []
        for nxt in lines[i + 1:]:
            if nxt.startswith(">"):
                body.append(re.sub(r"^> ?", "", nxt))
            elif body:
                break
        if not body:
            continue
        path = os.path.join(OUT, f"{int(num):02d}-{name.replace('_', '-')}.txt")
        open(path, "w").write(" ".join(l.strip() for l in body).strip() + "\n")
        written.append(os.path.basename(path))

    for w in written:
        print(w)
    print(f"{len(written)} prompts -> prompts/sound/")


if __name__ == "__main__":
    main()
