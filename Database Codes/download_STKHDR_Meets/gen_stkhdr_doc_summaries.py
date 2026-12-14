#!/usr/bin/env python3
"""Populate `document_reports` on every ERCOT stakeholder meeting Profile.json.

The Meeting Tracks counterpart of `gen_mkt_doc_summaries.py`: for each meeting
under Documents Database/ERCOT.STKHDR.MEETS/<COMMITTEE>/<YYYY-MM-DD>/, list the
documents the meeting published and write, into that meeting's Profile.json, a
`document_reports` array of

    { "file", "title", "agenda_item", "doc_type", "ext", "kind",
      "download_url", "executive_summary", "sponsor", "company" }

plus a meeting-level `meeting_time` when the calendar log knows the clock time.

The Meeting Tracks item page renders the entry for the clicked document (title +
executive summary + download link) and the right panel's "For the talk" card
reads sponsor / company / meeting / time from the same entry - one fetch, no
extra endpoint. See `Set Meeting Tracks Document Summary.md`.

Title, agenda item, document type and download URL are filename-derived, so
they are free and always present. The executive summary, sponsor and company
are read out of the document by Claude under `--ai`, which costs subscription
quota and is therefore paced:

    python "Database Codes/download_STKHDR_Meets/gen_stkhdr_doc_summaries.py"
    ...  BOARD                      # one committee
    ...  BOARD 2026-09-14 --ai      # one meeting, read the documents
    ...  --ai --budget 60           # paced backfill: at most 60 AI calls
    ...  --ai --since 2026-01-01 --budget 20 --model opus     # the live record
    ...  --ai --until 2025-12-31 --budget 1000 --model haiku  # the archive

`--model` picks the tier for this run (haiku|sonnet|opus) by setting
POWERTALKS_AI_MODEL for the process. The nightly routine uses it to split the
work by era: the current year is read on Opus, the archive on Haiku, which is
1/36th of the Opus cost per call and is what makes 30,000+ documents finishable
in weeks rather than years. `--since`/`--until` bound the meeting dates.

Without `--ai` the three AI fields stay null and the UI shows "-". A document
that already has an executive summary is never re-read, so a budgeted run
resumes where the last one stopped. Exit code 2 means the run stopped on its
budget or an unavailable backend, with work still pending.
"""
import os
import re
import sys
import json
import glob
import time
import threading
from urllib.parse import quote

from gen_stkhdr_profiles import NON_DOC_SUFFIXES

HERE = os.path.dirname(os.path.abspath(__file__))
DB_DIR = os.path.dirname(HERE)
PROJECT_ROOT = os.path.dirname(DB_DIR)
# Absolute, so the script works from any working directory - the relative ROOT
# in gen_mkt_doc_summaries.py only works when run from the project root.
ROOT = os.path.join(PROJECT_ROOT, "Documents Database", "ERCOT.STKHDR.MEETS")
WEB_BASE = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS"
CAL_LOG = os.path.join(ROOT, "_calendar_log")

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Documents whose text can be read for a summary.
READABLE_EXTS = (".pdf", ".doc", ".docx", ".xls", ".xlsx", ".xlsm", ".ppt", ".pptx")
# Everything the group homepage lists gets an entry (so every clickable document
# has a title and a download link); only READABLE_EXTS are sent to the AI. The
# skip list is shared with the homepage and the timeline so the three agree on
# what is not a document -- notably the recorder's mp3 and .recording.log.
SKIP_SUFFIXES = NON_DOC_SUFFIXES

# Long forms first so the alternation prefers them. These are matched with a
# trailing \b and NEVER a trailing [a-z]* -- "mar" with a greedy letter suffix
# eats "Market", "dec" eats "Decision" and "may" eats "Mayor".
_MONTHS = ("january|february|march|april|june|july|august|september|october|"
           "november|december|jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|"
           "nov|dec")

# Document-type detection from the filename (first match wins, order matters).
DOC_TYPES = [
    ("Agenda",                  r"\bagenda\b"),
    ("Minutes",                 r"\bminutes\b"),
    ("Ballot",                  r"\bballot\b"),
    ("Segment Representatives", r"segment[_ -]?rep"),
    ("Impact Analysis",         r"impact[_ ]?analysis"),
    ("Revision Request",        r"revision[_ -]?request|\bnprr\d|\bnogrr\d|"
                                r"\bpgrr\d|\brmgrr\d|\bscr\d|\bcopmgrr\d"),
    ("Comments",                r"\bcomment"),
    ("Report",                  r"\breport\b|report[_ -]?to"),
    ("Update",                  r"\bupdate\b"),
    ("Presentation",            r"presentation|slides|overview|workshop|training"),
    ("Notice",                  r"\bnotice\b|announcement"),
    ("Charter",                 r"\bcharter\b|\bscope\b"),
]

