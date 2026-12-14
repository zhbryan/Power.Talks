#!/usr/bin/env python3
"""Keep the committee list current as ERCOT's stakeholder structure changes.

The downloader's COMMITTEES dict is a hand-maintained list of committees whose
*document pages* we scrape, and it goes stale: ERCOT stands up working groups
(CIPWG, TWG), renames them and retires others, and until someone edits that
dict a new group's meetings have nowhere to be filed. The Webex recorder hit
this first -- CIPWG and TWG recordings were headed for `_unfiled/<date>`.

This module derives the live committee set from the calendar log the logger
already writes, and creates the missing `ERCOT.STKHDR.MEETS/<ACRONYM>/`
folders, so a committee that appears on ERCOT's calendar is filed correctly on
the next run without anyone editing code.

Where the names come from: the logger stores each meeting's committee name
from ERCOT's calendar and marks it `group_verified` when the meeting title's
acronym corroborates it (see ercot_calendar_logger.verify_group). A verified
pair is exactly what is wanted here -- an acronym together with its full name.

Discovery is stricter than that verification, though. Verification accepts an
acronym whose letters merely run in order through the name, which is right for
keeping ERCOT's own label but too loose for inventing a committee: "Batch/CTP
Workshop 4a" carries the TXSETLP group name, and C-T-P does run through
"Texas Standard Electronic TransacTions/Load Profiling", so a loose test would
have created a bogus CTP committee. Here the acronym must BE the name's
initials, or the name must start with it.

Two sources, because neither alone is complete: the calendar log says what is
still *active*, and the committee folders say what has ever been *filed*. A
group whose meetings are all archive never appears on the current calendar.

Outputs:
    Documents Database/ERCOT.STKHDR.MEETS/_committees.json
        {"generated": …, "committees": {"CIPWG": {
             "name": …, "first_seen": …,
             "in_downloader_registry": false,   # document pages scraped?
             "on_calendar": true,               # on the current calendar?
             "meeting_count": 2,                # date folders on disk
             "latest_meeting": "2026-12-04"}}}

    This ledger is what the website's Meeting Tracks hierarchy is generated
    from (html/src/meetingtracks.jsx), so anything missing here is missing a
    node on the page. That is not hypothetical: the hierarchy used to be a
    hand-written tree and had drifted to 17 committees with meetings and no
    node at all.

Usage:
    python committee_registry.py                 # report, create nothing
    python committee_registry.py --create        # create folders for new ones
    python committee_registry.py --create --quiet
"""
from __future__ import annotations

import argparse
import glob
import importlib.util
import json
import re
import sys
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
MEETS_ROOT = PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"
CALENDAR_LOG = MEETS_ROOT / "_calendar_log"
LEDGER = MEETS_ROOT / "_committees.json"

sys.path.insert(0, str(HERE))

# Words that carry no initial in an ERCOT committee name.
_STOP = {"of", "and", "the", "for", "to", "a", "in", "on", "at"}


# ─── THE STRICT TEST ─────────────────────────────────────────────────────────
def initials(phrase: str) -> str:
    return "".join(w[0] for w in re.findall(r"[A-Za-z&]+", phrase or "")
                   if w.lower() not in _STOP).upper()


def names_committee(acronym: str, phrase: str) -> bool:
    """True only when `phrase` really is the expansion of `acronym`: either its
    initials spell the acronym, or it already starts with it (ERCOT writes some
    names as "IBRWG Inverter-Based Resource Working Group")."""
    if not acronym or not phrase:
        return False
    letters = re.sub(r"[^A-Z0-9]", "", acronym.upper())
    if not letters:
        return False
    if re.sub(r"[^A-Za-z]", "", phrase).upper().startswith(letters):
        return True
    return initials(phrase) == letters


# ─── SOURCES ─────────────────────────────────────────────────────────────────
def discover_from_calendar_log() -> dict[str, str]:
    """{acronym: full name} for every committee the calendar log shows with a
    verified name."""
    try:
        import ercot_calendar_logger as cl
    except ImportError:
        return {}
    found: dict[str, str] = {}
    for path in sorted(glob.glob(str(CALENDAR_LOG / "*.json"))):
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for m in data.get("meetings", []):
            group = m.get("group")
            if not group or not m.get("group_verified"):
                continue
            for acronym in cl.title_acronyms(m.get("title", "")):
                if names_committee(acronym, group):
                    found.setdefault(acronym, group)
                    break
    return found


