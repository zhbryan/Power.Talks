#!/usr/bin/env python3
"""
Download an ERCOT Board-level meeting recording from the Swagit webcast archive.

ERCOT's Board and its standing committees are NOT held on Webex. They are
webcast by Swagit and are the one family of meetings the Webex recorder can
never capture: their calendar pages carry no meeting number and no password, so
webex_recorder.py reaches them, finds nothing to join, and skips. Found on
2026-12-07, when all four of that day's board-level meetings skipped for that
reason while their webcasts were archived and downloadable the same night.

Swagit posts each meeting as an on-demand HLS video a few hours after it ends
(the 2026-12-07 Board meeting was up by 23:07 the same evening). This is the
same shape of problem as the PUCT open meetings, and the same answer as
download_puct_openmeeting.py: take the archived VOD instead of trying to sit in
the live meeting.

  1. fetch the archive index   https://ercot.new.swagit.com/views/95/
  2. find the row for the wanted date/title -> its numeric video id
  3. fetch /videos/<id> and extract the <source src="...playlist.m3u8">
  4. download it with ffmpeg to MP3 (audio, default) and/or MP4 (video)

The video id is meeting-specific and NOT derivable from the date, so the index
MUST be scraped for the real URL.

Output follows the recorder's own convention, so the rest of the pipeline --
transcribe_meeting.py, gen_meeting_report.py, run_meeting_reports.py -- picks
these up with no changes at all:

  Documents Database/ERCOT.STKHDR.MEETS/<COMMITTEE>/<YYYY-MM-DD>/
      <YYYY-MM-DD>_<COMMITTEE>_<slug>.mp3

Usage:
  py -3 download_ercot_board_webcast.py --list
  py -3 download_ercot_board_webcast.py --list --days 120
  py -3 download_ercot_board_webcast.py 2026-12-07                  # every board body that day
  py -3 download_ercot_board_webcast.py 2026-12-07 --committee BOARD
  py -3 download_ercot_board_webcast.py 2026-12-07 --title "Board of Directors"
  py -3 download_ercot_board_webcast.py 2026-12-07 --video          # also full MP4
  py -3 download_ercot_board_webcast.py 2026-12-07 --dry-run
"""
from __future__ import annotations

import argparse
import datetime
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
MEETS_ROOT = PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36")
CRLF = "\r\n"           # ffmpeg wants each -headers line terminated itself

# The archive index is the iframe that ERCOT embeds on /committees/board.
SWAGIT_HOST = "https://ercot.new.swagit.com"
ARCHIVE_URL = f"{SWAGIT_HOST}/views/95/"

# ffmpeg installed via winget lands here; fall back to PATH.
_WINGET_FFMPEG = r"C:\Users\chunl\AppData\Local\Microsoft\WinGet\Links\ffmpeg.exe"
FFMPEG = (_WINGET_FFMPEG if os.path.exists(_WINGET_FFMPEG)
          else shutil.which("ffmpeg") or "ffmpeg")

# ── WHICH BODIES THIS SCRIPT OWNS ────────────────────────────────────────────
# Keyed by the committee folder already in Documents Database/ERCOT.STKHDR.MEETS.
# Matched against the meeting TITLE only -- never the calendar's "group" field,
# which lumps the Annual Meeting of ERCOT Members in with "Board of Directors"
# even though that one is not webcast and is not in this archive. Matching the
# title keeps the claim honest: these are the meetings Swagit really carries.
#
# '&' is normalised to 'and' first, so ERCOT's own inconsistency between
# "HR & Governance" and "Human Resources and Governance" costs nothing. The
# misspelling in "Finance & Audit Commitee Meeting" is ERCOT's, and is why
# these are prefix phrases rather than whole titles.
BOARD_BODIES: dict[str, tuple[str, ...]] = {
    "BOARD": ("board of directors",),
    "FA":    ("finance and audit",),
    "HRG":   ("human resources and governance", "hr and governance"),
    "TS":    ("technology and security",),
    "RM":    ("reliability and markets",),
    "NOMC":  ("nominating committee",),
}


