#!/usr/bin/env python3
"""seed_data_product_tables.py — create + seed one stats_illustrator table per
ERCOT DATA product, loading a single content-date's rows.

Modeled on the existing example table `np3_560_cd_7d_load_fcast_by_fzn`
(posted_datetime injected from the archive posting + the report's own data
columns + loaded_at). Because each report's natural key differs (some keyed by
settlement point, bus, resource, etc.), this generic loader uses a surrogate
`id` primary key plus an index on the detected content-date column, rather than
the example's report-specific composite PK. Column types are inferred from the
CSV (numeric -> double, DST flag -> tinyint, date -> date, timestamp -> datetime,
else varchar/text).

For each emilId it:
  1. lists archive postings in a window around the target date (newest-first),
  2. downloads newest-first until a posting contains rows whose content-date ==
     the target date (the latest available view of that day),
  3. creates `<emil_stem>_<slug>` and inserts those rows.

Usage:
  py -3 seed_data_product_tables.py --date 2026-08-01 NP6-345-CD NP4-190-CD
  py -3 seed_data_product_tables.py --date 2026-08-01 --pilot
  py -3 seed_data_product_tables.py --date 2026-08-01 --all   # every DATA product (RTD excluded)
"""

import argparse
import io
import json
import os
import re
import sys
import time
import zipfile
from datetime import datetime, timedelta

import requests

import list_emil_products as L  # reuse auth + credential loading

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(L.PROJECT_ROOT, "Documents Database", "ERCOT.PUBAPI")
LATEST_JSON = os.path.join(OUT_DIR, "emil_products_latest.json")

# Cross-process lock so the nightly seed yields to a running backfill (both write
# the same tables and share the ERCOT rate limit). backfill_all_reports.py holds
# this file and refreshes its mtime while working; a lock older than
# LOCK_STALE_SECONDS means the backfill died and is ignored (self-healing).
LOCK_PATH = os.path.join(L.PROJECT_ROOT, "Documents Database", "STATS.ILLUSTRATOR",
                         "_backfill.lock")
LOCK_STALE_SECONDS = 1800   # a live backfill touches the lock well within this


def backfill_lock_active():
    """(active, info): True if a backfill holds a FRESH lock. A stale lock (mtime
    older than LOCK_STALE_SECONDS => backfill crashed) is treated as inactive."""
    try:
        if (time.time() - os.path.getmtime(LOCK_PATH)) > LOCK_STALE_SECONDS:
            return False, None
    except OSError:
        return False, None
    try:
        info = json.load(open(LOCK_PATH, encoding="utf-8"))
    except Exception:  # noqa: BLE001 — a half-written lock still counts as active
        info = {}
    return True, info

MAX_DOWNLOADS = 60        # safety cap on postings pulled per report
# High-freq: how many newest postings to ingest per run. A 15-minute report
# publishes 96 postings a day, and the nightly run fires after midnight, so
# covering all of the *previous* day needs 96 + (run time past midnight)/15.
# 120 postings = 30 hours, which covers a full previous day for any run that
# finishes by ~06:00. At a measured ~0.32 s/posting this costs roughly 4.5 min
# a night across the high-frequency products. The old value of 24 captured only
# the final 6 hours of each day — see _load_rolling for the other half of that.
HF_POSTINGS = 120

# 120 postings covers a day only for a CHRON product: 120 x 15 min = 30 h. An
# "Event - Per SCED Run" product posts ~289 times a day, so 120 postings reach
# back about 10 hours and those tables were ~70% complete EVERY night, which is
# what the coverage audit kept reporting as 58-66% on np6_322/323/327/328/332
# and np6_915.
#
# A FULL operating day of SCED runs. Measured on np6_322 (which has been at a
# 300 cap and so is not truncated): 288 runs on 2026-12-10, 289 on 12-12 and
# 294 on 12-11 -- SCED nominally fires every 5 minutes but ERCOT runs extra, so
# a cap of exactly 288 would clip the busy days.
#
# The cap counts postings back from the NEWEST, so it has to span the target day
# plus however late the run reaches this product. The nightly routine starts
# this step at 01:00 and the step itself takes ~2.5 h, so the reach needed is
# ~28 h, not 24. 420 postings = 35 h at a 5-minute cadence, which covers a full
# previous day for any run that starts before ~11:00 and still has room for a
# day with extra runs.
#
# There is no publication lag to work around: each posting carries exactly one
# SCED run and lands about 3 seconds after it (posted 00:00:23 for the 00:00:20
# run, measured on NP6-787-CD), so reach is the only thing that limits coverage.
SCED_POSTINGS = 420

# Per-EMIL override, applied before the frequency rule below. Empty by design:
# the six SCED products that used to be listed here at 300 now get a full day
# from _postings_cap() like every other SCED report. Add an entry only to hold
# a specific product BELOW its cadence, and say why.
HF_POSTINGS_BY_EMIL = {}


def _postings_cap(product):
    """How many of the newest postings to walk for a high-frequency product.

    Driven by the product's own posting frequency rather than a hand-kept list.
    The list is what went wrong before: HF_POSTINGS_BY_EMIL had to be extended
    by hand for each SCED report, so NP6-787-CD and NP6-788-CD sat at the
    15-minute default of 120 and held 42% of every day (120 of ~289 runs) for
    months, while the six products someone had remembered to add held 100%.
    A new "Per SCED Run" product now gets a full day without anyone editing
    anything.
    """
    emil = product.get("emilId") or ""
    if emil in HF_POSTINGS_BY_EMIL:
        return HF_POSTINGS_BY_EMIL[emil]
    freq = (product.get("generationFrequency") or "").lower()
    if "per sced run" in freq:
        return SCED_POSTINGS
    return HF_POSTINGS
LIST_PAGE = 1000
WINDOW_BEFORE = 8         # days before target to search (covers 7-day forecasts / DAM)
WINDOW_AFTER = 1          # days after target (covers next-morning actuals postings)

# RTD products are excluded entirely — never listed, created, or seeded (project
# decision: RTD data is out of scope). Excluded either by posting frequency
# ("Event - Per RTD Run") OR by an "RTD" token in the report name (e.g.
# NP6-970-CD "RTD Indicative LMPs", which posts on a 5-minute chron).
EXCLUDE_MARKERS = ("per rtd run",)
NAME_EXCLUDE_RE = re.compile(r"\brtd\b", re.IGNORECASE)

# Sub-hourly / high-frequency products spread a single operating day across many
# small postings. For these we scan the window and ACCUMULATE the target-date
# rows across every posting (deduping identical rows, newest posting wins),
# rather than trusting one posting to hold the whole day. Normal-cadence reports
# stop at the first posting that already contains the full day.
HIGHFREQ_MARKERS = ("5 minute", "15 minute", "per sced run")

