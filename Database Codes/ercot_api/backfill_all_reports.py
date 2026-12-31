#!/usr/bin/env python3
"""backfill_all_reports.py — generic, resumable historical backfill of the
stats_illustrator DATA-product tables.

Unlike backfill_report_archive.py (hardcoded to NP3-560-CD), this works for ANY
already-created table: it finds each report's table, introspects its columns,
and loads every archive posting in [--since, --until] into it — reusing the same
column names (_snake) and value coercion the seeder used to build the table, so
it transparently handles both table shapes (daily: report date column typed
DATE; rolling/latest: columns verbatim + derived `content_date`).

Default scope is "Tier B": every DATA product EXCEPT sub-hourly (5/15-min,
per-SCED — too many postings / rows), RTD (excluded everywhere), and the
hand-curated NP3-560-CD (owned by backfill_report_archive.py). Override with
--tier {b,all} or explicit EMIL ids.

Resumable + idempotent: per report, a state file records a one-time window
pre-clear (DELETE WHERE posted_datetime >= since) plus the docIds already loaded,
so re-runs continue without duplicating. Polite: --sleep throttles; 401/429 are
retried with backoff (via the shared HTTP helpers).

Usage:
  py -3 backfill_all_reports.py                       # Tier B, since 2026-07-01
  py -3 backfill_all_reports.py --since 2026-07-01 --until 2026-08-29
  py -3 backfill_all_reports.py --tier all            # every non-RTD/curated table
  py -3 backfill_all_reports.py NP4-190-CD NP6-345-CD # explicit reports
  py -3 backfill_all_reports.py --reload NP4-190-CD   # rebuild from scratch
"""

import argparse
import csv as _csv
import io
import json
import os
import sys
import time
from datetime import date, datetime, timedelta

import list_emil_products as L
import seed_data_product_tables as S   # reuse auth, HTTP, typing, helpers

STATE_ROOT = os.path.join(L.PROJECT_ROOT, "Documents Database", "STATS.ILLUSTRATOR")
LIST_PAGE = 1000
META_COLS = {"id", "posted_datetime", "loaded_at", "content_date"}

# Reports whose per-posting row count is so large that a full-window backfill
# produces tens of millions of rows and runs for many hours. These are kept at
# their recent --latest snapshot instead of backfilled (approx rows/posting noted).
# Override with --include-giants if you really want the full history.
# One EMIL id, several reports in one zip. download_csv() returns the FIRST
# .csv member and find_table() the FIRST matching table, so this loader would
# write one member's rows into another member's table -- NP3-911-ER's first
# member is the always-empty NSPNM file while its first table is _ecrsm. The
# seeder learned download_members() + resolve_layout_table(); this script has
# not, so it refuses them outright rather than corrupting them. Unlike
# BACKFILL_EXCLUDE, --include-giants does NOT override this.
MULTI_MEMBER_SKIP = set(S.MULTI_MEMBER)

BACKFILL_EXCLUDE = {
    "NP3-991-EX",  # 60-Day COP All Updates          ~1.3M rows/posting (~77M over window)
    "NP4-159-CD",  # Load Distribution Factors        ~1.4M rows/posting
    "NP4-183-CD",  # DAM Hourly LMPs                  ~1.4M rows/posting (~82M over window)
    "NP4-212-CD",  # DAM and SCED AS Demand Curves    ~550K rows/posting
    "NP4-215-CD",  # Weekly RUC AS Demand Curves      ~750K rows/posting
    "NP7-464-CD",  # Day-Ahead PTP Option Price Report ~480K rows/posting
}


# --- Lock: signal the nightly seed to yield while we run --------------------

def write_lock(scope):
    """Write the lock atomically.

    A plain open("w") truncates first, so a reader landing in that window saw
    an empty file, read it as "no lock", and started work alongside us."""
    os.makedirs(os.path.dirname(S.LOCK_PATH), exist_ok=True)
    tmp = S.LOCK_PATH + ".tmp"
    with io.open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"pid": os.getpid(), "scope": scope,
                   "started": datetime.now().isoformat(timespec="seconds")}, fh)
    os.replace(tmp, S.LOCK_PATH)


