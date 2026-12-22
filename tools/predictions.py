"""Copy Our prediction from the clips spreadsheet into puzzles.js.

    python3 tools/predictions.py [path/to/VCTdle clips.xlsx]

The sheet's "Our prediction" column holds a rank for each clip. Each puzzle in puzzles.js whose
clip file matches a row gets that rank as prediction: "Gold". A blank cell removes the puzzle's
prediction, so the game works one out from popularity.js. Clips that aren't in puzzles.js yet are
listed and skipped: run this again once they're added. Needs openpyxl (pip3 install openpyxl).
"""
import re
import sys
from pathlib import Path

import openpyxl

RANKS = ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal", "Radiant"]
ROOT = Path(__file__).resolve().parent.parent
PUZZLES = ROOT / "puzzles.js"


def read_sheet(path):
    sheet = openpyxl.load_workbook(path, read_only=True, data_only=True)["Clips"]
    rows = sheet.iter_rows(values_only=True)
    header = [str(h or "").strip() for h in next(rows)]
    file_col, pick_col = header.index("File"), header.index("Our prediction")
    picks, bad = {}, []
    for row in rows:
        clip = str(row[file_col] or "").strip()
        if not clip:
            continue
        pick = str(row[pick_col] or "").strip()
        rank = next((r for r in RANKS if r.lower() == pick.lower()), None)
        if pick and not rank:
            bad.append(f"{clip}: {pick!r}")
        picks[clip] = rank
    return picks, bad


def apply(text, picks):
    """Returns puzzles.js with each matched puzzle's prediction line set, added or removed."""
    changed, seen = [], set()

    def puzzle(match):
        block = match.group(0)
        clip = re.search(r'file: "clips/([^"]+)"', block)
        if not clip or clip.group(1) not in picks:
            return block
        name = clip.group(1)
        seen.add(name)
        rank = picks[name]
        line = f'    prediction: "{rank}",\n' if rank else ""
        old = re.search(r'^    prediction: .*\n', block, re.M)
        if old:
            new = block[:old.start()] + line + block[old.end():]
        elif rank:
            # After the agent and map line, before the clip
            at = re.search(r'^    agent: .*\n', block, re.M) or re.search(r'^    clip: ', block, re.M)
            end = at.end() if at.group(0).endswith("\n") else at.start()
            new = block[:end] + line + block[end:]
        else:
            new = block
        if new != block:
            changed.append(f"{name}: {rank or 'removed'}")
        return new

    # Each puzzle is a block from "  {" to "  }," at two spaces' indent.
    text = re.sub(r'^  \{\n.*?^  \},?\n', puzzle, text, flags=re.M | re.S)
    return text, changed, seen


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / "VCTdle clips.xlsx"
    if not path.exists():
        sys.exit(f"Can't find the spreadsheet at {path}. Give its path: python3 tools/predictions.py \"path/to/VCTdle clips.xlsx\"")
    picks, bad = read_sheet(path)
    if bad:
        sys.exit("These aren't ranks (use Iron, Bronze, Silver, Gold, Platinum, Diamond, Ascendant, Immortal or Radiant):\n  "
                 + "\n  ".join(bad))
    text, changed, seen = apply(PUZZLES.read_text(encoding="utf-8"), picks)
    PUZZLES.write_text(text, encoding="utf-8")
    print("\n".join(f"Set {c}" for c in changed) or "puzzles.js already matches the sheet.")
    waiting = sorted(c for c, r in picks.items() if r and c not in seen)
    if waiting:
        print(f"Not in the game yet, so skipped: {', '.join(waiting)}")


if __name__ == "__main__":
    main()
