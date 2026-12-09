#!/usr/bin/env python3
"""
Daily ERCOT board-level webcast audio grabber (scheduled task target).

ERCOT's Board and its standing committees are webcast by Swagit, not held on
Webex, so webex_recorder.py can never capture them -- see the header of
download_ercot_board_webcast.py. Swagit posts each meeting as an on-demand
video a few hours after it ends (the 2026-12-07 Board meeting was up by 23:07
that evening).

This runs daily, reads the Swagit archive index, and for every board-level
meeting in a recent window whose MP3 is not already on disk, downloads the
audio. A meeting not yet posted is skipped quietly and retried tomorrow, so the
exact run time does not matter -- the window makes it self-healing.

Board meetings are quarterly two-day affairs, so most runs find nothing and
say so in one line. That is the expected result, not a failure.

Audio lands in the recorder's own layout, which is what makes this worth doing:

  Documents Database/ERCOT.STKHDR.MEETS/<COMMITTEE>/<YYYY-MM-DD>/*.mp3

run_meeting_reports.py (7:30 PM) walks today and yesterday looking for exactly
that, so a webcast grabbed in the morning becomes a transcript and a meeting
report the same evening with no further wiring.

Registered as Windows task "Power.Talks Board Webcasts".
Writes its own log because Task Scheduler does not capture stdout.

Usage:
    py -3 daily_ercot_board_webcast_check.py
    py -3 daily_ercot_board_webcast_check.py --dry-run
    py -3 daily_ercot_board_webcast_check.py --days 120      # wider catch-up
    py -3 daily_ercot_board_webcast_check.py --backfill      # the whole archive

Exit codes: 0 nothing failed, 1 at least one download failed (it will be
retried tomorrow regardless).
"""
from __future__ import annotations

import argparse
import datetime
import sys
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import download_ercot_board_webcast as B   # noqa: E402

WINDOW_DAYS = 21          # look back this far; retries a VOD that posts late
LOG_DIR = B.MEETS_ROOT / "_webcast_log"
LOG_FILE = LOG_DIR / "daily_check.log"


def log(msg: str) -> None:
    line = f"[{datetime.datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(line)
    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def main() -> int:
    ap = argparse.ArgumentParser(description="Daily ERCOT board webcast audio grabber.")
    ap.add_argument("--days", type=int, default=WINDOW_DAYS,
                    help=f"look-back window in days (default {WINDOW_DAYS})")
    ap.add_argument("--backfill", action="store_true",
                    help="ignore the window and take every archived meeting "
                         "whose audio is missing")
    ap.add_argument("--video", action="store_true", help="also download full MP4")
    ap.add_argument("--force", action="store_true",
                    help="re-download meetings already on disk -- Swagit "
                         "replaces an entry when its first cut was partial")
    ap.add_argument("--dry-run", action="store_true",
                    help="report what would be downloaded, but download nothing")
    args = ap.parse_args()

    today = datetime.date.today()
    lo = (today - datetime.timedelta(days=args.days)).isoformat()

    try:
        rows = [r for r in B.list_archive() if r["committee"]]
    except (requests.RequestException, RuntimeError) as e:
        log(f"ERROR reading the archive index: {e}")
        return 1
    if not rows:
        log("ERROR: the archive index held no meetings -- page layout changed?")
        return 1

    if args.backfill:
        due = [r for r in rows if r["date"] <= today.isoformat()]
        scope = "backfill (whole archive)"
    else:
        due = [r for r in rows if lo <= r["date"] <= today.isoformat()]
        scope = f"window {lo}..{today}"
    due.sort(key=lambda r: (r["date"], r["committee"]))

    missing = [r for r in due
               if args.force or not B.target_path(r["date"], r["committee"],
                                                  r["title"], "mp3").exists()]
    log(f"index OK: {len(rows)} archived board webcast(s); {scope}; "
        f"{len(due)} in scope, {len(missing)} without audio"
        f"{' [DRY RUN]' if args.dry_run else ''}")

    got = failed = 0
    for r in missing:
        label = f"{r['date']} {r['committee']:<6} {r['title'][:46]}"
        try:
            if B.grab(r, args.video, False, args.dry_run, args.force):
                got += 1
                log(f"{label}: {'WOULD download' if args.dry_run else 'audio done'}"
                    f" ({r['duration']})")
        except (requests.RequestException, RuntimeError) as e:
            failed += 1
            log(f"{label}: failed, will retry tomorrow ({e})")

    log(f"daily check complete: {got} new download(s), {failed} failure(s)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
