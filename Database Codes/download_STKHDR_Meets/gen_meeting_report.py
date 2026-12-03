"""gen_meeting_report.py -- build a meeting's summary report from its transcript.

Step 2 of the meeting-report pipeline. Reads the transcript that
transcribe_meeting.py wrote and produces

    Quick runs/<CMTE>-<DATE> Meeting Report.json

which the website renders as the meeting's report page. The report carries the
six parts the page shows:

    main_takeaways    what a reader who missed it needs to know
    agenda            what was actually taken up, in order
    debates           each contested item, and who argued what
    voting_outcomes   motions, results and tallies
    documents         every file ERCOT posted, with a download link
    transcript        a link to the transcript this was built from

Two passes, because a three-hour meeting is 25,000 words and asking for all six
parts in one call gets a summary of the first hour and a shrug at the rest:

  1. Map. The transcript is cut into chunks on segment boundaries and each is
     read for its own topics, speakers, motions and decisions.
  2. Reduce. The chunk notes, the agenda and the document list go back in
     together, and the report comes out as one object.

Speaker attribution has no diarisation behind it. ERCOT participants introduce
themselves ("Bill Barnes, NRG"), the chair names people before they speak, and
the roll call gives the roster -- so the model is told to attribute only from
what the transcript actually says and to leave a speaker null rather than guess
from a company's known position. That is the difference between a report and a
plausible fiction.

AI runs on the subscription (ai_backend's cli backend), never the metered API.

Usage:
    python gen_meeting_report.py --committee WMS --date 2026-12-02
    python gen_meeting_report.py --committee WMS --date 2026-12-02 --force
"""

import argparse
import json
import logging
import os
import re
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).resolve().parent
PROJECT_ROOT = HERE.parents[1]
MEETS_ROOT = PROJECT_ROOT / "Documents Database" / "ERCOT.STKHDR.MEETS"
_SUMM_DIR = str(PROJECT_ROOT / "Database Codes" / "summarize_MKT_Rules")

WEB_BASE = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS"

AI_MODEL = "opus"
MAP_MAX_TOKENS = 8000
REDUCE_MAX_TOKENS = 16000

# Words per map chunk. Big enough that a debate is rarely split across two
# chunks, small enough that the model still reads the end of one as closely as
# the start. ~6,000 words is roughly 45 minutes of meeting.
CHUNK_WORDS = 6000

# A long transcript plus an Opus answer does not come back inside the 180 s
# ai_backend allows by default. Set before the client is built; an explicit
# environment value still wins.
os.environ.setdefault("POWERTALKS_CLI_TIMEOUT", "900")

_ai_client = None


def _get_ai():
    global _ai_client
    if _ai_client is None:
        if _SUMM_DIR not in sys.path:
            sys.path.insert(0, _SUMM_DIR)
        import ai_backend
        _ai_client = ai_backend.get_client()
    return _ai_client


def _ask(prompt: str, max_tokens: int) -> dict:
    """One AI call that must return a JSON object."""
    msg = _get_ai().messages.create(
        model=AI_MODEL, max_tokens=max_tokens,
        messages=[{"role": "user", "content": prompt}])
    raw = msg.content[0].text.strip()
    m = re.search(r"\{.*\}", raw, re.S)
    if not m:
        raise ValueError(f"no JSON object in the reply: {raw[:200]}")
    return json.loads(m.group(0))


# ─── inputs ──────────────────────────────────────────────────────────────────
def meeting_dir(committee: str, date: str) -> Path:
    return MEETS_ROOT / committee / date


def load_transcript(folder: Path, committee: str, date: str):
    p = folder / "Quick runs" / f"{committee}-{date} Transcript.json"
    if not p.is_file():
        return None, None
    d = json.loads(p.read_text(encoding="utf-8"))
    return d.get("meta", {}), d.get("segments", [])


def load_profile(folder: Path, committee: str, date: str) -> dict:
    p = folder / "Quick runs" / f"{committee}-{date} Profile.json"
    if not p.is_file():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except ValueError:
        return {}


def document_list(committee: str, date: str, profile: dict) -> list:
    """Every file ERCOT posted for this meeting, with a download link.

    The manifest is the authority on which files count as documents -- it is
    what already filters out the recording and its log -- and the profile's
    document_reports supply the human titles where the summariser has reached
    them.
    """
    man = MEETS_ROOT / committee / "_manifest.json"
    files = []
    if man.is_file():
        try:
            data = json.loads(man.read_text(encoding="utf-8"))
            for m in data.get("meetings", []):
                if m.get("date") == date:
                    files = list(m.get("docs", []))
                    break
        except ValueError:
            pass

    titles = {}
    for r in profile.get("document_reports") or []:
        if r.get("file"):
            titles[r["file"]] = r

    out = []
    for f in files:
        rep = titles.get(f, {})
        ext = f.rsplit(".", 1)[-1].lower() if "." in f else ""
        out.append({
            "file": f,
            "title": rep.get("title") or None,
            "doc_type": rep.get("doc_type") or None,
            "agenda_item": rep.get("agenda_item") or None,
            "ext": ext,
            "download_url": (f"{WEB_BASE}/{quote(committee)}/{quote(date)}/"
                             f"{quote(f)}"),
        })
    return out