def downloader_registry() -> set[str]:
    """Acronyms the document downloader already scrapes."""
    try:
        spec = importlib.util.spec_from_file_location(
            "_stkhdr_dl", HERE / "download_ercot_stkhdr.py")
        mod = importlib.util.module_from_spec(spec)
        sys.modules["_stkhdr_dl"] = mod
        spec.loader.exec_module(mod)
        return set(mod.COMMITTEES)
    except Exception:
        return set()


def folders_on_disk() -> set[str]:
    if not MEETS_ROOT.is_dir():
        return set()
    return {p.name for p in MEETS_ROOT.iterdir()
            if p.is_dir() and not p.name.startswith("_")}


DATE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def profile_full_name(folder: Path, dates: list[str]) -> str:
    """ERCOT's own name for a committee, from the newest meeting Profile.json
    that carries one.

    For a committee the calendar log has never seen, the profiles are the only
    place its full name is written down: the downloader's COMMITTEES registry
    stores a URL and a slug but no name.
    """
    for date in reversed(dates):
        for prof in sorted((folder / date / "Quick runs").glob("*Profile.json")):
            try:
                data = json.loads(prof.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            name = (data.get("committee_full_name") or "").strip()
            if name:
                return name
    return ""


def archive_census() -> dict[str, dict]:
    """{acronym: {"meeting_count", "latest_meeting", "name"}} for every
    committee folder that actually holds meetings.

    The calendar log only reaches back as far as the logger has been running,
    so it cannot see a committee whose meetings are all archive. On 2026-12-13
    PLWG had 107 meetings on disk and no ledger entry at all -- and because the
    website's hierarchy is generated from this ledger, the Planning Working
    Group had no node on the page. Folders are the ground truth for what has
    been filed; the calendar is the ground truth for what is still active. The
    ledger has to carry both, or anything historical silently disappears from
    the site.

    This never creates a folder. A folder here already exists because some
    earlier deliberate step made it, so recording it invents nothing -- which
    is why it can be laxer than the strict acronym test above.
    """
    out: dict[str, dict] = {}
    if not MEETS_ROOT.is_dir():
        return out
    for folder in sorted(MEETS_ROOT.iterdir()):
        if not folder.is_dir() or folder.name.startswith("_"):
            continue
        dates = sorted(p.name for p in folder.iterdir()
                       if p.is_dir() and DATE_DIR_RE.match(p.name))
        if not dates:
            continue
        out[folder.name] = {
            "meeting_count": len(dates),
            "latest_meeting": dates[-1],
            "name": profile_full_name(folder, dates),
        }
    return out


def load_ledger() -> dict:
    if LEDGER.exists():
        try:
            return json.loads(LEDGER.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    return {"generated": "", "committees": {}}


def known_committees() -> set[str]:
    """Every acronym this project can file a meeting under: the downloader's
    registry, the folders on disk, and anything the ledger has recorded. This
    is what callers should use instead of the static dict."""
    return downloader_registry() | folders_on_disk() | set(load_ledger().get("committees", {}))


# ─── SYNC ────────────────────────────────────────────────────────────────────
def sync(create: bool = False) -> dict:
    discovered = discover_from_calendar_log()
    registry = downloader_registry()
    on_disk = folders_on_disk()
    archive = archive_census()
    ledger = load_ledger()
    entries = ledger.get("committees", {})
    today = datetime.now().strftime("%Y-%m-%d")

    created, recorded = [], []
    for acronym, name in sorted(discovered.items()):
        entry = entries.get(acronym)
        if entry is None:
            entry = {"name": name, "first_seen": today}
            recorded.append(acronym)
        else:
            entry["name"] = name
        entries[acronym] = entry
        if acronym not in on_disk and create:
            (MEETS_ROOT / acronym).mkdir(parents=True, exist_ok=True)
            created.append(acronym)

    # Everything with meetings on disk belongs in the ledger too, whether or
    # not the calendar log has ever seen it. A calendar-verified name is
    # ERCOT's own label, so it always wins; the profile name only fills a gap.
    archive_only = []
    for acronym, census in sorted(archive.items()):
        entry = entries.get(acronym)
        if entry is None:
            entry = {"name": census["name"] or acronym, "first_seen": today}
            recorded.append(acronym)
            archive_only.append(acronym)
        elif not (entry.get("name") or "").strip():
            entry["name"] = census["name"] or acronym
        entries[acronym] = entry

    # One pass, so every entry carries the same derived fields no matter which
    # source put it there. These are recomputed rather than accumulated: a
    # committee that drops off the calendar should stop claiming to be on it.
    for acronym, entry in entries.items():
        census = archive.get(acronym)
        entry["in_downloader_registry"] = acronym in registry
        entry["on_calendar"] = acronym in discovered
        entry["meeting_count"] = census["meeting_count"] if census else 0
        entry["latest_meeting"] = census["latest_meeting"] if census else ""

    # Drop entries with nothing left behind them: no folder, no meetings, and
    # not on the calendar. Without this the ledger only ever grows, and because
    # the website's hierarchy is generated from it, a retired or renamed
    # acronym keeps its node forever -- HRG lingered exactly this way after it
    # was merged into HR, as a parentless node with no meetings. A committee
    # that still has a folder is kept even with no meetings: it has been stood
    # up and simply has not met yet.
    dropped = sorted(a for a, e in entries.items()
                     if a not in on_disk and a not in discovered
                     and not e.get("meeting_count"))
    for acronym in dropped:
        del entries[acronym]

    result = {
        "archive_only": archive_only,
        "dropped": dropped,
        "with_meetings": sum(1 for e in entries.values()
                             if e.get("meeting_count")),
        "discovered": discovered,
        "new_folders": created,
        "missing_folders": sorted(set(discovered) - on_disk - set(created)),
        "newly_recorded": recorded,
        "not_in_registry": sorted(set(discovered) - registry),
        "registry_only": sorted(registry - set(discovered)),
    }
    if create:
        ledger["generated"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
        ledger["committees"] = entries
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        LEDGER.write_text(json.dumps(ledger, indent=2, ensure_ascii=False),
                          encoding="utf-8")
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--create", action="store_true",
                    help="create folders for newly discovered committees and "
                         "write the ledger")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    if not CALENDAR_LOG.is_dir():
        print(f"No calendar log at {CALENDAR_LOG} -- run ercot_calendar_logger.py first.")
        return 1

    r = sync(create=args.create)
    verb = "created" if args.create else "would create"
    print(f"{len(r['discovered'])} committee(s) on ERCOT's calendar; "
          f"{verb} {len(r['new_folders']) or len(r['missing_folders'])} folder(s)")
    print(f"{r['with_meetings']} committee(s) hold meetings on disk")
    if r["dropped"]:
        print("\ndropped from the ledger -- no folder, no meetings, not on the "
              "calendar (a retired or renamed acronym):")
        for acronym in r["dropped"]:
            print(f"    - {acronym}")
    if r["archive_only"] and not args.quiet:
        print("\nrecorded from the archive -- meetings on disk but never on "
              "the calendar log (these had no node on the website):")
        for acronym in r["archive_only"]:
            print(f"    + {acronym}")
    for acronym in (r["new_folders"] or r["missing_folders"]):
        print(f"    + {acronym:<9} {r['discovered'][acronym][:60]}")
    if r["not_in_registry"] and not args.quiet:
        print("\nactive on the calendar but not in the downloader's COMMITTEES "
              "registry (no document scraping, meetings still file correctly):")
        for acronym in r["not_in_registry"]:
            print(f"    {acronym:<9} {r['discovered'][acronym][:60]}")
    if r["registry_only"] and not args.quiet:
        print(f"\nin the registry with no meeting on the current calendar "
              f"({len(r['registry_only'])}): {' '.join(r['registry_only'])}")
    if args.create:
        print(f"\nledger: {LEDGER}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
