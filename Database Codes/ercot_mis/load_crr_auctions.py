#!/usr/bin/env python3
"""load_crr_auctions.py - load ERCOT CRR auction results into stats_illustrator.

CRR auction results are public EMIL products, but they are NOT in the Public Data
API (api.ercot.com carries only np3-*/np4-*-style operational products; CRR shows
Channel "Public, EWS" in EMIL, and EWS needs a digital certificate). They ARE
served anonymously by the MIS mirror under www.ercot.com/misapp/, so this loader
scrapes the listing and pulls the zips -- no credentials, which keeps it
independent of the ercot_api credential flow.

    Monthly Auction Results      NP7-803-M   reportTypeId 11201  (~12 months kept)
    Long-Term (annual) Results   NP7-802-M   reportTypeId 11203  (1095 days kept)

ERCOT only keeps the window above; anything older has to be archived locally
(--keep-zips writes to Documents Database/ERCOT.CRR/).

Each zip holds five datasets as both CSV and XML (~237 MB uncompressed for one
monthly auction). Only the CSVs are read. Row counts for a monthly auction:
market results ~91K, bids ~352K, base loading ~78K, shadow prices ~3K,
constraints ~1.2K.

  WARNING: a long-term zip holds SIX BaseLoading members, one per month of the
  six-month term, and they carry no month column -- the month lives only in the
  member filename. Matching "the first member for a dataset" silently drops five
  of six. This loader iterates every member matching a dataset prefix.

Idempotent and resumable: an auction already recorded in `crr_auction` is skipped
unless --reload, and loading one clears exactly that auction's rows first, so a
re-run never duplicates.

Usage:
  py -3 load_crr_auctions.py --list                   # show what MIS is serving
  py -3 load_crr_auctions.py --limit 1                # newest auction of each product
  py -3 load_crr_auctions.py --product monthly        # all monthly auctions on offer
  py -3 load_crr_auctions.py --datasets results,base  # just two datasets
  py -3 load_crr_auctions.py --reload 2027.JAN.Monthly.Auction
"""

import argparse
import csv
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
import zipfile
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
DB_CONFIG_PATH = os.path.join(PROJECT_ROOT, "Database Codes", "ercot_api", "db_config.json")
ARCHIVE_DIR = os.path.join(PROJECT_ROOT, "Documents Database", "ERCOT.CRR")

MIS_LIST = "https://www.ercot.com/misapp/GetReports.do?reportTypeId=%s"
MIS_DOWNLOAD = ("https://www.ercot.com/misdownload/servlets/mirDownload"
                "?mimic_duns=000000000&doclookupId=%s")
USER_AGENT = "Power.Talks-CRR-loader/1.0"
BATCH = 5000

PRODUCTS = {
    "monthly":  {"emil": "NP7-803-M", "report_type_id": 11201,
                 "label": "Monthly Auction Results"},
    "longterm": {"emil": "NP7-802-M", "report_type_id": 11203,
                 "label": "Long-Term Auction Results"},
}

# Other CRR products on the same MIS page, not loaded here (no tabular results):
#   NP7-149-M  11180  CRR Activity Calendar
#   NP7-157-SG 11206  CRR Ownership of Record
#   NP7-804-M / NP7-805-M  auction notices
#   NP7-536-SG / NP7-535-SG  path specific adders
#   NP7-430-M  PCRR eligibility list


# --- Dataset specs -----------------------------------------------------------
# (csv header, column, sql type). `calendar_period` is added to every table so a
# single indexed lookup answers "what did this auction price in JAN_2027":
#   results/bids  derive it from start_date
#   constraints/shadow  carry CalendarPeriod in the CSV
#   base loading  takes it from the member filename (the CSV has no month column)
#
# `Limit` is a MySQL reserved word, so BindingConstraint.Limit is stored as
# `limit_mw`. Every other column keeps its source name, snake_cased.