def normalise(text: str) -> str:
    s = (text or "").replace("&", " and ").lower()
    return re.sub(r"\s+", " ", s).strip()


def board_committee(title: str) -> str | None:
    """The committee folder for a board-level meeting title, else None.

    None means 'not one of ours' -- a stakeholder meeting that belongs to the
    Webex recorder, or the Annual Meeting of Members, which nobody carries.
    """
    low = normalise(title)
    for cmte, phrases in BOARD_BODIES.items():
        if any(p in low for p in phrases):
            return cmte
    return None


def slugify(text: str) -> str:
    """Same rule as webex_recorder.slugify, so filenames match the recorder's."""
    s = re.sub(r"[^A-Za-z0-9]+", "-", text or "").strip("-")
    return re.sub(r"-{2,}", "-", s)[:60] or "Meeting"


# ── READING THE ARCHIVE ──────────────────────────────────────────────────────
def fetch(url: str) -> str:
    r = requests.get(url, headers={"User-Agent": UA, "Referer": ARCHIVE_URL},
                     timeout=90)
    if r.status_code != 200:
        raise RuntimeError(f"{url} -> HTTP {r.status_code}")
    return r.text


_ROW_RE = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S)
_VID_RE = re.compile(r"/videos/(\d+)")


def parse_archive(html: str) -> list[dict]:
    """Every archived webcast in the index: video_id, title, date, duration.

    One flat list rather than per-section parsing: the section panes are
    presentation only, and the titles already say which body met. Rows whose
    date will not parse are dropped rather than guessed at.
    """
    out = []
    for row in _ROW_RE.findall(html):
        m = _VID_RE.search(row)
        if not m:
            continue
        cells = [c.strip() for c in
                 re.sub(r"&nbsp;", " ", re.sub(r"<[^>]+>", "\t", row)).split("\t")
                 if c.strip()]
        if len(cells) < 2:
            continue
        title, raw_date = cells[0], cells[1]
        try:
            day = datetime.datetime.strptime(raw_date, "%b %d, %Y").date()
        except ValueError:
            continue
        out.append({
            "video_id": m.group(1),
            "title": title,
            "date": day.isoformat(),
            "duration": cells[2] if len(cells) > 2 else "",
            "committee": board_committee(title),
        })
    return out


def list_archive() -> list[dict]:
    return parse_archive(fetch(ARCHIVE_URL))


# Swagit hands the playlist to video.js from inline script, as
#     var source = {type: "application/x-mpegURL", src: "https://...m3u8"};
# NOT from an HTML <source> tag the way AdminMonitor does for PUCT. The
# <source> form is tried too, in case they ever move to it, and a bare quoted
# .m3u8 URL last. rtmp:// appears on the same page and must never be picked,
# which is why every pattern insists on http(s).
_M3U8_RES = (
    re.compile(r'src\s*[:=]\s*"(https?://[^"\s]+\.m3u8[^"\s]*)"', re.I),
    re.compile(r'<source[^>]+src="(https?://[^"]+\.m3u8[^"]*)"', re.I),
    re.compile(r'"(https?://[^"\s]+\.m3u8[^"\s]*)"'),
)


def stream_url(video_id: str) -> str | None:
    """A URL ffmpeg can read for this video id, or None if nothing plays yet.

    Prefers the HLS playlist out of the player. Falls back to /videos/<id>/
    download, which 302s to a presigned S3 MP4 of the same recording -- a
    second route worth having, because the first one broke once already when
    the player markup turned out not to match PUCT's.
    """
    html = fetch(f"{SWAGIT_HOST}/videos/{video_id}")
    for rx in _M3U8_RES:
        m = rx.search(html)
        if m:
            return m.group(1)
    return presigned_mp4(video_id)


