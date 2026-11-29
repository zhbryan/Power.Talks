#!/usr/bin/env python3
"""audit_table_coverage.py -- what is MISSING from every table in the schema.

The nightly seeder reports how many products it touched, not how much data
landed. This walks the schema instead and asks, per table: what content dates
does it hold, which dates inside its own span are absent, which present dates
hold far fewer rows than the table's own norm, and how long since anything new
was posted into it. Read-only: it issues nothing but SELECTs.

Two distinctions matter and are handled explicitly:

* **A forecast table's content dates run into the future.** Its newest content
  date is not a freshness signal -- `posted_datetime` is. Freshness is always
  measured from the newest posting, and content dates beyond today are counted
  separately as horizon, never as coverage.
* **Not every product posts daily.** A table whose present dates all fall on one
  weekday, or every Nth day, is on a cadence; its "missing" weekdays are not
  gaps. Cadence is inferred from the gaps themselves and reported, so a weekly
  RUC report is not slandered as 86% incomplete.

Usage:
  py -3 "Database Codes/audit_table_coverage.py"
  py -3 "Database Codes/audit_table_coverage.py" --database gallery
  py -3 "Database Codes/audit_table_coverage.py" --like np4_ --json out.json
"""

import argparse
import collections
import datetime as dt
import json
import os
import statistics
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(HERE, ".."))
CFG = os.path.join(HERE, "ercot_api", "db_config.json")

# Columns that record when WE touched the row, not what day the data is about.
LOAD_COLS = {"loaded_at", "posted_datetime", "retrieved_at", "last_post_datetime"}
# Preference order for the content-date column; first match wins.
DATE_PREF = ["content_date", "deliverydate", "delivery_date", "operday",
             "operatingdate", "operatingday", "date", "asofdate",
             "updatetime", "date_refresh"]


def db_config(database=None):
    cfg = {"host": "127.0.0.1", "user": "root", "password": "",
           "database": "stats_illustrator", "port": 3306}
    if os.path.exists(CFG):
        with open(CFG, encoding="utf-8") as fh:
            cfg.update(json.load(fh))
    cfg["port"] = int(cfg["port"])
    if database:
        cfg["database"] = database
    return cfg


def compress(dates):
    """[d1, d2, d5] -> [(d1, d2), (d5, d5)] -- consecutive runs."""
    out = []
    for d in dates:
        if out and d == out[-1][1] + dt.timedelta(days=1):
            out[-1][1] = d
        else:
            out.append([d, d])
    return [(a, b) for a, b in out]


def span_text(runs, limit=6):
    bits = []
    for a, b in runs[:limit]:
        n = (b - a).days + 1
        bits.append(str(a) if n == 1 else "%s..%s (%dd)" % (a, b, n))
    if len(runs) > limit:
        bits.append("+%d more" % (len(runs) - limit))
    return "; ".join(bits)