EXT_KIND = {
    "pdf": "PDF document", "doc": "Word document", "docx": "Word document",
    "xls": "Excel workbook", "xlsx": "Excel workbook", "xlsm": "Excel workbook",
    "ppt": "PowerPoint deck", "pptx": "PowerPoint deck",
    "csv": "CSV data", "xml": "XML data", "html": "Web page", "msg": "Email",
    "txt": "Text file",
}


def detect_doc_type(name, ext):
    low = name.lower().replace("_", " ")   # '_' is a word char - break it for \b
    for label, pat in DOC_TYPES:
        if re.search(pat, low):
            return label
    if ext in ("ppt", "pptx"):
        return "Presentation"
    if ext in ("xls", "xlsx", "xlsm", "csv"):
        return "Workbook"
    return "Document"


def agenda_item(name):
    """The agenda number a meeting document is filed under: the leading '6.3' in
    '6.3-Industrial-Consumer-Segment-Google.pdf'. ERCOT numbers its meeting
    materials to the agenda, so this is the document's place in the meeting."""
    m = re.match(r"\s*(\d+(?:\.\d+)*)\s*[.\-_ ]", name)
    return m.group(1) if m else None


def clean_title(name):
    """Filename -> readable document title, e.g.
    '6.3-Industrial-Consumer-Segment-Google.pdf' ->
    'Industrial Consumer Segment Google'. Mirrors clean_doc_title() in
    gen_stkhdr_profiles.py; kept here so this script stands alone."""
    t = os.path.splitext(name)[0]
    t = re.sub(r"^\s*\d+(?:\.\d+)*[.\-_\s]+", "", t)          # agenda prefix
    t = re.sub(r"[_\-]+", " ", t)
    # A month name plus a day, or a two-day range: "September 14 15" and
    # "June 1 2" are whole date tokens. Stripping only one day number left the
    # other as the title's first word ("15 Board of Directors Agenda"). The
    # closing \b is what keeps "mar" from matching inside "Market".
    t = re.sub(r"\b(?:" + _MONTHS + r")\.?\s*\d{0,2}(?:\s*\d{1,2})?\b", "",
               t, flags=re.I)
    t = re.sub(r"\b\d{1,2}[ ./-]\d{1,2}[ ./-]\d{2,4}\b", "", t)
    t = re.sub(r"\b\d{6,8}\b", "", t)
    # A trailing/interior year is a date stamp ("...-Update-2026"); a LEADING
    # one is part of the title ("2027 ERCOT Methodologies for ...").
    t = re.sub(r"(?<=.)\b20\d{2}\b", "", t)
    # "public" and "draft" stay: they are part of real titles ("Notice of
    # Public Comment", "Draft Minutes"), not version noise.
    t = re.sub(r"\b(?:rev\s*\d+|v\d+|final|clean|redline)\b", "", t,
               flags=re.I)
    t = re.sub(r"\s+", " ", t).strip(" -_.")
    return t or os.path.splitext(name)[0]


def doc_sort_key(name):
    """Agenda order: numeric on the leading number so 2 < 10, unnumbered last.
    The same ordering the manifest and the group homepage use."""
    m = re.match(r"\s*(\d+(?:\.\d+)?)", name)
    if m:
        return (0, float(m.group(1)), name.lower())
    return (1, 0.0, name.lower())


def meeting_documents(folder):
    """-> [filename] for every document the group homepage lists, agenda order."""
    out = []
    for f in os.listdir(folder):
        if not os.path.isfile(os.path.join(folder, f)):
            continue
        low = f.lower()
        if low.endswith(SKIP_SUFFIXES) or low.endswith(".json"):
            continue
        out.append(f)
    return sorted(out, key=doc_sort_key)