def touch_lock():
    """Refresh the lock mtime so the seed sees it as fresh (see LOCK_STALE_SECONDS)."""
    try:
        os.utime(S.LOCK_PATH, None)
    except OSError:
        pass


def read_lock():
    """The lock's contents if a live backfill holds it, else None.

    Staleness is the liveness test, exactly as it is in the seed: a process
    that dies stops touching the file, and after LOCK_STALE_SECONDS the lock
    is ignored. os.kill(pid, 0) is NOT an option here -- on Windows os.kill
    does not probe, it calls TerminateProcess, so the "is it alive" check
    would kill the holder."""
    try:
        if (time.time() - os.path.getmtime(S.LOCK_PATH)) > S.LOCK_STALE_SECONDS:
            return None
    except OSError:
        return None            # no lock file at all
    try:
        return json.load(io.open(S.LOCK_PATH, encoding="utf-8"))
    except (OSError, ValueError):
        # The file is there and fresh but unreadable. Assume it is held by
        # someone else rather than racing them: pid None never matches ours.
        return {"pid": None, "scope": "unreadable lock", "started": None}


def foreign_lock():
    """A live lock held by another process, or None if free or ours."""
    info = read_lock()
    return info if info and info.get("pid") != os.getpid() else None


def remove_lock():
    """Release the lock only if it is still ours.

    Without the pid check a second backfill deleted whichever lock it found
    when it finished: on 2026-11-27 the nightly heal (step 4) released the
    August backfill's lock at 01:23, leaving 23 hours of backfill running with
    nothing to stop the next seed colliding with it."""
    try:
        info = json.load(io.open(S.LOCK_PATH, encoding="utf-8"))
    except (OSError, ValueError):
        info = None
    if info and info.get("pid") != os.getpid():
        return
    try:
        os.remove(S.LOCK_PATH)
    except OSError:
        pass


# --- Archive listing (paged, server-side date filter) ------------------------

def list_all_archives(auth, emil, since, until):
    """All (docId, postedDatetime) in [since, until], returned oldest-first."""
    url = f"{L.REPORTS_URL}/archive/{emil.lower()}"
    out, page, total = [], 1, None
    while True:
        r = S._get(url, auth, {"postDatetimeFrom": since + "T00:00:00",
                               "postDatetimeTo": until + "T23:59:59",
                               "page": page, "size": LIST_PAGE})
        j = r.json()
        total = total or (j.get("_meta") or {}).get("totalPages")
        archs = j.get("archives", [])
        for a in archs:
            out.append((a["docId"], a["postDatetime"].replace("T", " ").split(".")[0]))
        if (total and page >= total) or not archs:
            break
        page += 1
    out.sort(key=lambda t: t[1])   # 'YYYY-MM-DD HH:MM:SS' sorts chronologically
    return out


# --- Table introspection -----------------------------------------------------

def find_table(conn, emil):
    stem = emil.lower().replace("-", "_")
    with conn.cursor() as cur:
        cur.execute("SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema=%s", (S.db_config()["database"],))
        for (t,) in sorted(cur.fetchall()):
            if t == stem or t.startswith(stem + "_"):
                return t
    return None


def _kind(sql_type):
    t = sql_type.lower()
    if t.startswith("date"):
        return "date"
    if t.startswith(("double", "float", "decimal")):
        return "num"
    if t.startswith("tinyint"):
        return "dst"
    return "str"


def table_spec(conn, tbl):
    """Return (report_cols=[(name, kind)], has_content_date)."""
    with conn.cursor() as cur:
        cur.execute(f"SHOW COLUMNS FROM `{tbl}`")
        cols = [(r[0], r[1]) for r in cur.fetchall()]
    report = [(c, _kind(t)) for c, t in cols if c not in META_COLS]
    has_cd = any(c == "content_date" for c, _ in cols)
    return report, has_cd


def _coerce(kind, raw):
    raw = (raw or "").strip()
    if kind == "dst":
        return 1 if raw.upper() in ("Y", "1", "TRUE") else 0
    if raw == "":
        return None
    if kind == "num":
        try:
            return float(raw)
        except ValueError:
            return None
    if kind == "date":
        d = S._parse_date(raw)
        return d.strftime("%Y-%m-%d") if d else None
    return raw


