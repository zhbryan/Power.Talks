#!/usr/bin/env python3
"""Populate `source_documents` (the "Documents Submitted" list + per-document
summary) on every ERCOT market-rules issue Profile.json.

Implements `Set Paper Trails Document Summary.md`: for each issue under
Documents Database/ERCOT.MKT.RULES/<CAT>/<ISSUE_ID>/, list the submitted files
(excluding .zip/.tmp and the Quick runs JSONs) and write, into the issue's
Profile.json, a `source_documents` array of:

    { "file", "doc_type", "date", "author", "summary", "key_points",
      "download_url" }

The Paper Trails item-rule card lists these (title link + download button) and
the content window renders the clicked entry's summary (see the homepage skill).

Summaries are filename-derived by default (fast, full coverage). Pass --read to
also open each document and extract a couple of substantive sentences
(.docx/.pdf/.xlsx; slower) — off by default.

    python "Database Codes/gen_mkt_doc_summaries.py"            # all categories
    python "Database Codes/gen_mkt_doc_summaries.py" NPRR PGRR  # subset
"""
import os
import re
import sys
import json
from urllib.parse import quote

ROOT = os.path.join("Documents Database", "ERCOT.MKT.RULES")
WEB_BASE = "/Power.Talks/Documents%20Database/ERCOT.MKT.RULES"

DOC_EXTS = (".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx")
_MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()

# Document-type detection from the filename (first match wins, order matters).
DOC_TYPES = [
    ("Impact Analysis",          r"impact[_ ]?analysis"),
    ("Cost/Benefit Analysis",    r"\bcba\b|cost[_ ]?benefit"),
    ("Board Action Report",      r"board[_ ]?action"),
    ("TAC Recommendation Report",r"tac[_ ]?rec"),
    ("PRS Recommendation Report",r"prs[_ ]?rec"),
    ("ROS Report",               r"ros[_ ]?(report|rec)"),
    ("WMS Report",               r"wms[_ ]?(report|rec)"),
    ("Recommendation Report",    r"recommendation|rec[_ ]?report"),
    ("Ballot",                   r"\bballot\b"),
    ("Comments",                 r"\bcomment"),
    ("Markup / Redline",         r"markup|redline|black[_ ]?line|black[_ ]?lined"),
    ("Presentation",             r"presentation|slides|overview|update"),
    ("Impact Analysis",          r"\bia\b"),
    ("As-Built",                 r"as[_ ]?built"),
]


def detect_doc_type(name, seq):
    low = name.lower().replace("_", " ")   # '_' is a regex word char — break it so \b works
    for label, pat in DOC_TYPES:
        if re.search(pat, low):
            return label
    if seq == 1:                       # the first item is usually the request itself
        return "Revision Request"
    return "Document"


def detect_date(name):
    digits = re.findall(r"\d+", name)
    for d in digits:
        if len(d) == 8:                # YYYYMMDD or MMDDYYYY
            if d[:4].startswith(("19", "20")):
                y, m, dd = d[:4], d[4:6], d[6:8]
            else:
                m, dd, y = d[:2], d[2:4], d[4:8]
            if 1 <= int(m) <= 12 and 1 <= int(dd) <= 31:
                return f"{y}-{m}-{dd}"
        if len(d) == 6:                # MMDDYY
            m, dd, yy = d[:2], d[2:4], d[4:6]
            if 1 <= int(m) <= 12 and 1 <= int(dd) <= 31:
                yr = ("20" if int(yy) < 50 else "19") + yy
                return f"{yr}-{m}-{dd}"
    return None


def detect_author(name):
    low = name.lower().replace("_", " ")
    for token, label in [("ercot", "ERCOT"), ("imm", "IMM"), ("opuc", "OPUC"),
                         ("puct", "PUCT"), ("tcpa", "TCPA"), ("tiec", "TIEC")]:
        if re.search(rf"\b{token}\b", low):
            return label
    return None