def presigned_mp4(video_id: str) -> str | None:
    """The redirect target of Swagit's own download link, or None.

    The signature is GET-only and expires in an hour, so it is resolved at
    the moment of use and never cached.
    """
    r = requests.get(f"{SWAGIT_HOST}/videos/{video_id}/download",
                     headers={"User-Agent": UA, "Referer": ARCHIVE_URL},
                     allow_redirects=False, timeout=90)
    loc = r.headers.get("Location", "")
    return loc if r.status_code in (301, 302, 303, 307, 308) and loc else None


# ── DOWNLOADING ──────────────────────────────────────────────────────────────
def target_path(date_s: str, committee: str, title: str, ext: str) -> Path:
    """Where the recorder would have put it, had it been able to record it."""
    folder = MEETS_ROOT / committee / date_s
    return folder / f"{date_s}_{committee}_{slugify(title)}.{ext}"


def ffmpeg_pull(m3u8: str, out_path: Path, audio_only: bool) -> None:
    """Download the HLS VOD to out_path. Audio -> MP3; video -> MP4 (copy).

    Writes to a .part file and renames on success, so an interrupted run
    leaves nothing that looks like a finished recording -- the daily check
    decides what to do by whether the .mp3 exists.
    """
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".part")
    # -f is explicit because the output is written to a .part name, and ffmpeg
    # picks the muxer from the extension: without it every pull dies on
    # "Unable to choose an output format for '....mp3.part'".
    if audio_only:
        args = ["-vn", "-acodec", "libmp3lame", "-q:a", "4", "-f", "mp3"]
    else:
        args = ["-map", "0:p:0:v:0?", "-map", "0:p:0:a:0?",
                "-c", "copy", "-bsf:a", "aac_adtstoasc", "-f", "mp4"]
    # The stream host answers 403 to ffmpeg's own Lavf user-agent, so it has to
    # introduce itself the way the player does. Without these two headers every
    # pull fails with "403 Forbidden" while the very same URL is fine in curl.
    cmd = [FFMPEG, "-y", "-loglevel", "warning",
           "-user_agent", UA,
           "-headers", "Referer: " + SWAGIT_HOST + "/" + CRLF,
           "-i", m3u8, *args, str(tmp)]
    print("  " + " ".join(cmd))
    rc = subprocess.call(cmd)
    if rc != 0 or not tmp.exists() or tmp.stat().st_size == 0:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg failed (rc={rc}) for {out_path.name}")
    tmp.replace(out_path)
    mb = out_path.stat().st_size / (1024 * 1024)
    print(f"  saved {out_path} ({mb:.1f} MB)")


def grab(meeting: dict, want_video: bool, video_only: bool,
         dry_run: bool = False, force: bool = False) -> bool:
    """Fetch one meeting's audio and/or video. True if anything was written.

    force re-takes a meeting already on disk. That is not hypothetical:
    Swagit REPLACES an entry after first posting it. The 2026-12-07 Board
    meeting was published as 58m 36s and was 02h 20m a few hours later, under
    a new stream UUID and the same video id -- the first cut was partial. A
    normal run keeps what it has (otherwise every run would re-pull the whole
    window), so growing durations are caught by eye in --list and re-taken
    with --force.
    """
    cmte, title, date_s = meeting["committee"], meeting["title"], meeting["date"]
    mp3 = target_path(date_s, cmte, title, "mp3")
    mp4 = target_path(date_s, cmte, title, "mp4")
    need_audio = not video_only and (force or not mp3.exists())
    need_video = (want_video or video_only) and (force or not mp4.exists())
    if not need_audio and not need_video:
        print(f"  {cmte} {date_s}: already on disk")
        return False
    if dry_run:
        if need_audio:
            print(f"  WOULD download audio -> {mp3}")
        if need_video:
            print(f"  WOULD download video -> {mp4}")
        return True

    m3u8 = stream_url(meeting["video_id"])
    if not m3u8:
        raise RuntimeError(f"video {meeting['video_id']} has no playable stream yet")
    print(f"  stream: {m3u8}")
    wrote = False
    if need_audio:
        ffmpeg_pull(m3u8, mp3, audio_only=True)
        wrote = True
    if need_video:
        ffmpeg_pull(m3u8, mp4, audio_only=False)
        wrote = True
    return wrote