# --- Self-heal: what is this table actually missing? -------------------------

# The column that says which day a row is ABOUT, in preference order. Never
# `loaded_at` or `posted_datetime`, which say when we touched it.
CONTENT_DATE_COLS = ["content_date", "deliverydate", "delivery_date", "operday",
                     "operatingdate", "operatingday", "date", "asofdate"]


def content_date_column(conn, tbl):
    """The table's content-date column, chosen by TYPE as well as by name.

    Name alone is not enough: np4_158_sg keeps `deliverydate` as varchar holding
    '11/26/2026' and carries the real DATE in `updatetime`. Picking the varchar
    makes MAX() return a string -- and a lexicographic one, where '12/01/2025'
    beats '11/26/2026' -- so the answer would be wrong even where it did not
    raise. Only date and datetime columns qualify."""
    with conn.cursor() as cur:
        cur.execute("""SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
                       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s""", (tbl,))
        typed = {c: t for c, t in cur.fetchall() if t in ("date", "datetime")}
    return next((c for c in CONTENT_DATE_COLS if c in typed), None)


def newest_content_date(conn, tbl, today):
    """The newest day this table holds that has actually happened.

    Bounded at `today` on purpose: a seven-day forecast table holds delivery
    dates years out, and its horizon says nothing about whether it is current."""
    col = content_date_column(conn, tbl)
    if col is None:
        return None, None
    with conn.cursor() as cur:
        cur.execute(f"SELECT MAX(`{col}`) FROM `{tbl}` WHERE `{col}` <= %s", (today,))
        row = cur.fetchone()
    newest = row[0] if row else None
    if newest is not None and hasattr(newest, "date") and not hasattr(newest, "day"):
        newest = newest.date()
    return col, newest


# How far before the lookback to look for evidence that the report was alive.
# Only used to anchor the left edge of a gap; never widens what gets reported.
ANCHOR_DAYS = 7


def content_days_present(conn, tbl, col, lo, hi):
    """The set of content days this table holds in [lo, hi].

    DISTINCT, not COUNT(*) per day: presence is all the caller needs, and a day
    with no rows simply does not come back. On `{col}` that is an index-only
    scan, which matters because NP4-212-CD alone carries ~185k rows a day and
    this runs for every report every night.
    """
    with conn.cursor() as cur:
        cur.execute(f"SELECT DISTINCT `{col}` FROM `{tbl}` "
                    f"WHERE `{col}` BETWEEN %s AND %s", (lo, hi))
        out = set()
        for (d,) in cur.fetchall():
            if d is None:
                continue
            if isinstance(d, datetime):
                d = d.date()
            out.add(d)
        return out


def interior_gap_days(conn, tbl, col, today, max_days, tried):
    """Content days with no rows at all, inside a stretch the report was alive for.

    The trailing-edge walk cannot see these. It starts at MAX(content_date), and
    step 2 of the nightly routine loads yesterday on every healthy night, so the
    watermark is pinned to the present and any older hole sits behind it for
    good. 2026-12-17..19 is the case that proved it: the machine slept through
    three nights (wake timers are off on battery), and on 2026-12-20 -- hours
    after the outage -- this pass reported 3 of 41 reports behind while 31
    tables quietly kept their holes.

    A day is only a gap if the report has rows BOTH before and after it, which
    is what separates a hole from the start of the table's history and from the
    partial day at the trailing edge. The evidence for "before" is allowed to
    come from ANCHOR_DAYS before the lookback, or a hole that starts exactly at
    the lookback edge would have nothing in front of it and stay invisible --
    with max_days=10 on 2026-12-22 that would have hidden a 12-15 outage while
    catching a 16-19 one. Gaps are still only reported inside the lookback, so
    widening the anchor costs one slightly longer index scan and no downloads.

    Horizon: a hole older than max_days is out of scope by design, and belongs
    to an explicit --since/--until backfill rather than to a nightly heal.

    `tried` holds days already asked for once and still empty afterwards. Many
    of these reports post only when something happens -- "Chron - Hourly, when
    needed", event triggers -- so an empty day is their normal, and without this
    memory the pass would re-download the same empty day every night forever.
    A day that the attempt actually filled is never recorded, so it stays
    eligible if it is ever emptied again.
    """
    lo = today - timedelta(days=max_days)
    present = content_days_present(
        conn, tbl, col,
        (lo - timedelta(days=ANCHOR_DAYS)).isoformat(), today.isoformat())
    if len(present) < 2:
        return []
    first, last = min(present), max(present)
    out = []
    d = max(first + timedelta(days=1), lo)
    while d < last:
        if d not in present and d.isoformat() not in tried:
            out.append(d)
        d += timedelta(days=1)
    return out