def clean_title(name, issue_id):
    t = os.path.splitext(name)[0]
    # drop the leading "<num><cat>_NN_" / "<cat><num>_NN_" packet prefix
    t = re.sub(r"^\d+[a-z]{2,7}[_ -]?\d{1,3}[_ -]+", "", t, flags=re.I)
    t = re.sub(rf"^{re.escape(issue_id)}[_ -]+", "", t, flags=re.I)
    t = re.sub(r"[_]+", " ", t)
    t = re.sub(r"\b\d{6,8}\b", "", t)               # date blobs
    t = re.sub(r"\b(rev\s*\d+|v\d+|final|clean|redline)\b", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip(" -—_.")
    return t.title() if t and t.islower() else t


def summarize_file(fname, issue_id, seq):
    doc_type = detect_doc_type(fname, seq)
    date = detect_date(fname)
    author = detect_author(fname)
    title = clean_title(fname, issue_id)
    bits = [f"{doc_type} for {issue_id}"]
    if author:
        bits[0] = f"{author} {doc_type.lower()} for {issue_id}"
    if title and title.lower() not in doc_type.lower():
        bits.append(f"— {title}")
    if date:
        bits.append(f"(dated {date})")
    summary = " ".join(bits).strip() + "."
    # Title Name = the filename interpreted as "[Title Name].[file format]" — the
    # stem before the extension, with separators turned into spaces for display.
    stem = os.path.splitext(fname)[0]
    title_name = re.sub(r"\s+", " ", re.sub(r"[_-]+", " ", stem)).strip()
    return {
        "file": fname,
        "title": title_name,
        "doc_type": doc_type,
        "date": date,
        "date_posted": date,        # the document's own date (right-panel card)
        "author": author,
        "submitter": author,        # who filed it; AI mode may refine
        "summary": summary,
        "key_points": [],
        # Per-document report fields (filled by --ai mode reading the document).
        "revision_reason": None,
        "description": None,
        "justification": None,
        "detailed_background": None,
        "download_url": None,        # set by build_source_documents (needs cat/issue)
    }


def seq_key(fname):
    """Sort key: the sequence number that follows '[rule#][CAT]-' / '_NN_',
    e.g. '1264NPRR-19 …' -> 19, '100nprr_01_…' -> 1. Unmatched files sort last."""
    m = re.match(r"^\d+[a-z]+[-_ ]+(\d+)", fname, re.I)
    return (int(m.group(1)) if m else 9999, fname.lower())


# ── AI per-document report (--ai): read the document, ask Claude ─────────────
AI_MODEL = "claude-opus-5-5"      # $4/$20 per MTok; ~15x haiku-5-5 per call in lean
                                   # mode, which is why the nightly budget
                                   # below is paced down to match.
AI_MAX_TOKENS = 1200
# Stop the run after this many AI failures in a row -- the subscription window is
# used up, and the rest of the budget would be spent on failures.
STOP_AFTER_CONSEC_FAILS = 3
# Per-run pacing state: how many AI calls are left, and whether to stop asking.
_run_state = {"left": None, "stop": False}
_REPORT_KEYS = ("revision_reason", "description", "justification",
                "detailed_background", "submitter")
_SUMM_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "summarize_MKT_Rules")
_ai_client = None
_word_app = None
_word_count = 0
_WORD_RECYCLE = 40   # restart Word every N .doc opens — long-lived instances truncate
_ai_usage = {"calls": 0, "in": 0, "out": 0}


def _get_ai():
    """Go through ai_backend like every other summarizer, so POWERTALKS_AI_BACKEND
    picks the backend: "cli" (default) bills the Claude subscription and is what
    the paced nightly backfill uses; "api" is the metered API, for a one-off bulk
    finish. This used to construct a metered anthropic.Anthropic() directly, so
    --ai could only ever run on the paid API."""
    global _ai_client
    if _ai_client is None:
        if _SUMM_DIR not in sys.path:
            sys.path.insert(0, _SUMM_DIR)
        import ai_backend
        _ai_client = ai_backend.get_client()
    return _ai_client


def _quit_word():
    global _word_app, _word_count
    if _word_app is not None:
        try:
            _word_app.Quit()
        except Exception:
            pass
        _word_app = None
        _word_count = 0


