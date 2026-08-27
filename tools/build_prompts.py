#!/usr/bin/env python3
"""
Split tools/PROMPTS.md into paste-ready prompt files, one per asset.

PROMPTS.md is a manual: it explains the pipeline, the rules and the reasoning,
and each asset's prompt lives in it as a blockquote. Pasting the whole file into
ChatGPT would not work -- it is thirteen separate generations, not one.

So this assembles them. Each output file is the shared preamble followed by that
asset's prompt, with the blockquote markers stripped: exactly what goes in the
message box, and nothing that does not.

The preamble is repeated in full in every file on purpose. It carries the
palette and the block-size rule, and those have to be present in every single
generation or the images stop belonging to the same city.

Usage:  python3 tools/build_prompts.py     ->  prompts/NN-name.txt
"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "tools", "PROMPTS.md")
OUT = os.path.join(ROOT, "prompts")


def unquote(block):
    """Strip the leading '> ' from a markdown blockquote."""
    lines = [re.sub(r"^> ?", "", ln) for ln in block.splitlines()]
    return "\n".join(lines).strip()


def blockquote_after(text, start):
    """The first blockquote at or after `start`."""
    lines = text[start:].splitlines(keepends=True)
    buf, seen, pos = [], False, start
    for ln in lines:
        if ln.startswith(">"):
            seen = True
            buf.append(ln)
        elif seen and ln.strip() == "":
            buf.append(ln)
        elif seen:
            break
        pos += len(ln)
    return "".join(buf)


def slug(s):
    s = re.sub(r"[`*]", "", s).split("—")[0].strip().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def main():
    text = open(SRC).read()
    preamble = unquote(blockquote_after(text, text.index("## THE PREAMBLE")))

    heads = list(re.finditer(r"^## (\d+[a-z]?)\. (.+)$", text, re.M))
    os.makedirs(OUT, exist_ok=True)
    for i, m in enumerate(heads):
        end = heads[i + 1].start() if i + 1 < len(heads) else len(text)
        section = text[m.start():end]
        body = unquote(blockquote_after(section, 0))
        if not body:
            continue

        title = m.group(2)
        # How many times to run this prompt. Counting the output files named in
        # the heading beats parsing the prose that says so: the heading is
        # already the list of files that have to exist, and it cannot drift out
        # of step with itself the way a sentence elsewhere in the section can.
        outputs = re.findall(r"`(?:assets/)?([a-z0-9_]+\.png)`", m.group(0))
        repeat = ""
        if len(outputs) > 1:
            repeat = (f"run this prompt {len(outputs)} times, varying it each time -> "
                      + ", ".join(outputs))

        # "10" -> "10", "10b" -> "10b", both zero-padded so they sort.
        raw = m.group(1)
        num = raw.zfill(3) if raw[-1].isalpha() else raw.zfill(2)
        name = f"{num}-{slug(title)}.txt"
        with open(os.path.join(OUT, name), "w") as fh:
            clean = re.sub(r"[`*]", "", title).split("—")[0].strip()
            fh.write(f"# {num} - {clean}\n")
            # The download filename, second line, unmissable. Naming the file is
            # the step people get wrong, because the obvious name is the prompt's
            # name and the tool wants the asset's.
            if len(outputs) == 1:
                fh.write(f"# SAVE THE IMAGE AS:  raw/{outputs[0]}\n")
            else:
                fh.write(f"# RUN THIS {len(outputs)} TIMES, varying the arrangement.\n")
                fh.write("# SAVE THE IMAGES AS:  "
                         + ",  ".join("raw/" + o for o in outputs) + "\n")
            fh.write("#\n# Paste everything below this line into ChatGPT as one message.\n")
            fh.write("# " + "-" * 68 + "\n\n")
            fh.write(preamble + "\n\n" + body + "\n")
        print(f"  {name}" + (f"   x{len(outputs)}" if repeat else ""))

    print(f"\n{len(os.listdir(OUT))} prompt files in prompts/")


if __name__ == "__main__":
    main()