DATASETS = {
    "results": {
        "member": "Common_MarketResults_",
        "table": "crr_market_results",
        "period_from": "start_date",
        "cols": [
            ("CRR_ID",               "crr_id",               "bigint"),
            ("OriginalCRR_ID",       "original_crr_id",      "bigint"),
            ("AccountHolder",        "account_holder",       "varchar(32)"),
            ("HedgeType",            "hedge_type",           "varchar(8)"),
            ("BidType",              "bid_type",             "varchar(8)"),
            ("CRRType",              "crr_type",             "varchar(16)"),
            ("Source",               "source",               "varchar(64)"),
            ("Sink",                 "sink",                 "varchar(64)"),
            ("StartDate",            "start_date",           "date"),
            ("EndDate",              "end_date",             "date"),
            ("TimeOfUse",            "time_of_use",          "varchar(16)"),
            ("Bid24Hour",            "bid_24hour",           "varchar(8)"),
            ("MW",                   "mw",                   "double"),
            ("ShadowPricePerMWH",    "shadow_price_per_mwh", "double"),
        ],
        "keys": [("idx_path", "(`source`,`sink`)"),
                 ("idx_start", "(`start_date`)"),
                 ("idx_holder", "(`account_holder`)")],
    },
    "bids": {
        "member": "Common_AuctionBidsAndOffers_",
        "table": "crr_bids_and_offers",
        "period_from": "start_date",
        "cols": [
            ("Source",               "source",               "varchar(64)"),
            ("Sink",                 "sink",                 "varchar(64)"),
            ("BidType",              "bid_type",             "varchar(8)"),
            ("StartDate",            "start_date",           "date"),
            ("EndDate",              "end_date",             "date"),
            ("HedgeType",            "hedge_type",           "varchar(8)"),
            ("TimeOfUse",            "time_of_use",          "varchar(16)"),
            ("MW",                   "mw",                   "double"),
            ("BidPricePerMWH",       "bid_price_per_mwh",    "double"),
            ("ShadowPricePerMWH",    "shadow_price_per_mwh", "double"),
        ],
        "keys": [("idx_path", "(`source`,`sink`)"),
                 ("idx_start", "(`start_date`)")],
    },
    "constraints": {
        "member": "Common_BindingConstraint_",
        "table": "crr_binding_constraint",
        "period_from": "csv",
        "cols": [
            ("DeviceName",           "device_name",          "varchar(128)"),
            ("DeviceType",           "device_type",          "varchar(32)"),
            ("Direction",            "direction",            "varchar(32)"),
            ("Flow",                 "flow",                 "double"),
            ("Limit",                "limit_mw",             "double"),
            ("Description",          "description",          "varchar(255)"),
            ("Contingency",          "contingency",          "varchar(64)"),
            ("CalendarPeriod",       "calendar_period",      "varchar(16)"),
            ("TimeOfUse",            "time_of_use",          "varchar(16)"),
            ("ShadowPrice",          "shadow_price",         "double"),
        ],
        "keys": [("idx_device", "(`device_name`)")],
    },
    "shadow": {
        "member": "Common_SourceAndSinkShadowPrices_",
        "table": "crr_shadow_prices",
        "period_from": "csv",
        "cols": [
            ("SourceSink",           "source_sink",          "varchar(64)"),
            ("CalendarPeriod",       "calendar_period",      "varchar(16)"),
            ("TimeOfUse",            "time_of_use",          "varchar(16)"),
            ("ShadowPricePerMWH",    "shadow_price_per_mwh", "double"),
        ],
        "keys": [("idx_point", "(`source_sink`)")],
    },
    "base": {
        "member": "Common_BaseLoading_",
        "table": "crr_base_loading",
        "period_from": "member",
        "cols": [
            ("CRR_ID",               "crr_id",               "bigint"),
            ("AccountHolder",        "account_holder",       "varchar(32)"),
            ("Source",               "source",               "varchar(64)"),
            ("Sink",                 "sink",                 "varchar(64)"),
            ("HedgeType",            "hedge_type",           "varchar(8)"),
            ("TimeOfUse",            "time_of_use",          "varchar(16)"),
            ("MW",                   "mw",                   "double"),
            ("ShadowPricePerMWH",    "shadow_price_per_mwh", "double"),
        ],
        "keys": [("idx_path", "(`source`,`sink`)"),
                 ("idx_holder", "(`account_holder`)")],
    },
}

MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
          "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]


# --- HTTP --------------------------------------------------------------------

def fetch(url, dest=None, tries=4):
    """GET url. With `dest`, stream to that path and return it; else return bytes."""
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=600) as resp:
                if dest is None:
                    return resp.read()
                with open(dest, "wb") as fh:
                    while True:
                        chunk = resp.read(1 << 20)
                        if not chunk:
                            break
                        fh.write(chunk)
                return dest
        except Exception as exc:                      # noqa: BLE001 - retry any transport error
            last = exc
            if attempt < tries - 1:
                time.sleep(2 ** attempt)
    raise RuntimeError("GET failed after %d tries: %s (%s)" % (tries, url, last))


# --- MIS listing -------------------------------------------------------------

# Each listing row is a filename cell followed by the download link that serves
# it; pairing them in document order is what makes doclookupId trustworthy.
ROW_RE = re.compile(r"labelOptional_ind'>\s*(rpt\.[^<]+?)\s*</td>.*?doclookupId=(\d+)", re.S)


def parse_filename(fname):
    """rpt.00011201.0000000000000000.<YYYYMMDD>.<hhmmssSSS>.<label>.zip"""
    parts = fname.split(".")
    if len(parts) < 7:
        return None
    try:
        posted = datetime.strptime(parts[3] + parts[4][:6], "%Y%m%d%H%M%S")
    except ValueError:
        return None
    return {"posted_datetime": posted, "label": ".".join(parts[5:-1])}


def list_auctions(product):
    """Every auction MIS is currently serving for `product`, newest first."""
    spec = PRODUCTS[product]
    html = fetch(MIS_LIST % spec["report_type_id"]).decode("utf-8", "replace")
    out = []
    for fname, doclookup_id in ROW_RE.findall(html):
        meta = parse_filename(fname)
        if not meta:
            continue
        out.append({"product": product, "emil": spec["emil"],
                    "report_type_id": spec["report_type_id"],
                    "doclookup_id": int(doclookup_id), "source_file": fname,
                    "posted_datetime": meta["posted_datetime"],
                    "label": meta["label"]})
    out.sort(key=lambda r: r["posted_datetime"], reverse=True)
    return out


# --- Value coercion ----------------------------------------------------------

def to_date(v):
    v = (v or "").strip()
    if not v:
        return None
    for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(v, fmt).date()
        except ValueError:
            pass
    return None


def to_num(v):
    v = (v or "").strip().replace(",", "")
    if not v:
        return None
    try:
        return float(v)
    except ValueError:
        return None


def to_int(v):
    f = to_num(v)
    return int(f) if f is not None else None


def coerce(value, sqltype):
    if sqltype == "date":
        return to_date(value)
    if sqltype == "double":
        return to_num(value)
    if sqltype == "bigint":
        return to_int(value)
    v = (value or "").strip()
    return v or None


def period_from_date(d):
    return "%s_%d" % (MONTHS[d.month - 1], d.year) if d else None


MEMBER_PERIOD_RE = re.compile(r"_AUCTION_([A-Z]{3})_(\d{4})\.csv$", re.I)


def period_from_member(member):
    m = MEMBER_PERIOD_RE.search(member)
    return "%s_%s" % (m.group(1).upper(), m.group(2)) if m else None


AUCTION_KEY_RE = re.compile(r"^Common_[A-Za-z]+_(.+?)_AUCTION", re.I)