# Hand-curated products the generic seeder must NOT touch — they have a bespoke
# table + a dedicated loader (NP3-560-CD is owned by backfill_report_archive.py,
# table np3_560_cd_7d_load_fcast_by_fzn). Skipped even with --reseed-existing so
# the nightly run never recreates a generically-named duplicate.
CURATED_SKIP = {"NP3-560-CD"}

# Retired products: the table was dropped and is deliberately not rebuilt, so the
# seeder must never list, create or seed them again. NP6-787-CD (LMPs by Electrical
# Bus) was retired 2026-12-19 after bad sectors on the old USB drive destroyed its
# 10.8 GB tablespace; the data is not being backfilled. Its sibling NP6-788-CD
# (resource nodes / load zones) is unaffected and still seeded.
RETIRED = {"NP6-787-CD"}

# Discontinued upstream: ERCOT removed the product, so no new posting will ever
# arrive -- but the table and the history it already holds stay queryable. This
# is NOT `RETIRED`, which means the table was dropped and is deliberately not
# rebuilt. Here the table exists, holds real data, and is simply frozen.
#
# Both members were removed by PR447-03 (Real-Time Co-optimization). Under RTC
# ancillary services are co-optimized with energy in SCED every five minutes, so
# the Supplemental AS Market that NP3-990-EX disclosed no longer exists, and
# DAM-only AS offer totals no longer describe how AS are procured. ERCOT's own
# catalogue entry for each ends: "Report removed with PR447-03 RTC. Link to
# remain available until postings have expired."
#
# Confirmed in the rows, not just the catalogue. NP4-179-CD's final posting is
# 2025-12-04 12:34, carrying delivery day 2025-12-05 -- the last pre-RTC DAM.
# NP3-990-EX's is 2026-01-26 05:23, carrying delivery day 2025-11-27, a 60-day
# lag that kept trailing after go-live until the source dried up. Both products
# carry lastUpdated 2025-12-05, which is RTC go-live.
#
# Why the set has to exist: without it the nightly `--latest --delayed` pass
# re-downloads those same two final postings and rewrites the same rows every
# night, for good, and every gap scan reports them as a year-stale hole that no
# repair can ever close. The value is the last content day held, so the skip
# line says what is in the table rather than only what is missing.
DISCONTINUED = {
    "NP3-990-EX": "2025-11-27",
    "NP4-179-CD": "2025-12-05",
}

# A hand-picked pilot: once-daily / day-ahead posted reports (cheap to seed).
PILOT = ["NP6-345-CD", "NP6-346-CD", "NP4-190-CD",
         "NP4-523-CD", "NP4-33-CD", "NP4-188-CD"]

# The "delayed set": reports the --date (yesterday) path can't satisfy — content
# published on a delay (60-day / 2-day / 3-day disclosures, corrections), posted
# as-needed, or whose date column the daily loader can't detect. These are
# skipped by the --date pass (so it doesn't waste downloads failing on them) and
# refreshed instead by a dedicated nightly `--latest --delayed` pass, which loads
# each report's most recent available posting. Keep in sync with the checklist:
# any product that only builds via --latest belongs here.
#
# NP3-990-EX and NP4-179-CD are deliberately still listed although they are also
# in DISCONTINUED. Membership is what makes the nightly `--latest --delayed` pass
# print their `discontinued` line, so the log says every night why two of its reports
# load nothing. Drop them from here and the skip goes silent instead.
DELAYED = [
    "NP1-301", "NP1-302", "NP3-257-EX", "NP3-765-CD", "NP3-906-EX", "NP3-907-EX",
    "NP3-908-ER", "NP3-909-ER", "NP3-910-ER", "NP3-911-ER", "NP3-914-EX",
    "NP3-915-EX", "NP3-916-EX", "NP3-965-ER", "NP3-966-ER", "NP3-987-EX",
    "NP3-990-EX", "NP3-991-EX", "NP4-159-CD", "NP4-179-CD", "NP4-196-M",
    "NP4-197-M", "NP4-215-CD", "NP4-231-CD", "NP4-791-CD", "NP5-108-CD",
    "NP5-754-CD", "NP6-625-CD", "NP6-626-CD", "NP6-86-CD",
]

# The "late set": once-daily reports whose posting for content day D does not
# land until the MORNING of D+1, after the 01:00 routine has already asked for
# day D and gone home. Nothing is wrong with the loader when it comes back
# empty-handed for these — the file does not exist yet.
#
# NP6-344/345/346 (Actual System Load by study area / weather zone / forecast
# zone) post at 05:50 on D+1: verified in the catalogue (lastPostDatetime
# 2026-12-20T05:50:00) and in the tables themselves, where posted_datetime
# 2026-12-20 05:50 carries operday 2026-12-19. They are the only products in
# the whole catalogue that straddle the run this way.
#
# History: from 2026-11-08 the --date pass printed `date-not-found` for all
# three and exited 0, so the routine wrote "-> OK" over three dead tables for
# eighteen days (see the exit-code note in the skill). Making barren statuses
# exit 1 on 2026-11-26 fixed the blind spot but then reported FAIL every single
# night for a race that is expected and already handled: step 4's `--auto` heal
# pass loads day D from the D+1 posting on the following night, and has done so
# without a miss since 2026-10-15. A nightly FAIL that is always benign trains
# you to ignore the summary, which is how the first eighteen days happened.
#
# So: skip, but only while the posting is genuinely not due yet (see
# `_late_publish_due`). Once it is due a miss is real and still fails. Membership
# is a judgement about ERCOT's schedule; the clock time is not hand-kept — it is
# read back from the catalogue so a change at ERCOT needs no edit here.
LATE_PUBLISH = {"NP6-344-CD", "NP6-345-CD", "NP6-346-CD"}

# Fallback publish time if the catalogue carries no usable lastPostDatetime.
# Deliberately later than the observed 05:50 so an unknown clock errs toward
# skipping (heal pass covers it) over a false failure.
LATE_PUBLISH_FALLBACK = "06:00"

# Statuses that mean "we chose not to fetch this", as opposed to "we fetched and
# got nothing". Only the second kind can fail a pass, and only these count as
# having attempted no load — see the exit-code block at the end of main().
DELIBERATE_SKIPS = frozenset({
    "delayed-skip", "late-skip", "exists-skip", "curated-skip",
    "rtd-excluded", "retired", "discontinued",
})

DATE_HEADER_HINTS = ("deliverydate", "operday", "operatingday", "operatingdate",
                     "operatingdatetime", "businessdate", "tradedate", "date")
HOUR_HEADER_HINTS = ("hourending", "hourbeginning", "deliveryhour", "hour",
                     "intervalending", "interval")


# --- Auth (auto-refreshing, same pattern as backfill_report_archive) ---------