def extract_text_any(path):
    """Best-effort plain text from a document (.docx/.doc/.pdf/.xls/.xlsx)."""
    global _word_app, _word_count
    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == ".docx":
            from docx import Document
            d = Document(path)
            parts = [p.text for p in d.paragraphs if p.text.strip()]
            for tbl in d.tables:
                for row in tbl.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells if c.text.strip()))
            return "\n".join(parts)
        if ext == ".doc":
            import win32com.client
            if _word_app is not None and _word_count >= _WORD_RECYCLE:
                _quit_word()
            if _word_app is None:
                _word_app = win32com.client.Dispatch("Word.Application")
                _word_app.Visible = False
                _word_count = 0
            _word_count += 1
            doc = _word_app.Documents.Open(os.path.abspath(path), ReadOnly=True)
            t = doc.Content.Text
            doc.Close(False)
            return t
        if ext == ".pdf":
            import pdfplumber
            with pdfplumber.open(path) as pdf:
                return "\n".join((pg.extract_text() or "") for pg in pdf.pages)
        if ext == ".xlsx":
            from openpyxl import load_workbook
            wb = load_workbook(path, read_only=True, data_only=True)
            rows = []
            for ws in wb.worksheets:
                for row in ws.iter_rows(values_only=True):
                    cells = [str(c).strip() for c in row if c is not None and str(c).strip()]
                    if cells:
                        rows.append(" | ".join(cells))
            return "\n".join(rows)
        if ext == ".xls":
            import xlrd
            bk = xlrd.open_workbook(path)
            rows = []
            for sh in bk.sheets():
                for r in range(sh.nrows):
                    cells = [str(sh.cell_value(r, c)).strip() for c in range(sh.ncols)
                             if str(sh.cell_value(r, c)).strip()]
                    if cells:
                        rows.append(" | ".join(cells))
            return "\n".join(rows)
    except Exception as e:
        print(f"    [READ-ERR] {os.path.basename(path)}: {e}")
    return ""


def ai_document_report(text, issue_id, fname, doc_type):
    """Ask Claude to summarize ONE document into the per-document report fields.
    Returns a dict over _REPORT_KEYS (values or None); {} if nothing usable."""
    text = (text or "").strip()
    if len(text) < 40:
        return {}
    prompt = (
        f"You are reading ONE document submitted in the ERCOT stakeholder process "
        f"for revision request {issue_id}.\n"
        f"Document file: {fname}\nDocument type: {doc_type}\n\n"
        "ERCOT revision-request forms label their sections explicitly — look for "
        "headings/table rows such as 'Reason for Revision', 'Revision Description', "
        "'Justification', 'Business Case', 'Impact Analysis'. Extract from those "
        "wherever present.\n\n"
        "Return a JSON object with these keys, drawn from THIS document's text:\n"
        '- "revision_reason": why the revision is needed (the Reason for Revision)\n'
        '- "description": what the document revises/proposes (the Revision Description)\n'
        '- "justification": the business case / justification for the change\n'
        '- "detailed_background": one or two plain-English paragraphs giving the '
        "background of the changes this document covers — what is changing and why\n"
        '- "submitter": person and/or company that authored/filed this document, if stated\n\n'
        "Fill every field the document supports; use null ONLY when the document "
        "genuinely has nothing for it. Do not invent facts. Plain text, no markdown. "
        "Return ONLY the JSON object.\n\n"
        f"DOCUMENT TEXT:\n{text[:14000]}"
    )
    try:
        msg = _get_ai().messages.create(
            model=AI_MODEL, max_tokens=AI_MAX_TOKENS,
            messages=[{"role": "user", "content": prompt}])
        _ai_usage["calls"] += 1
        _ai_usage["consec"] = 0
        _ai_usage["in"] += msg.usage.input_tokens
        _ai_usage["out"] += msg.usage.output_tokens
        raw = msg.content[0].text.strip()
        m = re.search(r"\{.*\}", raw, re.S)
        data = json.loads(m.group(0) if m else raw)
        return {k: (data.get(k) or None) for k in _REPORT_KEYS}
    except Exception as e:
        _ai_usage["fails"] = _ai_usage.get("fails", 0) + 1
        _ai_usage["consec"] = _ai_usage.get("consec", 0) + 1
        print(f"    [AI-ERR] {fname}: {e}")
        return {}


def _aslist(v):
    if isinstance(v, list):
        return "; ".join(str(x) for x in v if x)
    return v or None