def heal_window(conn, emil, today, max_days):
    """(since, until) to bring one report up to date, or None if it is current.

    Reads one MAX() per report and nothing else, so a healthy night costs a
    handful of milliseconds and not one HTTP request. The window is given in
    POSTED dates and opens a day before the first missing content day, because
    a day-ahead report posts the day before the day it describes.
    """
    tbl = find_table(conn, emil)
    if not tbl:
        return None, None, "no-table", []
    col, newest = newest_content_date(conn, tbl, today)
    if col is None:
        return None, None, "no-content-date-column", []
    if newest is None:
        return None, None, "empty", []
    if hasattr(newest, "date") and not isinstance(newest, type(today)):
        newest = newest.date()          # a DATETIME content column
    behind = (today - newest).days

    # (a) Trailing edge: days after the newest one the table holds.
    need = []
    if behind > 1:
        first_missing = newest + timedelta(days=1)
        last_wanted = min(today, first_missing + timedelta(days=max_days - 1))
        d = first_missing
        while d <= last_wanted:
            need.append(d)
            d += timedelta(days=1)

    # (b) Interior gaps: days with no rows at all sitting BEHIND the watermark.
    tried = set(load_state(emil).get("heal_tried") or [])
    interior = interior_gap_days(conn, tbl, col, today, max_days, tried)

    if not need and not interior:
        return None, None, "current", []

    # Oldest first, so a long hole closes a chunk per night instead of being
    # abandoned behind a window that jumped to the present. Interior gaps sort
    # ahead of the trailing edge by construction.
    allneed = sorted(set(need) | set(interior))[:max_days]
    first, last = allneed[0], allneed[-1]
    # Open a day early, because a day-ahead report posts the day before the day
    # it describes; close a day late (bounded by today), because an actuals
    # report posts the morning after. The old window ran to `today` for the
    # trailing case, which already covered the late side; interior gaps need it
    # stated explicitly or a hole in the middle is asked for without the
    # posting that carries it.
    since = (first - timedelta(days=1)).strftime("%Y-%m-%d")
    until = min(today, last + timedelta(days=1)).strftime("%Y-%m-%d")
    bits = []
    if behind > 1:
        bits.append(f"{behind - 1}d behind")
    want_interior = [d for d in interior if d in set(allneed)]
    if want_interior:
        bits.append(f"{len(want_interior)} interior gap"
                    f"{'s' if len(want_interior) != 1 else ''} "
                    f"({want_interior[0]}..{want_interior[-1]})")
    if len(allneed) < len(set(need) | set(interior)):
        bits.append(f"healing {first}..{last} this run")
    return since, until, ", ".join(bits) or "gap", want_interior


# --- State (resume) ----------------------------------------------------------

def _state_path(emil):
    return os.path.join(STATE_ROOT, emil, "_backfill_all_state.json")


def load_state(emil):
    p = _state_path(emil)
    if os.path.exists(p):
        s = json.load(open(p, encoding="utf-8"))
        s["done"] = set(s.get("done", []))
        return s
    return {"precleared": False, "done": set(), "windows": [], "rows": 0}


def save_state(emil, state):
    os.makedirs(os.path.join(STATE_ROOT, emil), exist_ok=True)
    out = dict(state, done=sorted(state["done"]),
               windows=sorted(state.get("windows") or []),
               updated=datetime.now().isoformat(timespec="seconds"))
    json.dump(out, open(_state_path(emil), "w", encoding="utf-8"), indent=2)


# --- Per-report backfill -----------------------------------------------------