def auction_key_from_member(member):
    """The auction tag the zip itself carries, e.g. 2027.JAN.Monthly.Auction or
    2027.2nd6.AnnualAuction.Seq2 -- authoritative, unlike the listing label."""
    m = AUCTION_KEY_RE.match(os.path.basename(member))
    return m.group(1) if m else None


# --- DB ----------------------------------------------------------------------

def db_connect():
    """Same single source of truth the ercot_api loaders use."""
    import pymysql
    with io.open(DB_CONFIG_PATH, encoding="utf-8") as fh:
        cfg = json.load(fh)
    return pymysql.connect(host=cfg["host"], port=int(cfg["port"]), user=cfg["user"],
                           password=cfg["password"], database=cfg.get("database", "stats_illustrator"),
                           charset=cfg.get("charset", "utf8mb4"), autocommit=False,
                           local_infile=False)


def ensure_catalog(conn):
    with conn.cursor() as cur:
        cur.execute("""
        CREATE TABLE IF NOT EXISTS `crr_auction` (
          `auction_key`     varchar(64)  NOT NULL,
          `auction_type`    varchar(16)  NOT NULL,
          `emil_id`         varchar(16)  NOT NULL,
          `report_type_id`  int          NOT NULL,
          `doclookup_id`    bigint       NOT NULL,
          `source_file`     varchar(255) NOT NULL,
          `posted_datetime` datetime     NOT NULL,
          `zip_bytes`       bigint       NULL,
          `dataset_rows`    json         NULL,
          `loaded_at`       datetime     NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`auction_key`),
          UNIQUE KEY `uq_doclookup` (`doclookup_id`),
          KEY `idx_posted` (`posted_datetime`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci""")
    conn.commit()


def ensure_table(conn, key):
    spec = DATASETS[key]
    cols = [(c, t) for _h, c, t in spec["cols"]]
    if not any(c == "calendar_period" for c, _ in cols):
        cols.insert(0, ("calendar_period", "varchar(16)"))
    cols_sql = ",\n  ".join("`%s` %s NULL" % (c, t) for c, t in cols)
    keys_sql = "".join(",\n  KEY `%s` %s" % (n, d) for n, d in spec.get("keys", []))
    with conn.cursor() as cur:
        cur.execute("""
        CREATE TABLE IF NOT EXISTS `%s` (
          `id` bigint NOT NULL AUTO_INCREMENT,
          `auction_key` varchar(64) NOT NULL,
          %s,
          `loaded_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (`id`),
          KEY `idx_auction` (`auction_key`),
          KEY `idx_period` (`calendar_period`)%s
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"""
                    % (spec["table"], cols_sql, keys_sql))
    conn.commit()


def insert_columns(key):
    """Column order for the INSERT: auction_key, calendar_period, then the CSV
    columns (minus calendar_period where the CSV already supplies it)."""
    spec = DATASETS[key]
    csv_cols = [c for _h, c, _t in spec["cols"] if c != "calendar_period"]
    return ["auction_key", "calendar_period"] + csv_cols


# --- Load one dataset member -------------------------------------------------

def load_member(conn, zf, member, key, auction_key, verbose=True):
    spec = DATASETS[key]
    cols = insert_columns(key)
    sql = ("INSERT INTO `%s` (%s) VALUES (%s)"
           % (spec["table"], ",".join("`%s`" % c for c in cols),
              ",".join(["%s"] * len(cols))))

    member_period = period_from_member(member)
    loaded, batch = 0, []
    with zf.open(member) as raw:
        reader = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig", newline=""))
        try:
            header = next(reader)
        except StopIteration:
            return 0
        header = [h.strip() for h in header]
        # Map this file's header to the spec by name, so a column added or
        # reordered upstream shifts nothing into the wrong column.
        index = {h: i for i, h in enumerate(header)}
        missing = [h for h, _c, _t in spec["cols"] if h not in index]
        if missing:
            raise RuntimeError("%s: missing expected column(s) %s; header was %s"
                               % (member, missing, header))

        with conn.cursor() as cur:
            for row in reader:
                if not row or all(not c.strip() for c in row):
                    continue
                values = {}
                for h, col, sqltype in spec["cols"]:
                    i = index[h]
                    values[col] = coerce(row[i] if i < len(row) else "", sqltype)

                if spec["period_from"] == "csv":
                    period = values.get("calendar_period")
                elif spec["period_from"] == "member":
                    period = member_period
                else:
                    period = period_from_date(values.get(spec["period_from"]))

                batch.append(tuple([auction_key, period] +
                                   [values[c] for c in cols[2:]]))
                if len(batch) >= BATCH:
                    cur.executemany(sql, batch)
                    loaded += len(batch)
                    batch = []
            if batch:
                cur.executemany(sql, batch)
                loaded += len(batch)
    conn.commit()
    if verbose:
        print("      %-28s %8d rows%s"
              % (key, loaded, " [%s]" % member_period if member_period else ""))
    return loaded