def base_entry(committee, date, fname):
    ext = os.path.splitext(fname)[1].lower().lstrip(".")
    return {
        "file": fname,
        "title": clean_title(fname),
        "agenda_item": agenda_item(fname),
        "doc_type": detect_doc_type(fname, ext),
        "ext": ext,
        "kind": EXT_KIND.get(ext, (ext.upper() + " file") if ext else "Document"),
        "download_url": f"{WEB_BASE}/{quote(committee)}/{quote(date)}/{quote(fname)}",
        # Read out of the document by --ai.
        "executive_summary": None,
        "sponsor": None,
        "company": None,
    }


# -- meeting clock time, from the daily calendar log -------------------------
_cal_cache = None


def calendar_times():
    """-> {(COMMITTEE, YYYY-MM-DD): "9:30 AM"} from Documents Database/
    ERCOT.STKHDR.MEETS/_calendar_log/*.json.

    The log is a daily scrape that only started in November 2026, so it covers
    recent meetings and nothing historical - a miss is normal, not an error, and
    the card falls back to the meeting date alone. The committee is recovered
    from the calendar URL slug (.../11052026-ROS-Meeting), which carries the
    abbreviation ERCOT itself uses.
    """
    global _cal_cache
    if _cal_cache is not None:
        return _cal_cache
    _cal_cache = {}
    for path in glob.glob(os.path.join(CAL_LOG, "20??-??-??.json")):
        try:
            with open(path, encoding="utf-8") as fh:
                day = json.load(fh)
        except Exception:
            continue
        for m in day.get("meetings") or []:
            t = (m.get("time") or "").strip()
            d = (m.get("date") or "").strip()
            if not t or not DATE_RE.match(d):
                continue
            slug = (m.get("url") or "").rsplit("/", 1)[-1]
            mm = re.match(r"\d{8}-([A-Za-z]+)", slug)
            abbr = (mm.group(1) if mm else "").upper()
            if "Board of Directors" in (m.get("title") or ""):
                abbr = "BOARD"
            if abbr:
                _cal_cache.setdefault((abbr, d), t)
    return _cal_cache


# -- AI per-document report (--ai) -------------------------------------------
AI_MODEL = "claude-opus-5-5"      # ai_backend maps this to --model opus; the
                                  # POWERTALKS_AI_MODEL env var overrides it.
AI_MAX_TOKENS = 900
STOP_AFTER_CONSEC_FAILS = 3
MAX_TEXT = 14000                  # same prompt size the MKT summarizer uses

_REPORT_KEYS = ("executive_summary", "sponsor", "company")
_SUMM_DIR = os.path.join(DB_DIR, "summarize_MKT_Rules")
# `stop` says the run ended early; `reason` says whether that was the planned
# end (the nightly budget was spent — a success) or a real fault (the AI backend
# stopped answering). They exit with different codes so the routine's summary
# can tell a finished night from a broken one.
_run_state = {"left": None, "stop": False, "reason": None}
_ai_usage = {"calls": 0, "in": 0, "out": 0, "cost": 0.0, "fails": 0, "consec": 0}
_ai_client = None
_office = {"word": None, "word_n": 0, "ppt": None, "ppt_n": 0}
_OFFICE_RECYCLE = 40              # restart Word/PowerPoint every N opens
_OFFICE_IMAGE = {"word": "WINWORD.EXE", "ppt": "POWERPNT.EXE"}
# No single document may hold an Office instance longer than this. On
# 2026-12-10 a 2008 binary file left Word and PowerPoint alive for ten hours
# with the whole routine blocked behind them: Office had raised a modal dialog
# that a windowless automation instance can never show, so Open() never
# returned. Alert suppression in _office_app removes that dialog class; this is
# the backstop for the ones it cannot cover (a password-protected .ppt, say,
# which PowerPoint has no argument to refuse).
_OFFICE_OPEN_TIMEOUT = 180.0
# PIDs of the Office processes THIS run started, per app. Nothing outside these
# sets is ever killed - the user may have Word open on work of their own.
_office_pids = {"word": set(), "ppt": set()}
# The document currently inside a COM call, for the watchdog to time.
_office_busy = {"path": None, "key": None, "t": 0.0}
_office_watchdog = None


def _get_ai():
    global _ai_client
    if _ai_client is None:
        if _SUMM_DIR not in sys.path:
            sys.path.insert(0, _SUMM_DIR)
        import ai_backend
        _ai_client = ai_backend.get_client()
    return _ai_client


def _office_pids_now(image):
    """PIDs of every running copy of `image` - ours and the user's alike.

    Filtered per app, so a PowerPoint that happens to start while Word is being
    dispatched is never mistaken for one of ours.
    """
    try:
        import psutil
    except Exception:
        return set()
    out = set()
    for p in psutil.process_iter(["pid", "name"]):
        if (p.info.get("name") or "").upper() == image:
            out.add(p.info["pid"])
    return out