def collapse_to_daily(archives):
    """Keep only the LAST posting of each posted day.

    A 5-minute or hourly report posts the same content day many times over, and
    for actuals every copy is identical -- GEN-55 posts a content day 58 times
    and all 58 carry all 24 hours. Taking one per day costs 9.4x fewer downloads
    across the repair windows and leaves the filled days the same shape as the
    days the nightly seeder writes either side of them. For a forecast it keeps
    the last vintage of the day, which is also what the nightly path keeps.

    `archives` arrives oldest-first, so the last write per key wins."""
    by_day = {}
    for doc_id, posted in archives:
        by_day[posted[:10]] = (doc_id, posted)
    return [by_day[k] for k in sorted(by_day)]


def collapse_window(conn, tbl, since, until):
    """Reduce every content day this window wrote to its newest posting.

    Only content days that have a row posted inside [since, until] are touched,
    which leaves the July all-vintage window alone (its postings are outside)
    and leaves a forecast day beyond the window correct, since its newest row is
    the nightly seeder's and therefore wins.

    Returns the number of surplus rows removed."""
    w_from, w_to = since + " 00:00:00", until + " 23:59:59"
    dcol = content_date_column(conn, tbl)
    with conn.cursor() as cur:
        cur.execute(f"SHOW COLUMNS FROM `{tbl}`")
        cols = [r[0] for r in cur.fetchall()]
        if dcol is None or "posted_datetime" not in cols:
            return 0
        cur.execute(f"SELECT DISTINCT `{dcol}` FROM `{tbl}` "
                    f"WHERE `posted_datetime` BETWEEN %s AND %s", (w_from, w_to))
        days = [d for (d,) in cur.fetchall() if d is not None]
        if not days:
            return 0
        marks = ",".join(["%s"] * len(days))
        where = f"`{dcol}` IN ({marks})"
        # `k` takes the newest posting for each content day over ALL time, so a
        # day the nightly seeder has since refreshed collapses to the nightly
        # copy. The DELETE is then restricted to rows posted inside this window:
        # whatever this run inserted may go, and nothing else ever does.
        join = (f"`{tbl}` v JOIN (SELECT `{dcol}` d, MAX(`posted_datetime`) mx "
                f"FROM `{tbl}` WHERE {where} GROUP BY `{dcol}`) k "
                f"ON v.`{dcol}` = k.d AND v.`posted_datetime` < k.mx")
        cur.execute("DELETE v FROM " + join + " WHERE v." + where
                    + " AND v.`posted_datetime` BETWEEN %s AND %s",
                    tuple(days) * 2 + (w_from, w_to))
        removed = cur.rowcount
    conn.commit()
    return removed


def parse_deadline(text):
    """'HH:MM' -> the next datetime at that wall-clock time."""
    if not text:
        return None
    hh, mm = (int(x) for x in text.split(":"))
    now = datetime.now()
    when = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if when <= now:
        when += timedelta(days=1)
    return when