class Auth:
    def __init__(self, user, pwd, key, ttl=2900):
        self.user, self.pwd, self.key, self.ttl = user, pwd, key, ttl
        self._token, self._acquired = None, 0.0

    def refresh(self):
        self._token = L.get_id_token(self.user, self.pwd)
        self._acquired = time.time()

    @property
    def headers(self):
        if self._token is None or (time.time() - self._acquired) > self.ttl:
            self.refresh()
        return {"Authorization": f"Bearer {self._token}",
                "Ocp-Apim-Subscription-Key": self.key}


# --- HTTP with retry / rate-limit handling -----------------------------------

def _retry_wait(resp, attempt):
    ra = resp.headers.get("Retry-After")
    if ra and ra.isdigit():
        return int(ra) + 1
    m = re.search(r"try again in (\d+)\s*second", resp.text, re.IGNORECASE)
    if m:
        return int(m.group(1)) + 1
    return min(60, 2 ** attempt)


def _get(url, auth, params, retries=8):
    for attempt in range(1, retries + 1):
        r = requests.get(url, headers=auth.headers, params=params, timeout=90)
        if r.status_code == 200:
            return r
        if r.status_code == 401 and attempt < retries:
            auth.refresh()
            continue
        if r.status_code in (429, 500, 502, 503) and attempt < retries:
            time.sleep(_retry_wait(r, attempt))
            continue
        raise RuntimeError(f"{url} -> {r.status_code}: {r.text[:200]}")
    return r


def list_archives(auth, emil, dfrom, dto):
    """Return [(docId, postDatetime)] newest-first in [dfrom, dto]."""
    url = f"{L.REPORTS_URL}/archive/{emil.lower()}"
    out = []
    r = _get(url, auth, {"postDatetimeFrom": dfrom + "T00:00:00",
                         "postDatetimeTo": dto + "T23:59:59", "size": LIST_PAGE})
    for a in r.json().get("archives", []):
        out.append((a["docId"], a["postDatetime"].replace("T", " ").split(".")[0]))
    # ERCOT returns these newest-first today, but nothing in the contract says
    # it must. Every caller takes the first N as "the most recent N", so make
    # that true by construction rather than by luck.
    out.sort(key=lambda p: p[1], reverse=True)
    # The listing is a single page, so a window wider than LIST_PAGE postings is
    # truncated BY THE SERVER, before this sort can see it -- survivable only
    # because ERCOT returns newest-first, so the oldest end is what gets
    # dropped. A 4-day SCED window hits this every night (measured 2026-12-13:
    # exactly 1000 returned), which is why there is no warning here: it would
    # fire for every high-frequency product on every run. The caller checks the
    # thing that actually matters -- whether what came back reaches the start of
    # the day it is seeding.
    return out


# ── Multi-report products ────────────────────────────────────────────────────
# An EMIL id is not a table. Some products post SEVERAL distinct reports under
# one id, and download_csv() returns only the FIRST .csv member of the zip:
#
#   NP3-911-ER  2-Day DAM AS Reports     27 CSVs/posting: aggregated DAM AS
#                                        offers, cleared AS and self-arranged AS,
#                                        each x 9 services. ~34k rows/day.
#   NP3-906-EX  2-Day SCED AS Disclosure  9 CSVs/posting: aggregated SCED AS
#                                        offers per service. ~280k rows/day.
#   NP4-197-M   RTM Price Corrections    one member per posting, but a different
#                                        correction type each time (SPLMP, EBLMP,
#                                        SOGLMP, SOGPrice, SPP, ShadowPrice,
#                                        MCPC_SCED, MCPC_SPP).
#
# Two ways this bit. NP3-911-ER's first member is `2d_Agg_DAM_AS_Offers_NSPNM`,
# which is empty EVERY day -- Non-Spin Non-Modeled is rarely offered -- so the
# loader read an empty report, paged back to an older posting, and then collided
# with the table it had built from a different member ("Unknown column"). It and
# NP4-197-M had loaded nothing since early September. NP3-906-EX is the quiet
# version and far easier to miss: its first member always has data, so nothing
# ever errored -- it simply loaded 45k of each day's ~280k rows and discarded the
# other eight services.
#
# The value is how many postings to walk per run, and the two cases want opposite
# breadth. NP3-911-ER and NP3-906-EX are 1: one posting is a whole day of every
# member. NP4-197-M needs several, because each posting is a different report --
# but only a few: its postings are large (one EBLMP file is ~115k rows) and it
# has a backlog of historical corrections, so walking 25 a night added ~40
# minutes to the routine. At 5, with postings already held skipped, the backlog
# drains over a few weeks and a quiet night costs seconds.
# emil -> how many of the newest postings to scan per run. A multi-member
# product posts each layout as its own zip, so one posting is never the whole
# report and "keep the newest posting" silently drops the others.
#
# NP4-196-M (DAM Price Corrections) was missing from this map until 2026-11-28.
# It posts three layouts -- DAM_EBLMP, DAM_SPP and DAM_MCPC -- and the delayed
# pass kept whichever was newest, which was EBLMP in both correction events on
# record (2025-12-08 and 2026-11-18). The SPP and ancillary-service MCPC
# corrections were never stored at all. 8 covers a whole correction burst: the
# 2026-11-18 event ran to 7 postings.
MULTI_MEMBER = {"NP3-911-ER": 1, "NP3-906-EX": 1, "NP4-197-M": 5, "NP4-196-M": 8}


def member_slug(member):
    """Table suffix for one zip member: the report's own name, minus ERCOT's CDR
    wrapper and the date stamps.

      2d_Cleared_DAM_AS_ECRSS-24-NOV-26.csv                -> 2d_cleared_dam_as_ecrss
      cdr.00013045.0...0.20260901.143905.pricecorrection_RTM_EBLMP_20260901_to_20260901_NP4197.csv
                                                           -> pricecorrection_rtm_eblmp
    """
    base = re.sub(r"\.csv$", "", os.path.basename(member), flags=re.I)
    m = re.match(r"^cdr\.[0-9.]+\.(.+)$", base, flags=re.I)
    if m:
        base = m.group(1)
    base = re.sub(r"_\d{8}_to_\d{8}(_NP[0-9A-Za-z]+)?$", "", base)
    base = re.sub(r"[-_]\d{1,2}[-_][A-Za-z]{3}[-_]\d{2,4}$", "", base)
    base = re.sub(r"_\d{8}$", "", base)
    return _snake(base)[:48].rstrip("_")


def download_members(auth, emil, doc_id):
    """Every .csv member of one archive posting, as [(member_name, text)]."""
    url = f"{L.REPORTS_URL}/archive/{emil.lower()}"
    r = _get(url, auth, {"download": doc_id})
    if r.content[:2] != b"PK":
        return []
    z = zipfile.ZipFile(io.BytesIO(r.content))
    return [(n, z.read(n).decode("utf-8", "replace"))
            for n in z.namelist() if n.lower().endswith(".csv")]


