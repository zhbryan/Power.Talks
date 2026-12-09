"""run_meeting_reports.py -- the nightly meeting-report routine.

Runs at 7:30 PM. Looks at every stakeholder meeting dated today or yesterday,
and for each one that the recorder captured, carries it as far down the
pipeline as it still needs to go:

    recording (.mp3)  ->  transcript  ->  summary report  ->  index

Each step is skipped when its output is already on disk, so the routine is
safe to re-run and a meeting that failed last night is picked up tonight
without redoing the hour of transcription that did succeed.

Yesterday is included on purpose. A meeting that runs past 7:30 PM, or a
recording that finishes while the routine is already walking the list, would
otherwise never be seen again -- the window has to be wider than the gap it
is covering.

Finally it writes

    Documents Database/ERCOT.STKHDR.MEETS/_reports.json

the index the website reads to know which meetings have a report, so the
Meeting Timeline can link to the ones that exist and say so plainly for the
ones that do not.

Usage:
    python run_meeting_reports.py                  # today and yesterday
    python run_meeting_reports.py --days 7         # a wider catch-up window
    python run_meeting_reports.py --date 2026-12-02 --committee WMS
    python run_meeting_reports.py --index-only     # just rebuild the index

Exit codes: 0 everything that could be done was, 1 at least one meeting
failed. A meeting with no recording is not a failure -- most are not recorded.
"""

import argparse
import json
import logging
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

PROJECT_ROOT = HERE.parents[1]
MEETS_ROOT = PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"
LOG_DIR = MEETS_ROOT / "_report_log"
INDEX = MEETS_ROOT / "_reports.json"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SKIP_DIRS = {"_calendar_log", "_report_log", "_webcast_log", "_unfiled", "PUCT"}

import transcribe_meeting as T          # noqa: E402
import gen_meeting_report as R          # noqa: E402


def candidates(days: int, only_date: str | None, only_cmte: str | None):
    """Meeting folders in the window that hold a recording."""
    if only_date:
        wanted = {only_date}
    else:
        today = date.today()
        wanted = {(today - timedelta(days=i)).isoformat() for i in range(days)}

    found = []
    for cdir in sorted(MEETS_ROOT.iterdir()):
        if not cdir.is_dir() or cdir.name in SKIP_DIRS:
            continue
        if only_cmte and cdir.name != only_cmte:
            continue
        for d in sorted(wanted):
            folder = cdir / d
            if not folder.is_dir():
                continue
            audio = T.find_audio(folder)
            if audio is None:
                logging.debug("%s %s: no recording", cdir.name, d)
                continue
            found.append((cdir.name, d, folder, audio))
    return sorted(found, key=lambda r: (r[1], r[0]))


def build_index() -> int:
    """Every meeting report on disk, newest first, for the website."""
    rows = []
    for cdir in sorted(MEETS_ROOT.iterdir()):
        if not cdir.is_dir() or cdir.name in SKIP_DIRS:
            continue
        for mdir in sorted(cdir.iterdir()):
            if not (mdir.is_dir() and DATE_RE.match(mdir.name)):
                continue
            rep = mdir / "Quick runs" / f"{cdir.name}-{mdir.name} Meeting Report.json"
            if not rep.is_file():
                continue
            entry = {"committee": cdir.name, "date": mdir.name}
            try:
                d = json.loads(rep.read_text(encoding="utf-8"))
                entry["committee_full_name"] = d.get("committee_full_name")
                entry["generated"] = d.get("generated")
                entry["duration"] = (d.get("source") or {}).get("audio_duration")
                entry["takeaway_count"] = len(d.get("main_takeaways") or [])
                entry["vote_count"] = len(d.get("voting_outcomes") or [])
            except (ValueError, OSError):
                pass
            rows.append(entry)

    rows.sort(key=lambda r: (r["date"], r["committee"]), reverse=True)
    INDEX.write_text(json.dumps({
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "report_count": len(rows),
        "reports": rows,
    }, indent=2, ensure_ascii=False), encoding="utf-8")
    logging.info("Index: %s (%d report(s))", INDEX.name, len(rows))
    return len(rows)


def process(committee: str, date_s: str, folder: Path, audio: Path,
            args) -> bool:
    logging.info("── %s %s ── %s", committee, date_s, audio.name)

    txt, js = T.transcript_paths(folder, committee, date_s)
    if txt.exists() and js.exists() and not args.force:
        logging.info("   transcript: already on disk")
    elif args.skip_transcribe:
        logging.info("   transcript: missing, and --skip-transcribe is set")
        return True
    else:
        try:
            T.transcribe(audio, txt, js, args.model, args.device,
                         args.compute, "en")
        except Exception as e:
            logging.exception("   transcript FAILED: %s", e)
            return False

    rep = folder / "Quick runs" / f"{committee}-{date_s} Meeting Report.json"
    if rep.is_file() and not args.force:
        logging.info("   report: already on disk")
        return True
    try:
        R.AI_MODEL = args.ai_model
        return R.build(committee, date_s, force=args.force) is not None
    except Exception as e:
        logging.exception("   report FAILED: %s", e)
        return False


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=2,
                    help="how many days back to look, counting today (default 2)")
    ap.add_argument("--date", help="just this date, YYYY-MM-DD")
    ap.add_argument("--committee", help="just this committee")
    ap.add_argument("--force", action="store_true",
                    help="redo the transcript and the report even if present")
    ap.add_argument("--skip-transcribe", action="store_true",
                    help="report only, on meetings already transcribed")
    ap.add_argument("--index-only", action="store_true",
                    help="rebuild _reports.json and stop")
    ap.add_argument("--model", default=T.DEFAULT_MODEL, help="whisper model")
    ap.add_argument("--device", default=T.DEFAULT_DEVICE, choices=("cuda", "cpu"))
    ap.add_argument("--compute", default=T.DEFAULT_COMPUTE)
    ap.add_argument("--ai-model", default=R.AI_MODEL,
                    help="haiku | sonnet | opus for the report (default opus)")
    args = ap.parse_args()

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        handlers=[
            logging.FileHandler(LOG_DIR / f"{date.today().isoformat()}.log",
                                encoding="utf-8"),
            logging.StreamHandler(),
        ])
    for noisy in ("httpx", "httpx2", "httpcore", "httpcore2", "urllib3",
                  "huggingface_hub", "hf_xet", "filelock"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    if args.index_only:
        build_index()
        return 0

    started = time.time()
    rows = candidates(args.days, args.date, args.committee)
    if not rows:
        logging.info("No recorded meetings in the window — nothing to do.")
        build_index()
        return 0

    logging.info("%d recorded meeting(s) in the window", len(rows))
    ok = fail = 0
    for committee, date_s, folder, audio in rows:
        if process(committee, date_s, folder, audio, args):
            ok += 1
        else:
            fail += 1

    build_index()
    logging.info("Done in %.1f min — %d ok, %d failed",
                 (time.time() - started) / 60, ok, fail)
    return 1 if fail else 0


if __name__ == "__main__":
    sys.exit(main())