# --- Load one auction --------------------------------------------------------

def load_auction(conn, entry, datasets, keep_zip=False, dry_run=False):
    print("  %s  posted %s  (doclookupId %d)"
          % (entry["label"], entry["posted_datetime"], entry["doclookup_id"]))
    if dry_run:
        return None

    tmpdir = tempfile.mkdtemp(prefix="crr_")
    zpath = os.path.join(tmpdir, "auction.zip")
    try:
        fetch(MIS_DOWNLOAD % entry["doclookup_id"], dest=zpath)
        zip_bytes = os.path.getsize(zpath)
        print("      downloaded %.1f MB" % (zip_bytes / 1048576.0))

        with zipfile.ZipFile(zpath) as zf:
            members = [m for m in zf.namelist() if m.lower().endswith(".csv")]
            if not members:
                raise RuntimeError("no CSV members in %s" % entry["source_file"])

            auction_key = next((auction_key_from_member(m) for m in members
                                if auction_key_from_member(m)), None) or entry["label"]

            # Clear exactly this auction before reloading it.
            for key in datasets:
                ensure_table(conn, key)
            with conn.cursor() as cur:
                for key in datasets:
                    cur.execute("DELETE FROM `%s` WHERE `auction_key`=%%s"
                                % DATASETS[key]["table"], (auction_key,))
            conn.commit()

            counts = {}
            for key in datasets:
                prefix = DATASETS[key]["member"].lower()
                matches = sorted(m for m in members
                                 if os.path.basename(m).lower().startswith(prefix))
                if not matches:
                    print("      %-28s (absent)" % key)
                    continue
                # Every match, not just the first: long-term zips carry one
                # BaseLoading member per month of the term.
                counts[key] = sum(load_member(conn, zf, m, key, auction_key)
                                  for m in matches)

        with conn.cursor() as cur:
            cur.execute("""
            INSERT INTO `crr_auction` (auction_key, auction_type, emil_id, report_type_id,
                                       doclookup_id, source_file, posted_datetime,
                                       zip_bytes, dataset_rows)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE
              doclookup_id=VALUES(doclookup_id), source_file=VALUES(source_file),
              posted_datetime=VALUES(posted_datetime), zip_bytes=VALUES(zip_bytes),
              dataset_rows=VALUES(dataset_rows), loaded_at=CURRENT_TIMESTAMP""",
                        (auction_key, entry["product"], entry["emil"],
                         entry["report_type_id"], entry["doclookup_id"],
                         entry["source_file"], entry["posted_datetime"],
                         zip_bytes, json.dumps(counts)))
        conn.commit()

        if keep_zip:
            os.makedirs(ARCHIVE_DIR, exist_ok=True)
            dest = os.path.join(ARCHIVE_DIR, entry["source_file"])
            if not os.path.exists(dest):
                os.replace(zpath, dest)
                print("      archived -> %s" % dest)
        return {"auction_key": auction_key, "counts": counts}
    finally:
        try:
            if os.path.exists(zpath):
                os.remove(zpath)
            os.rmdir(tmpdir)
        except OSError:
            pass