# ── MAIN ─────────────────────────────────────────────────────────────────────
def parse_date(raw: str) -> str:
    for fmt in ("%Y-%m-%d", "%Y%m%d"):
        try:
            return datetime.datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            pass
    sys.exit(f"ERROR: date must be YYYY-MM-DD or YYYYMMDD, got {raw!r}")


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("date", nargs="?", help="meeting date, YYYY-MM-DD or YYYYMMDD")
    ap.add_argument("--list", action="store_true",
                    help="list archived webcasts instead of downloading")
    ap.add_argument("--days", type=int, default=400,
                    help="with --list, how far back to look (default 400)")
    ap.add_argument("--committee", help="only this committee folder (e.g. BOARD)")
    ap.add_argument("--title", help="only meetings whose title contains this")
    ap.add_argument("--video", action="store_true", help="also download full MP4")
    ap.add_argument("--video-only", action="store_true", help="download MP4 only")
    ap.add_argument("--all-bodies", action="store_true",
                    help="include archived meetings this script does not own "
                         "(TAC, workshops) -- filed by the recorder's own rule")
    ap.add_argument("--force", action="store_true",
                    help="re-download even if the audio is already on disk "
                         "(use when Swagit has replaced a partial recording)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    if not args.date and not args.list:
        ap.error("give a date, or --list")

    try:
        rows = list_archive()
    except (requests.RequestException, RuntimeError) as e:
        sys.exit(f"ERROR reading the archive index: {e}")
    if not rows:
        sys.exit("ERROR: the archive index held no meetings -- page layout changed?")

    if args.all_bodies:
        import webex_recorder as wr
        known = wr.known_committees()
        for r in rows:
            if not r["committee"]:
                r["committee"] = wr.committee_for(r["title"], known)
    else:
        rows = [r for r in rows if r["committee"]]

    if args.committee:
        rows = [r for r in rows if r["committee"] == args.committee.upper()]
    if args.title:
        want = normalise(args.title)
        rows = [r for r in rows if want in normalise(r["title"])]

    if args.list:
        lo = (datetime.date.today() - datetime.timedelta(days=args.days)).isoformat()
        shown = [r for r in rows if r["date"] >= lo]
        shown.sort(key=lambda r: (r["date"], r["committee"] or ""), reverse=True)
        print(f"{len(shown)} archived webcast(s) since {lo}:\n")
        for r in shown:
            have = "*" if target_path(r["date"], r["committee"],
                                      r["title"], "mp3").exists() else " "
            print(f" {have} {r['date']}  {r['committee'] or '-':<6} "
                  f"{r['duration']:<9} {r['video_id']:<7} {r['title'][:58]}")
        print("\n  * = audio already downloaded")
        return 0

    want = [r for r in rows if r["date"] == parse_date(args.date)]
    if not want:
        sys.exit(f"ERROR: no archived board webcast for {args.date}"
                 f"{' matching your filters' if (args.committee or args.title) else ''}."
                 "\n       Swagit posts a few hours after the meeting ends -- "
                 "try --list to see what is up.")

    print(f"{len(want)} meeting(s) for {args.date}:")
    failed = 0
    for r in want:
        print(f"\n{r['committee']}  {r['title']}  ({r['duration']})")
        try:
            grab(r, args.video, args.video_only, args.dry_run, args.force)
        except (requests.RequestException, RuntimeError) as e:
            print(f"  ERROR: {e}")
            failed += 1
    print("\nDone." if not failed else f"\nDone, with {failed} failure(s).")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