def build_source_documents(cat, issue_id, folder, ai=False, profile=None, prev=None):
    profile = profile or {}
    # Carry forward per-document AI text already earned, keyed by filename. Without
    # this the nightly rebuild dropped every AI field it had (the profilers rewrite
    # Profile.json without source_documents, and this rebuilt each entry fresh).
    prev_by_file = {e.get("file"): e for e in (prev or []) if isinstance(e, dict)}
    # The primary revision-request submission carries the issue's own
    # Reason/Description/Business Case — already extracted into the Profile by the
    # profile generator. Use them to fill the -01's report fields the AI leaves blank.
    prof_fallback = {
        "revision_reason": _aslist(profile.get("reason_for_revision")),
        "description": profile.get("revision_description"),
        "justification": profile.get("business_case"),
    }
    files = sorted(
        (f for f in os.listdir(folder)
         if os.path.isfile(os.path.join(folder, f))
         and f.lower().endswith(DOC_EXTS)
         and not f.lower().endswith((".zip", ".tmp"))
         # `~$name.doc` is a Word owner/lock file, not a submission: a few bytes
         # of binary that Word leaves behind. They cannot be summarized, they
         # sort to the front of the walk, and three of them were the first three
         # documents this step reached -- so on any night the subscription window
         # was already spent, their three quota errors tripped
         # STOP_AFTER_CONSEC_FAILS and the step quit having done nothing.
         and not f.startswith("~$")),
        key=seq_key,
    )
    docs = []
    for i, f in enumerate(files, 1):
        entry = summarize_file(f, issue_id, i)
        entry["download_url"] = f"{WEB_BASE}/{quote(cat)}/{quote(issue_id)}/{quote(f)}"
        old = prev_by_file.get(f) or {}
        for k in _REPORT_KEYS:
            if old.get(k) and not entry.get(k):
                entry[k] = old[k]
        # Ask the AI only for documents that still lack the AI-only field, so a
        # paced backfill resumes per document rather than per issue.
        if ai and not (entry.get("detailed_background") or "").strip():
            if _run_state["stop"]:
                pass                       # budget spent / backend unavailable
            elif _run_state["left"] is not None and _run_state["left"] <= 0:
                _run_state["stop"] = True
            else:
                rep = ai_document_report(extract_text_any(os.path.join(folder, f)),
                                         issue_id, f, entry["doc_type"])
                if _run_state["left"] is not None:
                    _run_state["left"] -= 1
                for k in _REPORT_KEYS:
                    if rep.get(k):
                        entry[k] = rep[k]
                if rep.get("submitter"):
                    entry["submitter"] = rep["submitter"]
                if rep:
                    print(f"    [AI] {f}")
                if _ai_usage.get("consec", 0) >= STOP_AFTER_CONSEC_FAILS:
                    _run_state["stop"] = True
        # Primary submission (-01 / Revision Request): backfill any blank
        # Reason/Description/Justification from the issue Profile.
        if i == 1 or entry["doc_type"] == "Revision Request":
            for k, v in prof_fallback.items():
                if not entry.get(k) and v:
                    entry[k] = v
        docs.append(entry)
    return docs


def _profile_path(issue_id, folder):
    return os.path.join(folder, "Quick runs", f"{issue_id} Profile.json")


def build_worklist(cat_only, issue_targets, ai):
    """Every (cat, issue_id, folder) worth opening this run, ordered so the
    night's budget lands on the biggest gaps and every category gets a turn.

    Returns (work, skipped). `skipped` counts issues with no profile, and -- in
    --ai mode -- issues whose every document already has its AI text.
    """
    by_cat, skipped = {}, 0
    force = "--force" in sys.argv
    for cat in sorted(os.listdir(ROOT)):
        if cat_only and cat.upper() not in cat_only:
            continue
        cdir = os.path.join(ROOT, cat)
        if not os.path.isdir(cdir):
            continue
        for issue_id in sorted(os.listdir(cdir)):
            if issue_targets and issue_id.upper() not in issue_targets:
                continue
            folder = os.path.join(cdir, issue_id)
            if not os.path.isdir(folder):
                continue
            profile = _profile_path(issue_id, folder)
            if not os.path.exists(profile):
                skipped += 1
                continue
            blanks = 0
            if ai and not force:
                # Resume is per DOCUMENT (see build_source_documents): an issue is
                # skipped only when every document already has its AI text. The
                # old per-issue test skipped the whole issue if ANY document had
                # any of three fields -- and `justification` is backfilled from
                # the profile, so it skipped 1,235 of 1,713 issues that had no AI
                # text at all.
                try:
                    with open(profile, encoding="utf-8") as fh:
                        sd = json.load(fh).get("source_documents") or []
                except Exception:
                    sd = []
                blanks = sum(1 for e in sd if isinstance(e, dict)
                             and not (e.get("detailed_background") or "").strip())
                if sd and not blanks:
                    skipped += 1
                    continue
            by_cat.setdefault(cat, []).append((blanks, cat, issue_id, folder))

    for q in by_cat.values():
        q.sort(key=lambda t: (-t[0], t[2]))     # biggest gap first
    # Round-robin across categories. Walking them alphabetically meant NPRR
    # (1,211 issues, 3,361 blanks) always came first and the run ended inside it:
    # PGRR, RMGRR and SCR -- 259 issues holding 2,351 blanks -- were not visited
    # on any night of the week this was measured, and would not have been for
    # another ~42 nights at 80 calls/night.
    work, queues = [], [by_cat[c] for c in sorted(by_cat)]
    while queues:
        for q in queues:
            work.append(q.pop(0))
        queues = [q for q in queues if q]
    return [(c, i, f) for _, c, i, f in work], skipped