def _kill_office(key, why):
    """Kill the Office processes this run started for `key`, and only those.

    Killing the process is also how a stuck COM call is released: the pending
    call fails with an RPC error, which extract_text_any already catches.
    """
    killed = []
    try:
        import psutil
        for pid in sorted(_office_pids[key]):
            try:
                p = psutil.Process(pid)
                # A PID can be reused; never kill something that is no longer
                # the Office process we started.
                if (p.name() or "").upper() == _OFFICE_IMAGE[key]:
                    p.kill()
                    killed.append(pid)
            except Exception:
                pass
    except Exception:
        pass
    _office_pids[key].clear()
    if killed:
        print(f"    [OFFICE] killed {key} pid "
              f"{', '.join(str(k) for k in killed)} ({why})")
        sys.stdout.flush()


def _office_watch():
    """Kill a windowless Office instance that has held one document too long.

    Runs as a daemon thread. It only ever calls TerminateProcess on a PID, so
    it touches no COM object from the wrong apartment.
    """
    while True:
        time.sleep(5.0)
        path, key, t = (_office_busy["path"], _office_busy["key"],
                        _office_busy["t"])
        if not path or not key:
            continue
        held = time.monotonic() - t
        if held < _OFFICE_OPEN_TIMEOUT:
            continue
        if _office_busy["path"] != path:
            continue              # it finished while we were looking
        print(f"    [OFFICE-TIMEOUT] {os.path.basename(path)}: {key} gave no "
              f"answer in {held:.0f}s - almost certainly a modal dialog that a "
              f"windowless instance cannot show. Killing it and skipping the "
              f"document.")
        sys.stdout.flush()
        _office_busy.update(path=None, key=None)
        _office[key] = None       # force a fresh instance for the next file
        _office[key + "_n"] = 0
        _kill_office(key, "stuck extraction")


def _quit_office():
    for key in ("word", "ppt"):
        app = _office.get(key)
        if app is not None:
            try:
                app.Quit()
            except Exception:
                pass
        _office[key] = None
        _office[key + "_n"] = 0
        # Quit() does not always take the process with it, and cannot at all
        # while a dialog is up, so make sure of it. Our PIDs only.
        _kill_office(key, "shutdown")


def _office_app(key, progid):
    """A live Word/PowerPoint automation object, recycled every N opens -
    long-lived Office instances start truncating documents and leaking memory."""
    global _office_watchdog
    if _office_watchdog is None:
        _office_watchdog = threading.Thread(target=_office_watch, daemon=True)
        _office_watchdog.start()
    if _office[key] is not None and _office[key + "_n"] >= _OFFICE_RECYCLE:
        try:
            _office[key].Quit()
        except Exception:
            pass
        _office[key] = None
        _office[key + "_n"] = 0
        _kill_office(key, "recycle")
    if _office[key] is None:
        import win32com.client
        before = _office_pids_now(_OFFICE_IMAGE[key])
        # DispatchEx, not Dispatch: Dispatch attaches to an instance that is
        # already running, which would hand this run the wedged Word left
        # behind by an aborted one. DispatchEx always starts a new process, so
        # the PIDs recorded below really are ours and ours alone to kill.
        app = win32com.client.DispatchEx(progid)
        _office_pids[key] |= (_office_pids_now(_OFFICE_IMAGE[key]) - before)
        # Without these two, Office stops on a modal dialog - repair, format
        # conversion, macro trust - that a windowless automation instance can
        # never display, and the call never returns. This is the 2026-12-10
        # hang. Word: wdAlertsNone = 0. PowerPoint: ppAlertsNone = 1.
        for attr, value in (("DisplayAlerts", 0 if key == "word" else 1),
                            ("AutomationSecurity", 3)):  # ForceDisable macros
            try:
                setattr(app, attr, value)
            except Exception:
                pass          # not every Office version exposes both
        if key == "word":
            app.Visible = False
        _office[key] = app
        _office[key + "_n"] = 0
    _office[key + "_n"] += 1
    return _office[key]