def download_csv(auth, emil, doc_id):
    url = f"{L.REPORTS_URL}/archive/{emil.lower()}"
    r = _get(url, auth, {"download": doc_id})
    if r.content[:2] != b"PK":
        return None
    z = zipfile.ZipFile(io.BytesIO(r.content))
    name = next((n for n in z.namelist() if n.lower().endswith(".csv")),
                z.namelist()[0])
    return z.read(name).decode("utf-8", "replace")


# --- CSV typing / content-date detection -------------------------------------

def _parse_date(v):
    v = (v or "").strip()
    for fmt in ("%m/%d/%Y", "%m/%d/%Y %H:%M:%S", "%m/%d/%Y %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(v.split("T")[0] if "T" in v and fmt == "%Y-%m-%d"
                                     else v, fmt).date()
        except ValueError:
            continue
    return None


def _is_float(v):
    v = (v or "").strip()
    if v == "":
        return True  # empty is null, doesn't disqualify a numeric column
    try:
        float(v)
        return True
    except ValueError:
        return False


def _snake(name):
    s = re.sub(r"[^0-9a-zA-Z]+", "_", name).strip("_").lower()
    return re.sub(r"_+", "_", s) or "col"


def detect_date_column(header, rows, target):
    """Return the header name whose values include `target` (a date), preferring
    hinted date headers. Returns None if no column matches the target date."""
    def matches(col_idx):
        return any(_parse_date(r[col_idx]) == target for r in rows if col_idx < len(r))
    hinted = [i for i, h in enumerate(header) if _snake(h).replace("_", "") in
              [x.replace("_", "") for x in DATE_HEADER_HINTS]]
    for i in hinted:
        if matches(i):
            return i
    for i, h in enumerate(header):  # fallback: any header containing date/day
        if ("date" in h.lower() or "day" in h.lower()) and matches(i):
            return i
    return None