def main():
    # `--budget N` takes a value, so N must not also be read as a positional
    # category/issue filter -- drop it by position, not by looking like a flag.
    opt_values = set()
    if "--budget" in sys.argv:
        vi = sys.argv.index("--budget") + 1
        _run_state["left"] = int(sys.argv[vi])
        opt_values.add(vi)
    args = [a for i, a in enumerate(sys.argv) if i >= 1
            and not a.startswith("--") and i not in opt_values]
    ai = "--ai" in sys.argv
    # Positional args that look like an issue id (e.g. NPRR1340) target single
    # issues; bare category names (e.g. NPRR) limit to a category.
    issue_targets = {a.upper() for a in args if re.match(r"^[A-Za-z]+\d+$", a)}
    cat_only = {a.upper() for a in args if not re.match(r"^[A-Za-z]+\d+$", a)}
    work, skipped = build_worklist(cat_only, issue_targets, ai)
    if ai:
        print(f"  {len(work)} issue(s) with documents still missing AI text, "
              f"{skipped} complete or without a profile.")
    updated = unchanged = 0
    unreached = 0
    try:
        for n, (cat, issue_id, folder) in enumerate(work):
            # The stop check belongs at the TOP of the loop. It used to sit after
            # the body, where both `continue`s (skipped / unchanged) jumped past
            # it -- so on a stalled night nothing was updated, the check was never
            # reached, the [stop] line never printed, and the *outer* category
            # break fired silently. The step then reported OK having made zero
            # calls, three nights out of four.
            if _run_state["stop"]:
                unreached = len(work) - n
                print(f"  [stop] after {_ai_usage['calls']} call(s) and "
                      f"{_ai_usage.get('fails', 0)} failure(s); {unreached} issue(s) "
                      f"not reached — their blanks are picked up by the next run.")
                break
            profile = _profile_path(issue_id, folder)
            try:
                with open(profile, encoding="utf-8") as fh:
                    data = json.load(fh)
                prev_sd = data.get("source_documents") or []
                if ai:
                    print(f"  {issue_id} …")
                new_sd = build_source_documents(
                    cat, issue_id, folder, ai=ai, profile=data, prev=prev_sd)
                # Never rewrite an unchanged file. This step used to write all
                # 1,714 profiles every night, which pushed every Profile.json
                # mtime past its Summary.json; the summarizers then saw every
                # issue as stale and re-summarized the lot the next night --
                # ~1,000 needless subscription calls that drained the 5-hour
                # window hours before the paced backfill got to run.
                if new_sd == prev_sd:
                    unchanged += 1
                    continue
                data["source_documents"] = new_sd
                with open(profile, "w", encoding="utf-8") as fh:
                    json.dump(data, fh, indent=2, ensure_ascii=False)
                updated += 1
                if not ai and updated % 200 == 0:
                    print(f"  ... {updated} profiles updated")
            except Exception as e:
                print(f"  ERROR {cat}/{issue_id}: {e}")
    finally:
        _quit_word()
    print(f"\nDone. profiles updated={updated}, unchanged={unchanged}, skipped={skipped} (no profile, or every document already filled)")
    if ai or _ai_usage["calls"]:
        print(f"AI: {_ai_usage['calls']} call(s), {_ai_usage.get('fails', 0)} failure(s), "
              f"in={_ai_usage['in']} out={_ai_usage['out']} tokens ({AI_MODEL})")
    # Say what kind of night this was. run_routine maps 3 -> BUDGET and any other
    # non-zero -> FAIL, so spending the allowance now reads differently from
    # doing nothing because the subscription window was already gone. Returning 0
    # for both is what let three empty nights pass as OK.
    # `unreached` catches a stop with issues still queued; `stop` on its own
    # catches a stop that landed inside the last issue of the list, which still
    # leaves that issue's remaining documents blank.
    if ai and (unreached or _run_state["stop"]):
        spent = _run_state["left"] is not None and _run_state["left"] <= 0
        if spent and _ai_usage["calls"]:
            return 3                      # did its budget, work remains
        return 4                          # stopped on failures: nothing earned
    return 0


if __name__ == "__main__":
    sys.exit(main())