def extract_text_any(path):
    """Best-effort plain text from a meeting document.

    Presentations matter here in a way they do not for market rules: .pptx and
    .ppt together are the largest document class in the stakeholder tree, so a
    reader that skipped them would leave most of the meeting record unread.
    """
    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == ".docx":
            from docx import Document
            d = Document(path)
            parts = [p.text for p in d.paragraphs if p.text.strip()]
            for tbl in d.tables:
                for row in tbl.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells
                                            if c.text.strip()))
            return "\n".join(parts)
        if ext == ".pptx":
            from pptx import Presentation
            prs = Presentation(path)
            parts = []
            for i, slide in enumerate(prs.slides, 1):
                bits = []
                for shape in slide.shapes:
                    try:
                        if shape.has_text_frame and shape.text_frame.text.strip():
                            bits.append(shape.text_frame.text.strip())
                        elif getattr(shape, "has_table", False) and shape.has_table:
                            for row in shape.table.rows:
                                cells = [c.text.strip() for c in row.cells
                                         if c.text.strip()]
                                if cells:
                                    bits.append(" | ".join(cells))
                    except Exception:
                        pass
                if bits:
                    parts.append(f"[slide {i}] " + "\n".join(bits))
            return "\n".join(parts)
        if ext == ".pdf":
            import pdfplumber
            with pdfplumber.open(path) as pdf:
                return "\n".join((pg.extract_text() or "") for pg in pdf.pages)
        if ext == ".doc":
            # Mark the document busy BEFORE the instance is fetched: the
            # recycle Quit() inside _office_app can hang on a dialog too.
            _office_busy.update(path=path, key="word", t=time.monotonic())
            try:
                word = _office_app("word", "Word.Application")
                # These named arguments are what keep a 2008 binary from asking
                # a question. ConfirmConversions stops the format-conversion
                # prompt; without PasswordDocument a protected file waits
                # forever for a password nobody can type, and passing an empty
                # one makes Word raise instead - which the caller catches.
                doc = word.Documents.Open(
                    os.path.abspath(path), ConfirmConversions=False,
                    ReadOnly=True, AddToRecentFiles=False, PasswordDocument="",
                    Visible=False, NoEncodingDialog=True)
                try:
                    return doc.Content.Text
                finally:
                    doc.Close(False)
            finally:
                _office_busy.update(path=None, key=None)
        if ext == ".ppt":
            _office_busy.update(path=path, key="ppt", t=time.monotonic())
            try:
                app = _office_app("ppt", "PowerPoint.Application")
                # PowerPoint has no reliable invisible mode the way Word does;
                # WithWindow=False is what keeps it off the screen. It has no
                # password argument either, so a protected deck can only be
                # caught by the watchdog.
                pres = app.Presentations.Open(os.path.abspath(path),
                                              ReadOnly=True, WithWindow=False)
                try:
                    parts = []
                    for i in range(1, pres.Slides.Count + 1):
                        bits = []
                        for shape in pres.Slides(i).Shapes:
                            try:
                                if shape.HasTextFrame and shape.TextFrame.HasText:
                                    bits.append(shape.TextFrame.TextRange.Text.strip())
                            except Exception:
                                pass
                        if bits:
                            parts.append(f"[slide {i}] " + "\n".join(bits))
                    return "\n".join(parts)
                finally:
                    pres.Close()
            finally:
                _office_busy.update(path=None, key=None)
        if ext in (".xlsx", ".xlsm"):
            from openpyxl import load_workbook
            wb = load_workbook(path, read_only=True, data_only=True)
            rows = []
            for ws in wb.worksheets:
                for row in ws.iter_rows(values_only=True):
                    cells = [str(c).strip() for c in row
                             if c is not None and str(c).strip()]
                    if cells:
                        rows.append(" | ".join(cells))
            return "\n".join(rows)
        if ext == ".xls":
            import xlrd
            bk = xlrd.open_workbook(path)
            rows = []
            for sh in bk.sheets():
                for r in range(sh.nrows):
                    cells = [str(sh.cell_value(r, c)).strip()
                             for c in range(sh.ncols)
                             if str(sh.cell_value(r, c)).strip()]
                    if cells:
                        rows.append(" | ".join(cells))
            return "\n".join(rows)
    except Exception as e:
        print(f"    [READ-ERR] {os.path.basename(path)}: {e}")
    return ""