def backfill_report(auth, conn, emil, name, since, until, sleep, reload_,
                    one_per_day=False, deadline=None):
    tbl = find_table(conn, emil)
    if not tbl:
        return {"emil": emil, "status": "no-table", "postings": 0, "rows": 0}
    report_cols, has_cd = table_spec(conn, tbl)
    insert_names = ["posted_datetime"] + [c for c, _ in report_cols] \
        + (["content_date"] if has_cd else [])
    placeholders = ",".join(["%s"] * len(insert_names))
    insert_sql = (f"INSERT INTO `{tbl}` (" + ",".join(f"`{c}`" for c in insert_names)
                  + f") VALUES ({placeholders})")

    state = {"precleared": False, "done": set(), "rows": 0} if reload_ else load_state(emil)

    archives = list_all_archives(auth, emil, since, until)
    if not archives:
        return {"emil": emil, "status": "no-archives", "postings": 0, "rows": 0}
    window_docs = {doc_id for doc_id, _ in archives}
    if one_per_day:
        archives = collapse_to_daily(archives)

    # Pre-clear ONCE PER WINDOW, bounded to that window.
    #
    # Bounded, because an open-ended DELETE aimed at September would take every
    # row from September to today and put back only the window -- which for the
    # three dead load tables would have destroyed the only rows they still had.
    #
    # Per window, because the old single `precleared` flag made every window
    # after the first skip the DELETE and INSERT on top of rows the nightly
    # seeder had already written, duplicating every shared day.
    #
    # Clearing a window also drops that window's docIds from `done`: their rows
    # have just been deleted, so "already loaded" is no longer true of them.
    window_key = f"{since}..{until}"
    cleared = list(state.get("windows") or [])
    if reload_ or window_key not in cleared:
        with conn.cursor() as cur:
            cur.execute(f"DELETE FROM `{tbl}` WHERE `posted_datetime` >= %s "
                        f"AND `posted_datetime` <= %s",
                        (since + " 00:00:00", until + " 23:59:59"))
        conn.commit()
        state["done"] -= window_docs
        cleared.append(window_key)
        state["windows"] = sorted(set(cleared))
        state["precleared"] = True
        save_state(emil, state)

    done = state["done"]
    postings = rows_run = 0
    for doc_id, posted in archives:
        if doc_id in done:
            continue
        # The nightly seed steps skip entirely while this lock is fresh, so a
        # backfill still running at 01:00 costs that night's data for every
        # product. Stop, save, and let the caller release the lock.
        if deadline and datetime.now() >= deadline:
            state["rows"] = state.get("rows", 0) + rows_run
            save_state(emil, state)
            return {"emil": emil, "status": "deadline", "postings": postings,
                    "rows": len(done), "table": tbl}
        try:
            text = S.download_csv(auth, emil, doc_id)
            if not text:
                done.add(doc_id)
                continue
            allrows = list(_csv.reader(io.StringIO(text)))
            if len(allrows) < 2:
                done.add(doc_id)
                continue
            header, body = allrows[0], allrows[1:]
            col_idx = {S._snake(h): i for i, h in enumerate(header)}
            cdi = S.detect_any_date_column(header, body) if has_cd else None

            def build(r):
                vals = [posted]
                for c, kind in report_cols:
                    i = col_idx.get(c)
                    vals.append(_coerce(kind, r[i] if i is not None and i < len(r) else ""))
                if has_cd:
                    cd = None
                    if cdi is not None and cdi < len(r):
                        d = S._parse_date(r[cdi])
                        cd = d.strftime("%Y-%m-%d") if d else None
                    vals.append(cd or posted[:10])
                return vals

            with conn.cursor() as cur:
                cur.executemany(insert_sql, [build(r) for r in body])
            conn.commit()
            done.add(doc_id)
            postings += 1
            rows_run += len(body)
        except Exception as e:  # noqa: BLE001 — skip a bad posting, keep going
            print(f"    ! {emil} {posted} doc {doc_id}: {str(e)[:150]}")
            continue
        if postings % 25 == 0:
            state["rows"] = state.get("rows", 0) + rows_run
            save_state(emil, state)
            touch_lock()   # keep the lock fresh through long reports
            print(f"    {emil}: {postings}/{len(archives)} postings, "
                  f"{rows_run} rows this run (latest {posted})")
            rows_run = 0
        time.sleep(sleep)

    state["rows"] = state.get("rows", 0) + rows_run
    save_state(emil, state)
    surplus = 0
    if one_per_day and postings:
        # One posting per posted day is not one per content day for a rolling or
        # forecast report; fold the extras away now that the window is loaded.
        surplus = collapse_window(conn, tbl, since, until)
    return {"emil": emil, "status": "ok", "postings": postings,
            "rows": len(done), "table": tbl, "surplus": surplus}


# --- Scope + main ------------------------------------------------------------

def tier_b_emils(catalog):
    """Every non-RTD, non-curated, non-retired, non-discontinued, non-sub-hourly,
    non-giant DATA product."""
    out = []
    for emil, p in catalog.items():
        if (S._is_excluded(p) or emil in S.CURATED_SKIP or S._is_highfreq(p)
                or emil in S.RETIRED or emil in S.DISCONTINUED
                or emil in BACKFILL_EXCLUDE):
            continue
        out.append(emil)
    return sorted(out)