def chunk_segments(segments: list, chunk_words: int = CHUNK_WORDS) -> list:
    """Cut the transcript on segment boundaries, never mid-sentence."""
    chunks, cur, words = [], [], 0
    for seg in segments:
        cur.append(seg)
        words += len(seg["text"].split())
        if words >= chunk_words:
            chunks.append(cur)
            cur, words = [], 0
    if cur:
        chunks.append(cur)
    return chunks


def hms(seconds: float) -> str:
    s = int(seconds or 0)
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def render(segments: list) -> str:
    return "\n".join(f"[{hms(s['start'])}] {s['text']}" for s in segments)


# ─── the two passes ──────────────────────────────────────────────────────────
MAP_RULES = (
    "This is a machine transcription, so names and acronyms are often "
    "misspelled and speaker changes are not marked. Attribute a statement to "
    "a person ONLY when the transcript identifies them -- they introduce "
    "themselves, the chair names them, or they are named in the surrounding "
    "lines. If you cannot tell who spoke, use null for the speaker rather "
    "than inferring it from the position taken or the company's known views. "
    "Correct an obvious mis-transcription of a known ERCOT term (\"no grr\" "
    "-> \"NOGRR\") but never invent a revision-request number that is not "
    "there.\n"
)


def map_chunk(committee: str, full_name: str, date: str, idx: int, total: int,
              segments: list) -> dict:
    span = f"{hms(segments[0]['start'])}–{hms(segments[-1]['end'])}"
    prompt = (
        f"You are reading part {idx} of {total} of the transcript of the "
        f"{full_name} ({committee}) meeting held on {date}. This part covers "
        f"{span} of the recording.\n\n"
        f"{MAP_RULES}\n"
        "Return ONLY a JSON object with these keys:\n"
        '- "topics": array of {"title", "summary", "start"} -- each distinct '
        "agenda item or subject taken up in this part. `start` is the "
        "[HH:MM:SS] stamp where it begins.\n"
        '- "speakers": array of {"name", "affiliation", "said"} -- people who '
        "spoke substantively here and the gist of their contribution.\n"
        '- "debates": array of {"topic", "positions": [{"speaker", '
        '"affiliation", "position"}], "outcome"} -- only where views actually '
        "differed. `outcome` may be null if unresolved in this part.\n"
        '- "votes": array of {"item", "motion", "result", "tally", "notes"} '
        "-- motions put to a vote. `result` is one of Approved, Rejected, "
        "Tabled, Withdrawn, or null if not stated. `tally` is the vote count "
        "or segment breakdown if read out, else null.\n"
        '- "action_items": array of {"what", "who", "when"}.\n\n'
        "Use empty arrays for anything absent. Plain text in every field, no "
        "markdown.\n\n"
        f"TRANSCRIPT PART {idx}/{total}:\n{render(segments)}"
    )
    return _ask(prompt, MAP_MAX_TOKENS)


def reduce_notes(committee: str, full_name: str, date: str, meta: dict,
                 notes: list, profile: dict, documents: list) -> dict:
    agenda_hint = profile.get("agenda_items") or []
    doc_titles = [d["title"] or d["file"] for d in documents][:60]

    prompt = (
        f"You are writing the summary report for the {full_name} ({committee}) "
        f"meeting held on {date}. The recording runs {hms(meta.get('audio_duration_seconds'))}.\n\n"
        "Below are structured notes taken from consecutive parts of the "
        "transcript, in order, followed by the agenda items ERCOT published "
        "and the documents posted for the meeting.\n\n"
        f"{MAP_RULES}\n"
        "Merge the notes into ONE report. Where parts disagree, prefer the "
        "later one -- a motion restated and voted on later supersedes an "
        "earlier draft of it. Combine a debate that spans several parts into "
        "a single entry.\n\n"
        "Return ONLY a JSON object with these keys:\n"
        '- "main_takeaways": array of 4-8 strings. What someone who missed '
        "the meeting must know, most consequential first. Each one a complete "
        "sentence that names the thing decided or disputed -- not \"several "
        "topics were discussed\".\n"
        '- "agenda": array of {"item", "title", "presenter", "summary"} in '
        "the order taken up. `item` is the agenda number if known, else null. "
        "Cover what was actually discussed, not only what was listed.\n"
        '- "debates": array of {"topic", "summary", "positions": [{"speaker", '
        '"affiliation", "position"}], "outcome"} -- the contested items. '
        "Order by how much of the meeting they took.\n"
        '- "voting_outcomes": array of {"item", "motion", "result", "tally", '
        '"notes"}.\n'
        '- "action_items": array of {"what", "who", "when"}.\n'
        '- "next_meeting": string or null.\n'
        '- "confidence_notes": array of strings -- anything the transcript '
        "left genuinely unclear that a reader should not take from this "
        "report as settled. Empty array if none.\n\n"
        "Use empty arrays for anything absent. Plain text, no markdown.\n\n"
        f"NOTES FROM {len(notes)} TRANSCRIPT PARTS:\n"
        f"{json.dumps(notes, ensure_ascii=False, indent=1)}\n\n"
        f"PUBLISHED AGENDA ITEMS: {json.dumps(agenda_hint, ensure_ascii=False)}\n\n"
        f"DOCUMENTS POSTED: {json.dumps(doc_titles, ensure_ascii=False)}"
    )
    return _ask(prompt, REDUCE_MAX_TOKENS)