def cadence(present):
    """Infer the posting rhythm from the dates actually present.

    Returns (label, expected_dates_set). A table that only ever holds Tuesdays
    is weekly-by-weekday; one whose gaps are a constant stride is every-Nth-day;
    anything else is treated as daily, which is the common case."""
    if len(present) < 4:
        return "too short to tell", set(present)
    lo, hi = present[0], present[-1]
    allspan = {lo + dt.timedelta(days=i) for i in range((hi - lo).days + 1)}
    if len(present) == len(allspan):
        return "daily", allspan
    wdays = {d.weekday() for d in present}
    if len(wdays) == 1:
        wd = next(iter(wdays))
        exp = {d for d in allspan if d.weekday() == wd}
        if len(present) >= 0.9 * len(exp):
            return "weekly (%s)" % present[0].strftime("%A"), exp
    strides = collections.Counter(
        (present[i + 1] - present[i]).days for i in range(len(present) - 1))
    step, hits = strides.most_common(1)[0]
    if step > 1 and hits >= 0.9 * (len(present) - 1):
        exp = {lo + dt.timedelta(days=i * step)
               for i in range((hi - lo).days // step + 1)}
        return "every %d days" % step, exp
    return "daily", allspan


def audit(cur, table, today):
    cur.execute("""SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
                   WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s
                   ORDER BY ORDINAL_POSITION""", (table,))
    cols = cur.fetchall()
    names = [c for c, _ in cols]
    dcols = [c for c, d in cols
             if d in ("date", "datetime", "timestamp") and c not in LOAD_COLS]
    dcol = next((c for c in DATE_PREF if c in dcols), dcols[0] if dcols else None)
    r = {"table": table, "date_col": dcol, "columns": len(names)}
    if dcol is None:
        cur.execute("SELECT COUNT(*) FROM `%s`" % table)
        r.update(rows=cur.fetchone()[0], verdict="no content-date column")
        return r

    t0 = time.time()
    cur.execute("SELECT DATE(`%s`) d, COUNT(*) FROM `%s` GROUP BY d ORDER BY d"
                % (dcol, table))
    per = [(d, n) for d, n in cur.fetchall() if d is not None]
    r["scan_s"] = round(time.time() - t0, 1)
    r["rows"] = sum(n for _, n in per)
    if not per:
        r["verdict"] = "EMPTY"
        return r

    # Freshness comes from the posting clock, never from the content dates:
    # forecasts legitimately hold dates that have not happened yet.
    post = load = None
    if "posted_datetime" in names:
        cur.execute("SELECT MAX(posted_datetime) FROM `%s`" % table)
        post = cur.fetchone()[0]
    if "loaded_at" in names:
        cur.execute("SELECT MAX(loaded_at) FROM `%s`" % table)
        load = cur.fetchone()[0]
    r["last_posted"] = post and str(post)
    r["last_loaded"] = load and str(load)
    stale_from = post or load
    r["stale_days"] = (today - stale_from.date()).days if stale_from else None

    dates = [d for d, _ in per]
    r["first"], r["last"] = str(dates[0]), str(dates[-1])
    r["future_dates"] = sum(1 for d in dates if d > today)
    hist = [d for d in dates if d <= today]
    r["days_held"] = len(dates)

    if not hist:
        r["verdict"] = "forecast horizon only"
        return r

    # Two different "how late is it" questions. `stale_days` is about the
    # loader (has anything arrived?); `content_lag` is about the data (how far
    # behind today does the newest finished day sit?). A day-ahead product
    # posts tomorrow's prices today, so the two disagree by design.
    r["content_lag"] = (today - hist[-1]).days
    label, expected = cadence(hist)
    r["cadence"] = label
    missing = sorted(d for d in expected if d <= today and d not in set(hist))
    r["missing_days"] = len(missing)
    r["expected_days"] = len([d for d in expected if d <= today])
    r["coverage_pct"] = round(100.0 * (r["expected_days"] - len(missing))
                              / max(1, r["expected_days"]), 1)
    r["gaps"] = [(str(a), str(b)) for a, b in compress(missing)]
    r["gap_text"] = span_text(compress(missing))

    # A present-but-thin day is a partial load, which a date list cannot see.
    counts = [n for d, n in per if d <= today]
    med = statistics.median(counts)
    r["median_rows_per_day"] = med
    thin = sorted(d for d, n in per if d <= today and med > 4 and n < 0.25 * med)
    r["thin_days"] = len(thin)
    r["thin_text"] = span_text(compress(thin))

    # The tail matters more than the average: a table can be 99% covered and
    # still have stopped loading a week ago.
    r["missing_last_7"] = len([d for d in missing if (today - d).days <= 7])
    r["missing_last_30"] = len([d for d in missing if (today - d).days <= 30])
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--database", default=None)
    ap.add_argument("--like", default=None, help="only tables containing this")
    ap.add_argument("--json", default=None)
    ap.add_argument("--csv", default=None)
    a = ap.parse_args()

    import pymysql
    cfg = db_config(a.database)
    cn = pymysql.connect(host=cfg["host"], user=cfg["user"],
                         password=cfg["password"], database=cfg["database"],
                         port=cfg["port"])
    cur = cn.cursor()
    cur.execute("""SELECT TABLE_NAME FROM information_schema.TABLES
                   WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'
                   ORDER BY TABLE_NAME""")
    tables = [t for (t,) in cur.fetchall() if not a.like or a.like in t]
    today = dt.date.today()
    out = []
    for i, t in enumerate(tables, 1):
        try:
            r = audit(cur, t, today)
        except Exception as e:                             # one bad table must
            r = {"table": t, "verdict": "error: %s" % e}   # not end the audit
        out.append(r)
        print("[%3d/%d] %-54s %s" % (
            i, len(tables), t[:54],
            r.get("verdict") or "cov=%s%% held=%s missing=%s stale=%sd" % (
                r.get("coverage_pct"), r.get("days_held"),
                r.get("missing_days"), r.get("stale_days"))), flush=True)

    if a.json:
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump({"database": cfg["database"], "as_of": str(today),
                       "tables": out}, fh, indent=1, default=str)
        print("-> " + a.json)
    if a.csv:
        import csv as _csv
        keys = ["table", "date_col", "rows", "first", "last", "cadence",
                "expected_days", "days_held", "missing_days", "coverage_pct",
                "content_lag", "missing_last_7", "missing_last_30", "thin_days",
                "median_rows_per_day", "future_dates", "last_posted",
                "stale_days", "gap_text", "thin_text", "verdict"]
        with open(a.csv, "w", encoding="utf-8", newline="") as fh:
            w = _csv.DictWriter(fh, keys, extrasaction="ignore")
            w.writeheader()
            for r in out:
                w.writerow(r)
        print("-> " + a.csv)
    return 0


if __name__ == "__main__":
    sys.exit(main())