def main():
    ap = argparse.ArgumentParser(description="Generic resumable ERCOT table backfill.")
    ap.add_argument("emils", nargs="*", help="explicit EMIL ids (overrides --tier)")
    ap.add_argument("--since", default="2026-07-01", help="earliest posting day (YYYY-MM-DD)")
    ap.add_argument("--until", default=datetime.now().strftime("%Y-%m-%d"),
                    help="latest posting day (YYYY-MM-DD; default today)")
    ap.add_argument("--tier", choices=["b", "all"], default="b",
                    help="b = exclude sub-hourly (default); all = every non-RTD/curated table")
    ap.add_argument("--sleep", type=float, default=0.2, help="seconds between downloads")
    ap.add_argument("--reload", action="store_true", help="ignore state; rebuild the window")
    ap.add_argument("--auto", action="store_true",
                    help="self-heal: per report, fill forward from its own newest "
                         "content date to yesterday (implies --one-per-day)")
    ap.add_argument("--max-days", type=int, default=10,
                    help="with --auto, the furthest back a single run will reach")
    ap.add_argument("--one-per-day", action="store_true",
                    help="keep only the last posting of each posted day "
                         "(9.4x cheaper; matches what the nightly seeder stores)")
    ap.add_argument("--deadline", default=None, metavar="HH:MM",
                    help="stop cleanly at this wall-clock time and release the "
                         "lock, so the 01:00 routine is not starved")
    ap.add_argument("--include-giants", action="store_true",
                    help="also backfill the huge per-posting reports in BACKFILL_EXCLUDE")
    ap.add_argument("--ignore-backfill-lock", action="store_true",
                    help="run even while another backfill holds the lock")
    args = ap.parse_args()

    # Yield to a backfill already in flight, the way the two seed steps do.
    # Two of these at once fight over one lock file, the per-account ERCOT rate
    # limit, and -- where their windows touch -- the same rows.
    held = None if args.ignore_backfill_lock else foreign_lock()
    if held:
        print(f"backfill in progress (pid={held.get('pid')}, "
              f"since={held.get('started')}, scope={held.get('scope')}) "
              f"-- yielding. Override with --ignore-backfill-lock.")
        return 0

    catalog = S.load_catalog()
    if args.auto:
        args.one_per_day = True
    if args.emils:
        emils = args.emils
    elif args.tier == "all":
        emils = sorted(e for e, p in catalog.items()
                       if not S._is_excluded(p) and e not in S.CURATED_SKIP
                       and e not in S.RETIRED and e not in S.DISCONTINUED)
    elif args.auto:
        # Only the reports the nightly --date pass is responsible for. The
        # delayed set is published late by design -- a 60-day disclosure is
        # always ~61 days "behind" -- so healing it would chase a gap that is
        # not a gap. --latest already keeps those current.
        emils = [e for e in tier_b_emils(catalog) if e not in set(S.DELAYED)]
    else:
        emils = tier_b_emils(catalog)

    import pymysql
    cfg = S.db_config()
    conn = pymysql.connect(host=cfg["host"], user=cfg["user"], password=cfg["password"],
                           database=cfg["database"], port=cfg["port"], autocommit=False)
    user, pwd, key = L.load_credentials()
    auth = S.Auth(user, pwd, key)

    deadline = parse_deadline(args.deadline)
    if deadline:
        print(f"Deadline {deadline:%Y-%m-%d %H:%M} "
              f"({(deadline - datetime.now()).total_seconds() / 60:.0f} min from now)")
    if args.auto:
        print(f"Self-heal {len(emils)} reports  (up to {args.max_days} days back each)")
    else:
        print(f"Backfill {len(emils)} reports  [{args.since} .. {args.until}]  "
              f"tier={args.tier if not args.emils else 'explicit'}")
    scope = " ".join(args.emils) if args.emils else (
        "auto" if args.auto else f"tier-{args.tier}")
    write_lock(f"{scope} [{args.since}..{args.until}]")
    t0 = time.time()
    results = []
    try:
        for n, emil in enumerate(emils, 1):
            touch_lock()
            p = catalog.get(emil)
            if not p:
                print(f"[{n}/{len(emils)}] {emil:<12} not-data (skip)")
                continue
            if emil in MULTI_MEMBER_SKIP:
                print(f"[{n}/{len(emils)}] {emil:<12} multi-member "
                      f"(this loader would write the wrong member; skipped)")
                continue
            # Retired products have no table to load into. Unlike BACKFILL_EXCLUDE,
            # --include-giants does NOT override this -- there is nothing to fill.
            if emil in S.RETIRED:
                print(f"[{n}/{len(emils)}] {emil:<12} retired "
                      f"(table dropped and not rebuilt; skipped)")
                continue
            # Discontinued upstream (see S.DISCONTINUED). The scope builders above
            # already keep these out of tier-b, tier-all and --auto, so reaching
            # here means you named the product on the command line. That is the
            # only way to pull more of ERCOT's archive into the frozen table, so
            # say what the table holds and carry on rather than skipping.
            if emil in S.DISCONTINUED:
                print(f"[{n}/{len(emils)}] {emil:<12} discontinued upstream "
                      f"(frozen at {S.DISCONTINUED[emil]}); named explicitly, "
                      f"so proceeding")
            if emil in BACKFILL_EXCLUDE and not args.include_giants:
                print(f"[{n}/{len(emils)}] {emil:<12} excluded-giant "
                      f"(kept at --latest snapshot)")
                continue
            since, until = args.since, args.until
            if args.auto:
                since, until, why, interior = heal_window(
                    conn, emil, date.today(), args.max_days)
                if since is None:
                    if why != "current":
                        print(f"[{n}/{len(emils)}] {emil:<12} {why}")
                    continue
                print(f"[{n}/{len(emils)}] {emil:<12} {why}  -> [{since}..{until}]")
            else:
                print(f"[{n}/{len(emils)}] {emil:<12} {p['name'][:50]}")
            try:
                res = backfill_report(auth, conn, emil, p["name"], since, until,
                                      args.sleep, args.reload,
                                      one_per_day=args.one_per_day,
                                      deadline=deadline)
            except Exception as e:  # noqa: BLE001
                res = {"emil": emil, "status": f"error: {str(e)[:150]}", "postings": 0, "rows": 0}
            # Record only the interior days the attempt did NOT fill. Checking
            # after the load means a crash leaves the day retryable, and a day
            # that did fill never enters the memory at all.
            if args.auto and interior:
                tbl_i = find_table(conn, emil)
                col_i = content_date_column(conn, tbl_i) if tbl_i else None
                if col_i:
                    still = sorted(d.isoformat() for d in interior
                                   if d not in content_days_present(
                                       conn, tbl_i, col_i,
                                       min(interior).isoformat(),
                                       max(interior).isoformat()))
                    if still:
                        st = load_state(emil)
                        st["heal_tried"] = sorted(
                            set(st.get("heal_tried") or []) | set(still))
                        save_state(emil, st)
                        print(f"           -> {len(still)} day(s) still empty "
                              f"after the attempt; not asked for again")
            extra = (f"  -{res['surplus']} surplus"
                     if res.get("surplus") else "")
            print(f"           -> {res['status']}  postings={res['postings']}  "
                  f"total_docs={res.get('rows', 0)}  {res.get('table', '')}{extra}")
            results.append(res)
            if res["status"] == "deadline":
                print(f"\n== deadline {args.deadline} reached; stopping so the "
                      f"nightly routine can run. Re-run the same command to resume.")
                break
    finally:
        remove_lock()

    conn.close()
    ok = sum(1 for r in results if r["status"] == "ok")
    tot = sum(r["postings"] for r in results)
    print(f"\nDone: {ok}/{len(results)} reports, {tot} postings loaded this run, "
          f"{(time.time()-t0)/60:.1f} min.")
    # 5 = stopped at the deadline with work still to do. The caller must tell
    # this apart from a clean finish: a sequence of windows has to stop here,
    # not start the next one -- whose own --deadline HH:MM would resolve to
    # tomorrow and run straight through the night (seen 2026-11-27).
    return 5 if any(r["status"] == "deadline" for r in results) else 0


if __name__ == "__main__":
    sys.exit(main() or 0)