def ai_document_report(text, committee, full_name, date, entry):
    """Ask Claude for {executive_summary, sponsor, company} about ONE meeting
    document. Returns a dict over _REPORT_KEYS, or {} when nothing usable."""
    text = (text or "").strip()
    if len(text) < 40:
        return {}
    where = full_name or committee
    prompt = (
        f"You are reading ONE document published for an ERCOT stakeholder "
        f"meeting: {where} ({committee}), meeting of {date}.\n"
        f"Document file: {entry['file']}\n"
        f"Document type: {entry['doc_type']}"
        + (f"\nAgenda item: {entry['agenda_item']}"
           if entry.get("agenda_item") else "")
        + "\n\n"
        "Return a JSON object with exactly these keys, drawn from THIS "
        "document's text:\n"
        '- "executive_summary": a 2-4 sentence executive summary of this '
        "document for a reader who will not open it - what it covers, what it "
        "asks the committee to do or decide, and the numbers or outcomes that "
        "matter. Plain English, no bullet markers, at most 120 words - an "
        "agenda or a set of minutes covers many items, so summarize the "
        "meeting's shape rather than listing every one.\n"
        '- "sponsor": the person who authored or presented this document, as '
        "named in it (presenter, author, or the staff lead on the title "
        "slide/page). A person's name, not a committee.\n"
        '- "company": the organization that person speaks for (ERCOT, a market '
        "participant, a consultancy, the IMM, a law firm...).\n\n"
        "Use null for a field the document genuinely does not state - do not "
        "guess a presenter from the committee name. Do not invent facts. Plain "
        "text, no markdown. Return ONLY the JSON object.\n\n"
        f"DOCUMENT TEXT:\n{text[:MAX_TEXT]}"
    )
    try:
        msg = _get_ai().messages.create(
            model=AI_MODEL, max_tokens=AI_MAX_TOKENS,
            messages=[{"role": "user", "content": prompt}])
        _ai_usage["calls"] += 1
        _ai_usage["consec"] = 0
        _ai_usage["in"] += msg.usage.input_tokens
        _ai_usage["out"] += msg.usage.output_tokens
        _ai_usage["cost"] += getattr(msg.usage, "cost_usd", 0.0) or 0.0
        raw = msg.content[0].text.strip()
        m = re.search(r"\{.*\}", raw, re.S)
        data = json.loads(m.group(0) if m else raw)
        return {k: (data.get(k) or None) for k in _REPORT_KEYS}
    except Exception as e:
        _ai_usage["fails"] += 1
        _ai_usage["consec"] += 1
        print(f"    [AI-ERR] {entry['file']}: {e}")
        return {}


def build_document_reports(committee, full_name, date, folder, ai=False, prev=None):
    """-> [entry] for the meeting, carrying forward AI text already earned."""
    prev_by_file = {e.get("file"): e for e in (prev or []) if isinstance(e, dict)}
    out = []
    for fname in meeting_documents(folder):
        entry = base_entry(committee, date, fname)
        old = prev_by_file.get(fname) or {}
        for k in _REPORT_KEYS:
            if old.get(k):
                entry[k] = old[k]
        readable = fname.lower().endswith(READABLE_EXTS)
        if ai and readable and not (entry["executive_summary"] or "").strip():
            if _run_state["stop"]:
                pass                      # budget spent / backend unavailable
            elif _run_state["left"] is not None and _run_state["left"] <= 0:
                _run_state["stop"] = True
                _run_state["reason"] = "budget"
            else:
                rep = ai_document_report(
                    extract_text_any(os.path.join(folder, fname)),
                    committee, full_name, date, entry)
                if _run_state["left"] is not None:
                    _run_state["left"] -= 1
                for k in _REPORT_KEYS:
                    if rep.get(k):
                        entry[k] = rep[k]
                if rep:
                    print(f"    [AI] {fname}")
                if _ai_usage["consec"] >= STOP_AFTER_CONSEC_FAILS:
                    _run_state["stop"] = True
                    _run_state["reason"] = "backend"
        out.append(entry)
    return out


def meeting_complete(prev, folder):
    """True when every readable document in the folder already has a summary."""
    if not prev or len(prev) != len(meeting_documents(folder)):
        return False
    return all((e.get("executive_summary") or "").strip() for e in prev
               if str(e.get("file", "")).lower().endswith(READABLE_EXTS))