# --- CLI ---------------------------------------------------------------------

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("auctions", nargs="*", metavar="AUCTION_KEY",
                    help="only these auctions (matched against the listing label "
                         "or the zip's auction key, case-insensitive substring)")
    ap.add_argument("--product", choices=["monthly", "longterm", "both"], default="both")
    ap.add_argument("--datasets", default="all",
                    help="comma-separated: %s (default all)" % ",".join(DATASETS))
    ap.add_argument("--limit", type=int, default=0,
                    help="newest N auctions per product (0 = all on offer)")
    ap.add_argument("--since", metavar="YYYY-MM-DD",
                    help="only auctions posted on/after this date")
    ap.add_argument("--list", action="store_true", help="list what MIS serves and exit")
    ap.add_argument("--reload", action="store_true",
                    help="re-ingest auctions already in crr_auction")
    ap.add_argument("--keep-zips", action="store_true",
                    help="archive each zip under Documents Database/ERCOT.CRR/")
    ap.add_argument("--dry-run", action="store_true", help="resolve and report, load nothing")
    ap.add_argument("--sleep", type=float, default=2.0, help="seconds between downloads")
    args = ap.parse_args(argv)

    if args.datasets == "all":
        datasets = list(DATASETS)
    else:
        datasets = [d.strip() for d in args.datasets.split(",") if d.strip()]
        unknown = [d for d in datasets if d not in DATASETS]
        if unknown:
            ap.error("unknown dataset(s) %s; choose from %s" % (unknown, ",".join(DATASETS)))

    products = list(PRODUCTS) if args.product == "both" else [args.product]
    since = datetime.strptime(args.since, "%Y-%m-%d") if args.since else None

    entries = []
    for product in products:
        found = list_auctions(product)
        print("%s (%s): %d auction(s) on offer"
              % (PRODUCTS[product]["label"], PRODUCTS[product]["emil"], len(found)))
        if since:
            found = [e for e in found if e["posted_datetime"] >= since]
        if args.auctions:
            needles = [n.lower() for n in args.auctions]
            found = [e for e in found
                     if any(n in e["label"].lower() or n in e["source_file"].lower()
                            for n in needles)]
        if args.limit:
            found = found[:args.limit]
        entries.extend(found)

    if args.list:
        for e in entries:
            print("  %s  %s  doclookupId=%d  %s"
                  % (e["posted_datetime"], e["emil"], e["doclookup_id"], e["label"]))
        return 0

    if not entries:
        print("nothing to do")
        return 0

    conn = db_connect()
    try:
        ensure_catalog(conn)
        done = set()
        if not args.reload:
            with conn.cursor() as cur:
                cur.execute("SELECT doclookup_id FROM `crr_auction`")
                done = {r[0] for r in cur.fetchall()}

        loaded, total, skipped, failed = 0, 0, 0, []
        for i, entry in enumerate(entries):
            if entry["doclookup_id"] in done:
                print("  %s - already loaded, skipping" % entry["label"])
                skipped += 1
                continue
            try:
                result = load_auction(conn, entry, datasets,
                                      keep_zip=args.keep_zips, dry_run=args.dry_run)
            except Exception as exc:                  # noqa: BLE001 - one bad zip must not stop the run
                conn.rollback()
                print("  !! %s failed: %s" % (entry["label"], exc), file=sys.stderr)
                failed.append((entry["label"], str(exc)))
                continue
            if result:
                loaded += 1
                total += sum(result["counts"].values())
            if i < len(entries) - 1 and args.sleep:
                time.sleep(args.sleep)

        print("\ndone: %d auction(s) loaded, %d skipped, %d failed, %d rows%s"
              % (loaded, skipped, len(failed), total,
                 "  (dry run)" if args.dry_run else ""))
        for label, err in failed:
            print("  failed: %s - %s" % (label, err), file=sys.stderr)
        return 1 if failed else 0
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