def detect_any_date_column(header, rows):
    """Return the index of the column that carries a date, WITHOUT requiring a
    specific target — used for high-frequency reports whose date lives in an
    interval/timestamp column (e.g. INTERVAL_ENDING = "08/28/2026 16:45").
    Prefers hinted headers, then interval/timestamp/date/day-named columns, then
    any column whose values mostly parse as dates. Returns None if none do."""
    def parses(idx):
        vals = [r[idx] for r in rows if idx < len(r) and (r[idx] or "").strip() != ""]
        return bool(vals) and sum(1 for v in vals if _parse_date(v)) >= max(1, len(vals) // 2)
    hinted = [i for i, h in enumerate(header) if _snake(h).replace("_", "") in
              [x.replace("_", "") for x in DATE_HEADER_HINTS]]
    for i in hinted:
        if parses(i):
            return i
    for i, h in enumerate(header):
        low = h.lower()
        if any(k in low for k in ("interval", "timestamp", "date", "day", "time")) and parses(i):
            return i
    for i in range(len(header)):
        if parses(i):
            return i
    return None


def infer_types(header, rows):
    """Return list of ('col_snake', sql_type, kind) for each CSV column."""
    types = []
    for i, h in enumerate(header):
        col = _snake(h)
        vals = [r[i] for r in rows if i < len(r) and (r[i] or "").strip() != ""]
        low = h.lower()
        if "dst" in low:
            types.append((col, "tinyint(1) NOT NULL DEFAULT '0'", "dst"))
        elif any(hint in low.replace(" ", "") for hint in HOUR_HEADER_HINTS):
            types.append((col, "varchar(16)", "str"))
        elif vals and all(_is_float(v) for v in vals):
            types.append((col, "double DEFAULT NULL", "num"))
        else:
            width = max((len(v) for v in vals), default=16)
            sql = "text" if width > 255 else f"varchar({max(16, min(255, width + 16))})"
            types.append((col, sql + " DEFAULT NULL", "str"))
    return types


def coerce(kind, v):
    v = (v or "").strip()
    if kind == "dst":
        return 1 if v.upper() in ("Y", "1", "TRUE") else 0
    if v == "":
        return None
    if kind == "num":
        try:
            return float(v)
        except ValueError:
            return None
    return v


# --- DB ----------------------------------------------------------------------

def db_config(database=None):
    """Local MySQL settings for every process in this project.

    `Database Codes/ercot_api/db_config.json` is the single source of truth; the
    STATS_DB_* environment variables are only fallbacks for a missing file or
    key. Pass `database` to target another schema listed under "databases"
    (e.g. "gallery") instead of the default one."""
    cfg = {
        "host": os.environ.get("STATS_DB_HOST", "127.0.0.1"),
        "user": os.environ.get("STATS_DB_USER", "root"),
        "password": os.environ.get("STATS_DB_PASSWORD", ""),
        "database": os.environ.get("STATS_DB_NAME", "stats_illustrator"),
        "port": int(os.environ.get("STATS_DB_PORT", "3306")),
    }
    path = os.path.join(HERE, "db_config.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            cfg.update(json.load(fh))
    cfg["port"] = int(cfg["port"])
    if database:
        known = cfg.get("databases") or [cfg["database"]]
        if database not in known:
            raise ValueError(f"unknown database {database!r}; db_config.json lists {known}")
        cfg["database"] = database
    return cfg


def table_name(emil, name):
    stem = emil.lower().replace("-", "_")
    slug = _snake(name)[:40].rstrip("_")
    return f"{stem}_{slug}" if slug else stem


# --- Per-report seed ---------------------------------------------------------

def _create_and_load(conn, tbl, col_defs, content_date_col, insert_names,
                     rows_values, delete_dates, delete_posts=None):
    """Create `tbl` (if needed) and idempotently load rows_values, first clearing
    whatever this batch is about to replace. col_defs is [(col, sql_type)] for the
    report columns between posted_datetime and loaded_at; content_date_col is the
    DATE column to index on; insert_names are the insert column order.

    Clearing happens one of two ways:
      delete_posts  — replace exactly the postings in this batch, leaving every
                      other posting for the same day untouched. Required for
                      sub-hourly reports, where one day is assembled from 96
                      separate postings across many runs.
      delete_dates  — replace whole content-dates. Right for once-daily reports,
                      where a posting *is* the day and a later one supersedes it.
    """
    cols_sql = ",\n  ".join(f"`{c}` {t}" for c, t in col_defs)
    ddl = (
        f"CREATE TABLE IF NOT EXISTS `{tbl}` (\n"
        f"  `id` bigint NOT NULL AUTO_INCREMENT,\n"
        f"  `posted_datetime` datetime NOT NULL,\n"
        f"  {cols_sql},\n"
        f"  `loaded_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,\n"
        f"  PRIMARY KEY (`id`),\n"
        f"  KEY `idx_content_date` (`{content_date_col}`),\n"
        f"  KEY `idx_posted` (`posted_datetime`)\n"
        f") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci")
    placeholders = ",".join(["%s"] * len(insert_names))
    insert = (f"INSERT INTO `{tbl}` (" + ",".join(f"`{c}`" for c in insert_names) +
              f") VALUES ({placeholders})")
    with conn.cursor() as cur:
        cur.execute(ddl)
        if delete_posts:
            ph = ",".join(["%s"] * len(delete_posts))
            cur.execute(f"DELETE FROM `{tbl}` WHERE `posted_datetime` IN ({ph})",
                        list(delete_posts))
        elif delete_dates:
            ph = ",".join(["%s"] * len(delete_dates))
            cur.execute(f"DELETE FROM `{tbl}` WHERE `{content_date_col}` IN ({ph})",
                        list(delete_dates))
        cur.executemany(insert, rows_values)
    conn.commit()


def _seed_daily(auth, conn, emil, name, target):
    """Once-daily / hourly / event reports: one posting holds the whole content
    day. Pull the newest posting containing `target`, key the table on that DATE
    column, and reload just that content-date (idempotent)."""
    import csv as _csv
    tgt_date = datetime.strptime(target, "%Y-%m-%d").date()
    dfrom = (tgt_date - timedelta(days=WINDOW_BEFORE)).strftime("%Y-%m-%d")
    dto = (tgt_date + timedelta(days=WINDOW_AFTER)).strftime("%Y-%m-%d")

    archives = list_archives(auth, emil, dfrom, dto)
    if not archives:
        return {"emil": emil, "status": "no-archives", "rows": 0, "table": None}

    header = date_col = posted = None
    date_rows = None
    for n, (doc_id, post_dt) in enumerate(archives, 1):
        if n > MAX_DOWNLOADS:
            return {"emil": emil, "status": f"cap-{MAX_DOWNLOADS}-no-match",
                    "rows": 0, "table": None}
        try:
            text = download_csv(auth, emil, doc_id)
        except Exception:
            # A single corrupt/unavailable ERCOT archive posting (e.g. a 400 on
            # download) must not abort the whole report — skip it and keep paging.
            continue
        if not text:
            continue
        allrows = list(_csv.reader(io.StringIO(text)))
        if len(allrows) < 2:
            continue
        hdr, body = allrows[0], allrows[1:]
        dci = detect_date_column(hdr, body, tgt_date)
        if dci is None:
            continue
        matched = [r for r in body if dci < len(r) and _parse_date(r[dci]) == tgt_date]
        if matched:
            header, date_rows, date_col, posted = hdr, matched, dci, post_dt
            break

    if not date_rows:
        return {"emil": emil, "status": "date-not-found", "rows": 0, "table": None}

    types = infer_types(header, date_rows)
    date_col_snake = types[date_col][0]
    col_defs = [(c, "date NOT NULL" if idx == date_col else t)
                for idx, (c, t, _) in enumerate(types)]
    insert_names = ["posted_datetime"] + [c for c, _, _ in types]

    def build(r):
        vals = [posted]
        for idx, (_c, _t, kind) in enumerate(types):
            raw = r[idx] if idx < len(r) else ""
            if idx == date_col:
                d = _parse_date(raw)
                vals.append(d.strftime("%Y-%m-%d") if d else target)
            else:
                vals.append(coerce(kind, raw))
        return vals

    tbl = table_name(emil, name)
    _create_and_load(conn, tbl, col_defs, date_col_snake, insert_names,
                     [build(r) for r in date_rows], [target])
    return {"emil": emil, "status": "ok", "rows": len(date_rows),
            "table": tbl, "posted": posted}


def _seed_highfreq(auth, conn, emil, name, target, postings_cap=None):
    """Sub-hourly reports (5/15-min, per-SCED) post a tiny slice every few
    minutes. We ingest the newest HF_POSTINGS postings (or this product's own
    cap from HF_POSTINGS_BY_EMIL) — sized to span a whole operating day — keep every column verbatim (the interval timestamp is
    preserved as text so sub-hour resolution survives), and add a derived
    `content_date` DATE for indexing.

    Replaces only the postings it just fetched, so intervals already stored for
    the same day survive. Replacing by content-date instead would delete them:
    a run straddling midnight writes two dates, and the next night's run would
    clear whatever the previous one had stored for the later of the two."""
    import csv as _csv
    tgt_date = datetime.strptime(target, "%Y-%m-%d").date()
    # Two days back, so the posting reach is bounded by the cap and not by a
    # listing window that happens to be shorter than it.
    dfrom = (tgt_date - timedelta(days=2)).strftime("%Y-%m-%d")
    # End the window one day after the TARGET, not at today+1. Every posting a
    # target day needs lands within seconds of its own SCED run, so nothing
    # useful is posted after the target day, and pinning the end to "now" had
    # two costs. A historical target could not be reached at all: the cap counts
    # postings back from the newest in the window, so seeding 2026-10-01 walked
    # the last 420 postings of TODAY and stored nothing for October. And on a
    # SCED product the window grew to whatever "now" was, pushing the listing
    # past its single 1000-row page. Capped at today+1 so the nightly
    # target-is-yesterday case is unchanged.
    dto_date = min(tgt_date + timedelta(days=1),
                   datetime.now().date() + timedelta(days=1))
    dto = dto_date.strftime("%Y-%m-%d")

    archives = list_archives(auth, emil, dfrom, dto)
    # The cap counts back from the NEWEST posting, so the newest posting has to
    # be the END OF THE TARGET DAY, or the reach is spent on days after it.
    # Measured 2026-12-13: reseeding 2026-12-12 anchored on a 2026-12-13 22:30
    # posting, so 420 postings reached back only to 2026-12-12 11:30 and the
    # table came out at 185 of 289 runs -- better than the 120 it held, and
    # still wrong. Postings land within seconds of their own interval, so
    # nothing posted after the target day can hold target-day data; the slack
    # is for a report whose last interval spills past midnight.
    cutoff = f"{(tgt_date + timedelta(days=1)).isoformat()} 06:00:00"
    archives = [a for a in archives if a[1] <= cutoff]
    if not archives:
        return {"emil": emil, "status": "no-archives", "rows": 0, "table": None}
    # Does what came back actually reach the start of the target day? If the
    # oldest posting in reach is already inside the target day, the cap or the
    # listing page cut the day short and this run cannot fill it, however many
    # rows it reports. Worth one line, because the failure is otherwise
    # invisible: the table just stays quietly partial.
    cap = postings_cap or HF_POSTINGS_BY_EMIL.get(emil, HF_POSTINGS)
    reach = archives[:cap][-1][1]
    if reach > f"{tgt_date.isoformat()} 00:00:00":
        print(f"    NOTE {emil}: reach starts {reach}, inside {tgt_date} -- "
              f"a cap of {cap} does not span this day")

    header = date_col = None
    collected = []          # [(posted_datetime, row)]
    seen = set()
    for n, (doc_id, post_dt) in enumerate(archives, 1):
        if n > cap:
            break
        try:
            text = download_csv(auth, emil, doc_id)
        except Exception:
            # A single corrupt/unavailable ERCOT archive posting (e.g. a 400 on
            # download) must not abort the whole report — skip it and keep paging.
            continue
        if not text:
            continue
        allrows = list(_csv.reader(io.StringIO(text)))
        if len(allrows) < 2:
            continue
        hdr, body = allrows[0], allrows[1:]
        if header is None:
            header, date_col = hdr, detect_any_date_column(hdr, body)
        for r in body:
            key = tuple(r)
            if key in seen:
                continue
            seen.add(key)
            collected.append((post_dt, r))

    if not collected:
        return {"emil": emil, "status": "empty", "rows": 0, "table": None}

    return _load_rolling(conn, emil, name, header, date_col, collected,
                         by_posting=True)


def _load_rolling(conn, emil, name, header, date_col, collected, by_posting=False,
                  tbl_override=None):
    """Shared tail for the rolling / latest loaders: keep every CSV column
    verbatim (any interval timestamp is preserved as text, not collapsed to a
    DATE) and add a derived `content_date` DATE for indexing. `collected` is
    [(post_dt, row)].

    by_posting=True replaces only the postings in this batch — the sub-hourly
    case, where a day is built from 96 postings gathered over many runs and
    clearing the whole date would throw away everything already collected.
    by_posting=False replaces the content-dates present, which is what a
    once-daily or superseding report wants. Either way the load is idempotent."""
    types = infer_types(header, [r for _pd, r in collected])
    if date_col is not None:
        c, _t, _k = types[date_col]
        types[date_col] = (c, "varchar(32) DEFAULT NULL", "str")
    col_defs = [(c, t) for c, t, _ in types] + [("content_date", "date NOT NULL")]
    insert_names = ["posted_datetime"] + [c for c, _, _ in types] + ["content_date"]

    def content_date(r, post_dt):
        if date_col is not None and date_col < len(r):
            d = _parse_date(r[date_col])
            if d:
                return d.strftime("%Y-%m-%d")
        return post_dt.split(" ")[0]

    def build(post_dt, r):
        vals = [post_dt]
        for idx, (_c, _t, kind) in enumerate(types):
            raw = r[idx] if idx < len(r) else ""
            vals.append(coerce(kind, raw))
        vals.append(content_date(r, post_dt))
        return vals

    rows_values = [build(pd, r) for pd, r in collected]
    loaded_dates = sorted({v[-1] for v in rows_values})
    loaded_posts = sorted({pd for pd, _r in collected}) if by_posting else None
    tbl = tbl_override or table_name(emil, name)
    _create_and_load(conn, tbl, col_defs, "content_date", insert_names,
                     rows_values, None if loaded_posts else loaded_dates,
                     delete_posts=loaded_posts)
    return {"emil": emil, "status": "ok", "rows": len(collected),
            "table": tbl, "posted": collected[0][0]}


def _seed_latest(auth, conn, emil, name, last_post=None, lookback_days=45):
    """Create + load from the single newest available posting, whatever content-
    date it carries. For reports posted on a delay (60-day/2-day/3-day
    disclosures) or as-needed, where chasing a fixed target date fails —
    'most recent available data'. Scans postDatetime newest-first and loads the
    first non-empty posting. The window is anchored on the catalog's
    lastPostDatetime so dormant reports (last posted months ago) still resolve."""
    import csv as _csv
    today = datetime.now().date()
    ref = today
    if last_post:
        try:
            ref = min(today, datetime.strptime(last_post[:10], "%Y-%m-%d").date())
        except ValueError:
            pass
    dfrom = (ref - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
    dto = (ref + timedelta(days=1)).strftime("%Y-%m-%d")
    archives = list_archives(auth, emil, dfrom, dto)
    if not archives:
        return {"emil": emil, "status": "no-archives", "rows": 0, "table": None}

    for n, (doc_id, post_dt) in enumerate(archives, 1):
        if n > MAX_DOWNLOADS:
            return {"emil": emil, "status": f"cap-{MAX_DOWNLOADS}-empty",
                    "rows": 0, "table": None}
        try:
            text = download_csv(auth, emil, doc_id)
        except Exception:
            # A single corrupt/unavailable ERCOT archive posting (e.g. a 400 on
            # download) must not abort the whole report — skip it and keep paging.
            continue
        if not text:
            continue
        allrows = list(_csv.reader(io.StringIO(text)))
        if len(allrows) < 2:
            continue
        header, body = allrows[0], allrows[1:]
        date_col = detect_any_date_column(header, body)
        return _load_rolling(conn, emil, name, header, date_col,
                             [(post_dt, r) for r in body])

    return {"emil": emil, "status": "empty", "rows": 0, "table": None}


def resolve_layout_table(conn, tbl, cols):
    """One table per member LAYOUT, not per member name.

    ERCOT reuses a report's file name across column changes -- NP4-197-M's
    EBLMP file grew from (electricalbus, lmporiginal, lmpcorrected) to
    (electricalbus, cappedlmporiginal, uncappedlmporiginal, ...) -- so the member
    name alone is not a table identity, and loading an older posting into the
    newer table fails with "Unknown column". Returns `tbl` when it is absent or
    its columns match this CSV, otherwise the first `tbl_v2`, `tbl_v3`, ... that
    does. None means too many variants: the caller skips the member rather than
    failing the whole product."""
    want = set(cols)
    for n in range(1, 10):
        cand = tbl if n == 1 else f"{tbl}_v{n}"
        with conn.cursor() as cur:
            cur.execute("SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema=DATABASE() AND table_name=%s", (cand,))
            have = {r[0] for r in cur.fetchall()}
        if not have:
            return cand
        if have - {"id", "posted_datetime", "content_date", "loaded_at"} == want:
            return cand
    return None


def _seed_latest_multi(auth, conn, emil, name, last_post=None, lookback_days=45,
                       max_postings=1):
    """Latest posting of a multi-report product: load EVERY member that carries
    data, each into its own table named after the member. An empty member is
    skipped rather than taken for an empty posting -- guessing which single
    member was "the" report is what broke NP3-911-ER and NP4-197-M."""
    import csv as _csv
    today = datetime.now().date()
    ref = today
    if last_post:
        try:
            ref = min(today, datetime.strptime(last_post[:10], "%Y-%m-%d").date())
        except ValueError:
            pass
    dfrom = (ref - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
    dto = (ref + timedelta(days=1)).strftime("%Y-%m-%d")
    archives = list_archives(auth, emil, dfrom, dto)
    if not archives:
        return {"emil": emil, "status": "no-archives", "rows": 0, "table": None}

    stem = emil.lower().replace("-", "_")

    # Postings this product has already ingested. Without this, NP4-197-M walks
    # its 25-posting budget from scratch every night -- around 100k rows a
    # posting for a report that has not been published since 2026-09-01. The
    # catch-up is a one-off; the nightly should only fetch what is new.
    with conn.cursor() as cur:
        cur.execute("SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema=DATABASE() AND table_name LIKE %s", (f"{stem}%",))
        own_tables = [r[0] for r in cur.fetchall()]
    seen_posts = set()
    for t in own_tables:
        try:
            with conn.cursor() as cur:
                cur.execute(f"SELECT DISTINCT `posted_datetime` FROM `{t}`")
                seen_posts |= {str(r[0]) for r in cur.fetchall()}
        except Exception:
            pass                          # a table without the column: ignore it

    loaded, rows_total, empty = [], 0, 0
    postings_done = skipped_layouts = already = 0
    for n, (doc_id, post_dt) in enumerate(archives, 1):
        if n > MAX_DOWNLOADS or postings_done >= max_postings:
            break
        if str(post_dt) in seen_posts:
            already += 1
            continue
        try:
            members = download_members(auth, emil, doc_id)
        except Exception:
            continue                      # a corrupt posting must not abort the report
        for mname, text in members:
            allrows = list(_csv.reader(io.StringIO(text)))
            if len(allrows) < 2:
                empty += 1
                continue
            header, body = allrows[0], allrows[1:]
            slug = member_slug(mname)
            base = f"{stem}_{slug}" if slug else stem
            cols = [c for c, _t, _k in infer_types(header, body)]
            tbl = resolve_layout_table(conn, base, cols)
            if tbl is None:
                skipped_layouts += 1
                continue
            date_col = detect_any_date_column(header, body)
            res = _load_rolling(conn, emil, name, header, date_col,
                                [(post_dt, r) for r in body], tbl_override=tbl)
            loaded.append(res["table"])
            rows_total += res["rows"]
        if loaded:
            postings_done += 1            # a posting that yielded data counts
    if not loaded:
        if already:
            return {"emil": emil, "status": "ok", "rows": 0,
                    "table": f"up to date, {already} posting(s) already held"}
        return {"emil": emil, "status": "empty", "rows": 0, "table": None}
    return {"emil": emil, "status": "ok", "rows": rows_total,
            "table": f"{len(set(loaded))} table(s) from {postings_done} posting(s)"
                     + (f", {empty} empty member(s)" if empty else "")
                     + (f", {skipped_layouts} layout(s) skipped" if skipped_layouts else "")
                     + (f", {already} already held" if already else "")}


def seed_one(auth, conn, emil, name, target, high_freq=False, postings_cap=None):
    if high_freq:
        return _seed_highfreq(auth, conn, emil, name, target,
                              postings_cap=postings_cap)
    return _seed_daily(auth, conn, emil, name, target)


# --- Main --------------------------------------------------------------------

def load_catalog():
    with open(LATEST_JSON, encoding="utf-8") as f:
        doc = json.load(f)
    return {p["emilId"]: p for p in doc["products"] if p.get("contentType") == "DATA"}


def existing_stems(conn):
    """Table-name stems already present, so --all won't duplicate a built table
    (e.g. the curated np3_560_cd_7d_load_fcast_by_fzn)."""
    with conn.cursor() as cur:
        cur.execute("SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema=%s", (db_config()["database"],))
        return {r[0] for r in cur.fetchall()}


def _has_table(stems, emil):
    stem = emil.lower().replace("-", "_")
    return any(t == stem or t.startswith(stem + "_") for t in stems)


def _is_highfreq(product):
    freq = (product.get("generationFrequency") or "").lower()
    return any(m in freq for m in HIGHFREQ_MARKERS)


def _late_publish_due(product, target, now=None):
    """(due, when) for a LATE_PUBLISH product's content day `target`.

    These post day D on the morning of D+1, so the posting is due at
    `target + 1 day` at the product's own publish clock time. The clock is read
    back from the catalogue's lastPostDatetime rather than hard-coded, so if
    ERCOT moves the 05:50 slot nothing in this file needs editing.

    due=False means "ERCOT has not published it yet" — the --date pass must skip,
    not fail. due=True means the file should exist, so a miss is a real failure
    and is reported as one.
    """
    now = now or datetime.now()
    clock = LATE_PUBLISH_FALLBACK
    last = product.get("lastPostDatetime") or ""
    try:
        # "2026-12-20T05:50:00" -> "05:50". Any parse failure keeps the fallback.
        clock = datetime.strptime(last[:19], "%Y-%m-%dT%H:%M:%S").strftime("%H:%M")
    except (ValueError, TypeError):
        pass
    tgt = datetime.strptime(target, "%Y-%m-%d").date() + timedelta(days=1)
    when = datetime.strptime(f"{tgt:%Y-%m-%d} {clock}", "%Y-%m-%d %H:%M")
    return now >= when, when


def _is_excluded(product):
    """RTD products are never listed, created, or seeded — excluded by posting
    frequency ("Per RTD Run") or by an "RTD" token in the report name."""
    freq = (product.get("generationFrequency") or "").lower()
    if any(m in freq for m in EXCLUDE_MARKERS):
        return True
    return bool(NAME_EXCLUDE_RE.search(product.get("name") or ""))


def main():
    ap = argparse.ArgumentParser(description="Seed stats_illustrator DATA-product tables.")
    ap.add_argument("emils", nargs="*", help="EMIL ids to seed (e.g. NP6-345-CD)")
    ap.add_argument("--date", help="content date to load (YYYY-MM-DD); "
                                   "required unless --latest")
    ap.add_argument("--latest", action="store_true",
                    help="ignore --date and load each report's most recent "
                         "available posting (for delayed / as-needed reports)")
    ap.add_argument("--pilot", action="store_true", help="seed the built-in pilot set")
    ap.add_argument("--delayed", action="store_true",
                    help="seed the built-in delayed set (disclosures / as-needed); "
                         "intended with --latest")
    ap.add_argument("--all", action="store_true",
                    help="seed every DATA product (all frequencies; RTD excluded)")
    ap.add_argument("--reseed-existing", action="store_true",
                    help="don't skip products that already have a table")
    ap.add_argument("--ignore-backfill-lock", action="store_true",
                    help="run even while a backfill holds the lock (default: skip)")
    args = ap.parse_args()
    if not args.latest and not args.date:
        ap.error("--date is required unless --latest is given")

    if not args.ignore_backfill_lock:
        active, info = backfill_lock_active()
        if active:
            print(f"backfill in progress (pid={info.get('pid')}, "
                  f"since={info.get('started')}, scope={info.get('scope')}) — "
                  f"skipping seed to avoid contention. "
                  f"Override with --ignore-backfill-lock.")
            return

    catalog = load_catalog()
    if args.all:
        emils = list(catalog.keys())
    elif args.delayed:
        emils = DELAYED
    elif args.pilot:
        emils = PILOT
    else:
        emils = args.emils
    if not emils:
        sys.exit("Nothing to do: pass EMIL ids, --pilot, --delayed, or --all.")

    import pymysql
    cfg = db_config()
    conn = pymysql.connect(host=cfg["host"], user=cfg["user"], password=cfg["password"],
                           database=cfg["database"], port=cfg["port"], autocommit=False)
    stems = existing_stems(conn)

    user, pwd, key = L.load_credentials()
    auth = Auth(user, pwd, key)

    results = []
    for emil in emils:
        p = catalog.get(emil)
        if not p:
            print(f"{emil:<12} {'not-data':<20} (skipped)")
            results.append({"emil": emil, "status": "not-data", "rows": 0})
            continue
        if _is_excluded(p):
            print(f"{emil:<12} {'rtd-excluded':<20} "
                  f"({p.get('generationFrequency')})")
            results.append({"emil": emil, "status": "rtd-excluded", "rows": 0})
            continue
        if emil in CURATED_SKIP:
            print(f"{emil:<12} {'curated-skip':<20} (dedicated loader owns it)")
            results.append({"emil": emil, "status": "curated-skip", "rows": 0})
            continue
        if emil in RETIRED:
            print(f"{emil:<12} {'retired':<20} (table dropped - not rebuilt)")
            results.append({"emil": emil, "status": "retired", "rows": 0})
            continue
        # Discontinued upstream: nothing new can ever post, so the bulk passes
        # skip it instead of re-fetching the same final posting nightly. Naming
        # the product explicitly still runs, which keeps ERCOT's archive
        # reachable if you ever want to pull more history into the frozen table.
        if emil in DISCONTINUED and (args.all or args.delayed or args.pilot):
            print(f"{emil:<12} {'discontinued':<20} "
                  f"(removed upstream; table frozen at {DISCONTINUED[emil]})")
            results.append({"emil": emil, "status": "discontinued", "rows": 0})
            continue
        # In the bulk --date pass, don't waste downloads on the delayed set — the
        # nightly `--latest --delayed` pass refreshes those instead.
        if args.all and not args.latest and emil in DELAYED:
            print(f"{emil:<12} {'delayed-skip':<20} (use --latest --delayed)")
            results.append({"emil": emil, "status": "delayed-skip", "rows": 0})
            continue
        # Day D of a late-publishing report is not on ERCOT yet when the 01:00
        # run asks for it. Skip rather than fail, and let step 4's heal pass take
        # it tomorrow. Run this by hand after the posting time and it loads
        # normally; if the posting IS due and still missing, that is a genuine
        # `date-not-found` and still fails.
        if not args.latest and emil in LATE_PUBLISH:
            due, when = _late_publish_due(p, args.date)
            if not due:
                print(f"{emil:<12} {'late-skip':<20} "
                      f"(posts {when:%H:%M} on {when:%Y-%m-%d}; heal pass owns it)")
                results.append({"emil": emil, "status": "late-skip", "rows": 0})
                continue
        if not args.reseed_existing and _has_table(stems, emil):
            print(f"{emil:<12} {'exists-skip':<20} (table already present)")
            results.append({"emil": emil, "status": "exists-skip", "rows": 0})
            continue
        try:
            if args.latest:
                if emil in MULTI_MEMBER:
                    res = _seed_latest_multi(auth, conn, emil, p["name"],
                                             last_post=p.get("lastPostDatetime"),
                                             max_postings=MULTI_MEMBER[emil])
                else:
                    res = _seed_latest(auth, conn, emil, p["name"],
                                       last_post=p.get("lastPostDatetime"))
            else:
                res = seed_one(auth, conn, emil, p["name"], args.date,
                               high_freq=_is_highfreq(p),
                               postings_cap=_postings_cap(p))
        except Exception as e:  # noqa: BLE001 — keep going through the batch
            res = {"emil": emil, "status": f"error: {e}", "rows": 0, "table": None}
        tag = res["status"]
        print(f"{emil:<12} {tag:<20} rows={res['rows']:<7} "
              f"{res.get('table') or ''}")
        results.append(res)

    conn.close()
    ok = sum(1 for r in results if r["status"] == "ok")
    # Seeding nothing at all is a failed pass even when no single product
    # errored: 2026-09-07 logged "Seeded 0/97 tables" and still exited 0.
    #
    # "Nothing at all" has to mean nothing was LOADED while something was
    # ATTEMPTED. A pass made up entirely of deliberate skips attempted no load,
    # so ok == 0 is the right answer, not a failure — otherwise
    # `--date <today> NP6-345-CD` (every product late-skipped) reports FAIL for
    # correctly deciding there was nothing to fetch.
    attempted = [r for r in results if str(r["status"]) not in DELIBERATE_SKIPS]
    if attempted and ok == 0:
        print("\nSeeded 0 tables: treating the whole pass as failed.")
    print(f"\nSeeded {ok}/{len(results)} tables "
          + (f"(latest available)." if args.latest else f"for {args.date}."))
    if results and not attempted:
        print("Every product was a deliberate skip; nothing was due to load.")

    # A status that is not an `error:` but still loaded nothing is a failure
    # too, and the quieter kind. `date-not-found` was printed for NP6-344/345/346
    # every night from 2026-11-08 while this returned 0 and the routine wrote
    # "-> OK" above it; the three tables stayed dead for eighteen days. These
    # statuses all mean "we asked and came back empty-handed", which is never
    # normal for a product the caller named. Deliberate skips stay silent:
    # delayed-skip, late-skip, exists-skip, curated-skip and rtd-excluded are
    # decisions. `late-skip` in particular is NOT a quiet failure — the posting
    # does not exist yet at run time and the heal pass owns that day; a late
    # product whose posting IS due still returns `date-not-found` and fails.
    BARREN = ("date-not-found", "no-archives", "empty", "not-data")
    errs = [r for r in attempted
            if str(r["status"]).startswith(("error:", "cap-"))
            or str(r["status"]) in BARREN]
    # A per-product failure used to leave the exit code at 0, so the nightly
    # routine printed "-> OK" over "Seeded 28/30" and two products went unloaded
    # from early September to late November without anyone seeing it. Skips
    # (delayed / late / exists / curated) are normal; an `error:` is not.
    if errs:
        print(f"\n{len(errs)} product(s) FAILED to load:")
        for r in errs:
            print(f"  {r['emil']:<12} {r['status']}")
        print("A column mismatch is not transient: the stored table layout no "
              "longer matches what ERCOT posts. Reconcile the table, don't retry.")
        print("`date-not-found` means the posting was DUE and still did not "
              "carry the day -- products that simply publish after this run are "
              "skipped as `late-skip` and never reach this list. Check the "
              "product's posting time in the catalogue: if ERCOT has moved it "
              "later, add the product to LATE_PUBLISH.")
    return 1 if (errs or (attempted and ok == 0)) else 0


if __name__ == "__main__":
    sys.exit(main())