def main():
    argv = sys.argv[1:]
    # Flags that take a value: their value must not also be read as a
    # positional committee/date filter, so drop it by position.
    opt_values = set()

    def val(flag, cast=str, default=None):
        if flag not in argv:
            return default
        i = argv.index(flag) + 1
        if i >= len(argv):
            raise SystemExit(f"{flag} needs a value")
        opt_values.add(i)
        return cast(argv[i])

    _run_state["left"] = val("--budget", int)
    model = val("--model")
    since = val("--since")
    until = val("--until")
    for label, v in (("--since", since), ("--until", until)):
        if v and not DATE_RE.match(v):
            raise SystemExit(f"{label} must be YYYY-MM-DD, got {v!r}")
    if model:
        # ai_backend reads this on every call and lets it win over whatever a
        # script hardcodes, so one run can be Haiku while the next is Opus
        # without editing any file.
        os.environ["POWERTALKS_AI_MODEL"] = model
    ai = "--ai" in argv
    force = "--force" in argv
    args = [a for i, a in enumerate(argv)
            if not a.startswith("--") and i not in opt_values]
    want_dates = {a for a in args if DATE_RE.match(a)}
    want_groups = {a.upper() for a in args if not DATE_RE.match(a)}

    times = calendar_times()
    updated = unchanged = skipped = errors = 0
    try:
        for abbr in sorted(os.listdir(ROOT)):
            if abbr.startswith(("_", ".")):
                continue
            if want_groups and abbr.upper() not in want_groups:
                continue
            cdir = os.path.join(ROOT, abbr)
            if not os.path.isdir(cdir):
                continue
            # Newest meeting first: the most recent record is the one anyone is
            # most likely to open, so a budgeted run fills that end first.
            for date in sorted((d for d in os.listdir(cdir) if DATE_RE.match(d)),
                               reverse=True):
                if want_dates and date not in want_dates:
                    continue
                if (since and date < since) or (until and date > until):
                    continue
                folder = os.path.join(cdir, date)
                prof_path = os.path.join(folder, "Quick runs",
                                         f"{abbr}-{date} Profile.json")
                if not os.path.isfile(prof_path):
                    skipped += 1
                    continue
                try:
                    with open(prof_path, encoding="utf-8") as fh:
                        prof = json.load(fh)
                    prev = prof.get("document_reports") or []
                    # Resume is per DOCUMENT: a meeting is skipped only when
                    # every readable document already carries its summary.
                    if ai and not force and meeting_complete(prev, folder):
                        skipped += 1
                        continue
                    if ai:
                        print(f"  {abbr} {date} ...")
                    reports = build_document_reports(
                        abbr, prof.get("committee_full_name"), date, folder,
                        ai=ai, prev=prev)
                    mtime = times.get((abbr.upper(), date))
                    if reports == prev and prof.get("meeting_time", "?") == mtime:
                        unchanged += 1
                        continue
                    # Only these two fields are touched; the rest of the profile
                    # (written by gen_stkhdr_profiles.py) is left exactly as is.
                    prof["document_reports"] = reports
                    prof["meeting_time"] = mtime
                    with open(prof_path, "w", encoding="utf-8") as fh:
                        json.dump(prof, fh, indent=2, ensure_ascii=False)
                    updated += 1
                    if not ai and updated % 200 == 0:
                        print(f"  ... {updated} meetings updated")
                except Exception as e:
                    errors += 1
                    print(f"  ERROR {abbr}/{date}: {e}")
                if _run_state["stop"]:
                    why = ("nightly AI budget spent"
                           if _run_state["reason"] == "budget"
                           else f"AI backend unavailable after "
                                f"{_ai_usage['fails']} failure(s)")
                    print(f"  [stop] {why} after {_ai_usage['calls']} call(s); "
                          "the remaining documents keep their blanks and are "
                          "picked up by the next run.")
                    break
            if _run_state["stop"]:
                break
    finally:
        _quit_office()

    print(f"\nDone. meetings updated={updated}, unchanged={unchanged}, "
          f"skipped={skipped} (no profile, or already complete), errors={errors}")
    if _ai_usage["calls"]:
        print(f"AI: {_ai_usage['calls']} call(s), in={_ai_usage['in']} "
              f"out={_ai_usage['out']} tokens, "
              f"${_ai_usage['cost']:.4f} list-equivalent "
              f"({os.environ.get('POWERTALKS_AI_MODEL') or AI_MODEL}), "
              f"{_ai_usage['fails']} failure(s)")
    if _run_state["reason"] == "budget":
        return 3        # budget spent as designed; work remains, nothing broke
    return 2 if _run_state["stop"] else 0


if __name__ == "__main__":
    sys.exit(main())