# ─── driver ──────────────────────────────────────────────────────────────────
REPORT_KEYS = ("main_takeaways", "agenda", "debates", "voting_outcomes",
               "action_items", "next_meeting", "confidence_notes")


def build(committee: str, date: str, force: bool = False) -> Path | None:
    folder = meeting_dir(committee, date)
    if not folder.is_dir():
        logging.error("No meeting folder: %s", folder)
        return None

    out = folder / "Quick runs" / f"{committee}-{date} Meeting Report.json"
    if out.is_file() and not force:
        logging.info("Report already written: %s", out.name)
        return out

    meta, segments = load_transcript(folder, committee, date)
    if not segments:
        logging.error("No transcript for %s %s -- run transcribe_meeting.py "
                      "first", committee, date)
        return None

    profile = load_profile(folder, committee, date)
    full_name = profile.get("committee_full_name") or committee
    documents = document_list(committee, date, profile)

    chunks = chunk_segments(segments)
    logging.info("%s %s: %s of audio, %d segments, %d chunk(s)", committee,
                 date, hms(meta.get("audio_duration_seconds")), len(segments),
                 len(chunks))

    notes = []
    for i, ch in enumerate(chunks, 1):
        logging.info("  map %d/%d (%s-%s)", i, len(chunks),
                     hms(ch[0]["start"]), hms(ch[-1]["end"]))
        notes.append(map_chunk(committee, full_name, date, i, len(chunks), ch))

    logging.info("  reduce")
    report = reduce_notes(committee, full_name, date, meta, notes, profile,
                          documents)

    quick_rel = quote(f"{committee}-{date} Transcript.txt")
    doc = {
        "committee": committee,
        "committee_full_name": full_name,
        "meeting_date": date,
        "meeting_time": profile.get("meeting_time"),
        "chair": profile.get("chair"),
        "vice_chair": profile.get("vice_chair"),
        "calendar_url": profile.get("calendar_url"),
        "generated": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "model": AI_MODEL,
        "source": {
            "audio_file": meta.get("audio"),
            "audio_duration": hms(meta.get("audio_duration_seconds")),
            "audio_duration_seconds": meta.get("audio_duration_seconds"),
            "word_count": meta.get("word_count"),
            "engine": meta.get("engine"),
            "chunks": len(chunks),
        },
        "transcript": {
            "file": f"{committee}-{date} Transcript.txt",
            "url": (f"{WEB_BASE}/{quote(committee)}/{quote(date)}/"
                    f"Quick%20runs/{quick_rel}"),
        },
        "documents": documents,
    }
    for k in REPORT_KEYS:
        v = report.get(k)
        doc[k] = v if v is not None else ([] if k != "next_meeting" else None)

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, indent=2, ensure_ascii=False),
                   encoding="utf-8")
    logging.info("Report: %s (%d takeaway(s), %d debate(s), %d vote(s))",
                 out.name, len(doc["main_takeaways"]), len(doc["debates"]),
                 len(doc["voting_outcomes"]))
    return out


def main() -> int:
    global AI_MODEL
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--committee", required=True)
    ap.add_argument("--date", required=True)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--model", default=AI_MODEL,
                    help="haiku | sonnet | opus (default: opus)")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")

    AI_MODEL = args.model

    try:
        return 0 if build(args.committee, args.date, args.force) else 1
    except Exception as e:
        logging.exception("Report failed: %s", e)
        return 1


if __name__ == "__main__":
    sys.exit(main())
