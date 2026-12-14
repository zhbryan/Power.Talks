#!/usr/bin/env python3
"""Check that the Meeting Tracks hierarchy still covers every committee.

WHY THIS EXISTS

The hierarchy on the Meeting Tracks landing page used to be a hand-written
tree in meetingtracks.jsx, and nobody noticed when it drifted. By 2026-12-13 it
had drifted a long way: 17 committees with meetings on disk had no node at all
(WMWG with 76 meetings, PLWG with 107, RMTTF 107, OTWG 49, IBRWG 34, and the
three board committees among them), while 8 nodes pointed at committee folders
that no longer exist. Nothing failed and nothing logged -- the page simply did
not mention a quarter of the archive.

The tree is now generated from `_committees.json`, so a new committee gets a
node on its own. What generation cannot decide is WHERE a new committee hangs:
that still comes from COMMITTEE_PARENT in meetingtracks.jsx, by hand. A
committee missing from that map lands under "Unfiled", which is visible but is
not an answer. This script is what notices, weekly, that something is sitting
there waiting for a decision.

It reads the parent map out of the .jsx rather than keeping its own copy, so
the check cannot drift from the thing it is checking.

WHAT IT REPORTS

    unfiled      in the ledger, no parent in COMMITTEE_PARENT -> "Unfiled"
    dangling     a parent that is not itself a node
    empty        on the tree but with no meetings on disk
    duplicates   two abbreviations carrying the same committee name, which is
                 how HR and HRG came to be two folders for one committee

Usage:
    python check_meeting_hierarchy.py              # report
    python check_meeting_hierarchy.py --quiet      # findings only
    python check_meeting_hierarchy.py --strict     # exit 1 when anything found

Exit codes: 0 clean (or findings without --strict), 1 findings with --strict,
2 could not read the ledger or the .jsx.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
LEDGER = (PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"
          / "_committees.json")
JSX = PROJECT_ROOT / "html" / "src" / "meetingtracks.jsx"


def _literal(src: str, name: str) -> str:
    """The text of a `const <name> = { ... };` object literal."""
    start = src.index(f"const {name} = ")
    depth, i = 0, src.index("{", start)
    for j in range(i, len(src)):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
    raise ValueError(f"unterminated literal for {name}")


def read_jsx() -> tuple[dict[str, str], set[str], set[str]]:
    """(COMMITTEE_PARENT, SPINE_NAME keys, NOT_IN_HIERARCHY) from the page."""
    src = JSX.read_text(encoding="utf-8")
    parent = dict(re.findall(r'(\w+)\s*:\s*"([^"]+)"',
                             _literal(src, "COMMITTEE_PARENT")))
    spine = set(re.findall(r'(\w+)\s*:', _literal(src, "SPINE_NAME")))
    excluded = set(re.findall(r'"([^"]+)"',
                              src[src.index("const NOT_IN_HIERARCHY"):]
                              .split("\n")[0]))
    return parent, spine, excluded


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--quiet", action="store_true",
                    help="print findings only, no clean-state summary")
    ap.add_argument("--strict", action="store_true",
                    help="exit 1 when there is anything to look at")
    args = ap.parse_args()

    try:
        committees = json.loads(LEDGER.read_text(encoding="utf-8"))["committees"]
    except (OSError, ValueError, KeyError) as e:
        print(f"cannot read the committee ledger ({LEDGER}): {e}")
        return 2
    try:
        parent, spine, excluded = read_jsx()
    except (OSError, ValueError) as e:
        print(f"cannot read the hierarchy from {JSX.name}: {e}")
        return 2

    nodes = (set(committees) - excluded) | spine

    unfiled = sorted(a for a in set(committees) - excluded
                     if a not in parent and a not in spine)
    dangling = sorted({p for a, p in parent.items()
                       if a in nodes and p not in nodes})
    empty = sorted(a for a in nodes
                   if not (committees.get(a) or {}).get("meeting_count"))

    by_name: dict[str, list[str]] = defaultdict(list)
    for abbr, entry in committees.items():
        name = re.sub(r"[^a-z0-9]", "", (entry.get("name") or "").lower())
        if name:
            by_name[name].append(abbr)
    duplicates = sorted(sorted(v) for v in by_name.values() if len(v) > 1)

    findings = bool(unfiled or dangling or duplicates)

    if not args.quiet:
        print(f"ledger: {len(committees)} committee(s); hierarchy: "
              f"{len(nodes)} node(s); excluded: "
              f"{' '.join(sorted(excluded)) or 'none'}")
    if unfiled:
        print(f"\nNO PARENT -- these land under \"Unfiled\" on the page. Add "
              f"each to COMMITTEE_PARENT in {JSX.name}:")
        for a in unfiled:
            e = committees[a]
            print(f"    {a:9s} {e.get('meeting_count', 0):4d} meeting(s)  "
                  f"{(e.get('name') or '')[:52]}")
    if dangling:
        print("\nDANGLING PARENT -- named as a parent but is not a node "
              "itself:")
        for p in dangling:
            print(f"    {p}")
    if duplicates:
        print("\nSAME NAME, TWO ABBREVIATIONS -- probably one committee filed "
              "twice (this is how HR and HRG happened):")
        for group in duplicates:
            for a in group:
                e = committees[a]
                print(f"    {a:9s} {e.get('meeting_count', 0):4d} meeting(s)  "
                      f"{(e.get('name') or '')[:52]}")
            print()
    if empty and not args.quiet:
        print(f"\nno meetings on disk ({len(empty)}), which is fine for a "
              f"committee that has not met yet: {' '.join(empty)}")
    if not findings and not args.quiet:
        print("\nEvery committee in the ledger has a place in the hierarchy.")

    return 1 if (findings and args.strict) else 0


if __name__ == "__main__":
    sys.exit(main())
