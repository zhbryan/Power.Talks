"""
gen_chart_topics.py — regenerate "Design Documents/Chart Topics.md".

The catalogue has two halves that age at very different rates:

  * WHICH CHARTS ARE WORTH DRAWING is editorial. It lives in TOPICS below and
    changes only when someone decides a new chart is interesting.
  * WHETHER THE DATA SUPPORTS THEM goes stale every night. It is measured here,
    straight from the `stats_illustrator` schema, on every run.

Keeping the second half hand-written is what makes a document like this quietly
wrong a fortnight later, so it is never hand-written: each run re-measures every
table and recomputes each topic's status from its sources.

A topic is only as ready as its weakest source table, and "ready" is judged
against what the report is SUPPOSED to publish — a 5-minute report holding 24 of
288 intervals is not "present", it is 8% present. Expected cadence comes from the
EMIL catalogue's own generationFrequency, not from a guess here.

TWO OUTPUTS, ONE RUN:

  * Design Documents/Chart Topics.md  - the document, for people.
  * html/api/chart_topics.json        - the same catalogue for the website's
    "Available Charting Topics" panel. It must come out of the same run as the
    document, or the site offers topics the document has never measured.

Usage:
    py -3 gen_chart_topics.py              # write the document
    py -3 gen_chart_topics.py --stdout     # print it instead (no file written)
    py -3 gen_chart_topics.py --days 14    # width of the recency window
"""

import argparse
import json
import os
import re
import sys
from collections import defaultdict
from datetime import datetime, timedelta

import pymysql

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(HERE)
API_DIR = os.path.join(HERE, "ercot_api")
OUT_PATH = os.path.join(PROJECT_ROOT, "Design Documents", "Chart Topics.md")
JSON_PATH = os.path.join(PROJECT_ROOT, "html", "api", "chart_topics.json")
CATALOG = os.path.join(PROJECT_ROOT, "Documents Database", "ERCOT.PUBAPI",
                       "emil_products_latest.json")

# ── Editorial half: the chart catalogue ──────────────────────────────────────
# (category, [(topic, [sources], note)]). A source is either an EMIL product
# stem — np4_443 resolves to np4_443_cd_hourly_system_wide_and_regional_solar_fo
# and the product is judged by its freshest member — or ONE specific table,
# named by any prefix unique to it (np4_196_m_pricecorrection_dam_spp).
#
# Name a table when the product posts several unrelated reports under one id.
# NP4-197-M posts eleven, from RTM settlement-point prices to shadow prices, so
# a product-level source reports whichever member happens to carry the most
# rows: the RTM price-correction topic read as STALE off the bus-LMP table
# while the SPP table it actually charts was fine.
TOPICS = [
 ("Prices & settlement", [
  ("DAM settlement-point prices by hub / load zone", ["np4_190"], "built — Stats Illustrator"),
  ("DAM hourly LMPs — nodal surface, biggest movers", ["np4_183"], ""),
  ("Hub-to-hub and hub-to-load-zone basis spreads", ["np4_190"], ""),
  ("DAM system lambda against hub price", ["np4_523", "np4_190"], ""),
  ("DAM price-correction frequency and magnitude",
   ["np4_196_m_pricecorrection_dam_spp"], ""),
  ("RTM price-correction frequency and magnitude",
   ["np4_197_m_pricecorrection_rtm_spp"], ""),
  ("Real-time LMPs by resource node", ["np6_788"], ""),
  ("SCED system lambda, capped vs uncapped", ["np6_322"], ""),
  ("Real-time price adders (RDPA, RUC, RMR, reliability)", ["np6_323", "np6_324"], ""),
  ("Price for SOG and LMP by SOG including adders", ["np6_326", "np6_327"], ""),
  ("RTM settlement-point prices", ["np6_905"], "built — Stats Illustrator"),
 ]),
 ("Ancillary services", [
  ("DAM MCPC by product", ["np4_188"], "built — Stats Illustrator"),
  ("AS plan against AS actually sold", ["np4_33", "np4_532"], ""),
  ("AS demand curves — DAM and SCED, shape over time", ["np4_212"], ""),
  ("RUC AS demand curves — hourly / daily / weekly", ["np4_213", "np4_214", "np4_215"], ""),
  ("Aggregated AS offer curves — the supply stack", ["np4_19"], ""),
  ("RUC AS deployment, projected against actual", ["np5_525", "np5_526", "np5_527", "np5_528"], ""),
  ("AS capability of resources available", ["np6_328"], ""),
  ("Real-time MCPC by product", ["np6_331", "np6_332"], "built — Stats Illustrator"),
  ("Total AS offers submitted", ["np4_179"], ""),
 ]),
 ("Load & demand", [
  ("System-wide load: forecast against actual", ["gen_55"], "built — Stats Illustrator"),
  ("Day-ahead forecast error — bias and MAPE by hour of day", ["gen_55"], "high value, no new plumbing"),
  ("Current-day against day-ahead forecast skill", ["gen_55"], ""),
  ("Seven-day load forecast by weather zone / model", ["np3_561", "np3_565", "np3_566"], ""),
  ("Forecast convergence — how a day's forecast moves as it nears", ["np3_560"], ""),
  ("Intra-hour load forecast by weather zone", ["np3_562"], ""),
  ("Load distribution factors by zone", ["np4_159"], ""),
  ("DC tie schedules and realised flows", ["np3_765", "np6_626"], ""),
  ("Actual load by weather zone / forecast zone", ["np6_345", "np6_346"], "superseded by gen_55 for the system total"),
  ("System-wide demand", ["np6_235"], ""),
  ("Actual load by study area", ["np6_344"], ""),
 ]),
 ("Renewables", [
  ("Wind: actual against STWPF, WGRPP and COP HSL", ["np4_732", "np4_742"], "strongest untapped set"),
  ("Solar: actual against STPPF, PVGRPP and COP HSL", ["np4_737", "np4_745"], "strongest untapped set"),
  ("Renewable forecast error by horizon and hour", ["np4_732", "np4_737"], ""),
  ("Wind and solar by load zone", ["np4_732", "np4_737"], ""),
  ("Hourly regional wind and solar forecast", ["np4_442", "np4_443"], ""),
  ("Intra-hour wind / solar forecast by region", ["np4_751", "np4_752"], ""),
  ("Renewable share of system load", ["np4_732", "np4_737", "gen_55"], ""),
  ("Curtailment proxy — HSL minus actual generation", ["np4_732", "np4_737"], ""),
  ("Five-minute renewable production", ["np4_733", "np4_738", "np4_743", "np4_746"], ""),
 ]),
 ("Congestion & transmission", [
  ("DAM congestion rents by constraint", ["np4_191"], "built — Stats Illustrator"),
  ("Most-frequently-binding constraints, ranked by hours bound", ["np4_191"], ""),
  ("Shadow-price duration curves", ["np4_191"], ""),
  ("RUC binding constraints — hourly / daily / weekly", ["np5_753", "np5_754", "np5_755"], ""),
  ("PTP obligation results by settlement point", ["np4_194"], ""),
  ("Day-ahead PTP option prices", ["np7_464"], ""),
  ("SCED binding constraints and rents", ["np6_86"], "built — Stats Illustrator"),
 ]),
 ("Capacity, outages & adequacy", [
  ("Short-term system adequacy — capacity against reserve by zone", ["np3_763"], ""),
  ("Planned outage capacity, forward curve", ["np3_161", "np3_162", "np3_233"], ""),
  ("RUC online-in-SCED / offline-in-COP commitments", ["np3_764"], ""),
  ("RMR services deployed", ["np5_108"], ""),
  ("Emergency pricing programme cumulative hours", ["np4_412"], ""),
  ("HDL / LDL headroom — the dispatchable range", ["np6_915"], ""),
  ("Peaker net margin trend", ["np4_790"], "annual metric, sparse by nature"),
  ("State-estimator load, total ERCOT", ["np6_625"], ""),
 ]),
 ("Energy volumes & market activity", [
  ("DAM energy purchased against sold, net position", ["np4_192", "np4_193"], ""),
  ("DAM cleared volume against load forecast", ["np4_192", "gen_55"], ""),
  ("De-energized settlement points over time", ["np4_200"], ""),
  ("System-wide offer caps, day-ahead against real-time", ["np4_791"], ""),
  ("Weather assumptions behind the forecasts", ["np4_722"], ""),
 ]),
 ("Market structure & reference", [
  ("Electrical bus mapping for heuristic pricing", ["np4_231"], "reference layer, not a chart on its own"),
  ("Electrically similar settlement points", ["np4_158"], "reference layer"),
 ]),
 ("Market conduct & disclosure (60-day lag)", [
  ("Highest-priced offers selected in DAM / SCED", ["np3_914", "np3_915", "np3_916"], ""),
  ("Two-day SCED / DAM energy curves — bid-stack shape", ["np3_907", "np3_908"], ""),
  ("Two-day AS disclosure", ["np3_906", "np3_911"], ""),
  ("Seven-day event-trigger postings", ["np3_987"], ""),
  ("Two-day DAM bids and offers", ["np3_909"], ""),
  ("Two-day real-time generation and load", ["np3_910"], ""),
  ("Sixty-day COP snapshots and updates", ["np1_301", "np3_991"], ""),
  ("Sixty-day SCED / DAM disclosures", ["np3_965", "np3_966"], ""),
  ("Highest-priced bids selected or dispatched", ["np3_257"], ""),
  ("AS obligations", ["np1_302"], ""),
  ("SASM disclosures", ["np3_990"], ""),
 ]),
]

# Bookkeeping tables the catalogue should not nag about: the seeder's own
# scaffolding, not ERCOT reports.
NON_REPORT = {"data_products", "emil_product"}

READY, PARTIAL, QUIET, STALE, MISSING = ("ready", "partial", "quiet",
                                          "stale", "missing")
MARK = {READY: "READY", PARTIAL: "PARTIAL", QUIET: "QUIET", STALE: "STALE",
        MISSING: "NO TABLE"}
# QUIET sits between PARTIAL and STALE: worse than a thin report, better than
# one that has stopped arriving. A topic takes its weakest source's rank, so a
# quiet source must not drag a topic all the way to stale.
RANK = {READY: 0, PARTIAL: 1, QUIET: 2, STALE: 3, MISSING: 4}


def event_driven(freq) -> bool:
    """Does this report post only when ERCOT issues the event?

    Kept in step with window_ceiling() in html/api/chart_builder.php, which
    tests the same string for the same reason. "Event - Per DAM Run" also
    begins "Event -" but fires daily, so it is NOT event-driven in this sense:
    it has no trouble filling a fortnight.
    """
    return "as needed" in str(freq or "").lower()


def db_config():
    with open(os.path.join(API_DIR, "db_config.json"), encoding="utf-8") as f:
        return json.load(f)


def expected_per_day(freq):
    """Rows-or-intervals a report should publish per day, from its cadence.

    Matched on TOKENS, not substrings. ERCOT writes the cadence as
    "Chron - 15 Minutes", and a substring test for "5 minute" matches the tail
    of "15 Minutes" -- which scored every 15-minute report against a 5-minute
    cadence and reported a complete day as 33% full.
    """
    toks = (freq or "").lower().replace("-", " ").replace("/", " ").split()
    minutes = any(t.startswith("minute") for t in toks)
    if minutes:
        for n, per_day in (("15", 96), ("5", 288), ("30", 48), ("10", 144)):
            if n in toks:
                return per_day
    if "per sced run" in (freq or "").lower() or "per rtd run" in (freq or "").lower():
        return 288
    if "hourly" in toks or "per hruc run" in (freq or "").lower():
        return 24
    return 1                       # daily, per-DAM-run, as-needed, event


def load_frequencies():
    """emil stem (np6_905) -> generationFrequency, from the EMIL catalogue."""
    out = {}
    try:
        with open(CATALOG, encoding="utf-8") as f:
            doc = json.load(f)
    except Exception:
        return out
    for p in doc.get("products", []):
        emil = (p.get("emilId") or "").lower().replace("-", "_")
        if emil:
            # np6_905_cd -> np6_905, so it matches the table stem
            out[emil] = p.get("generationFrequency") or ""
            parts = emil.split("_")
            if len(parts) >= 2:
                out["_".join(parts[:2])] = p.get("generationFrequency") or ""
    return out


def survey(conn, window_days):
    """Measure every table: date column, span, and recent-window density."""
    cutoff = (datetime.now().date() - timedelta(days=window_days)).strftime("%Y-%m-%d")
    schema = db_config()["database"]
    with conn.cursor() as cur:
        cur.execute(
            "SELECT table_name, column_name, data_type FROM information_schema.columns"
            " WHERE table_schema=%s", (schema,))
        cols = defaultdict(set)
        for tb, cn, _dt in cur.fetchall():
            cols[tb].add(cn)
    with conn.cursor() as cur:
        cur.execute(
            "SELECT t.table_name,"
            "  COALESCE("
            "    MAX(CASE WHEN c.column_name='deliverydate' AND c.data_type='date' THEN 'deliverydate' END),"
            "    MAX(CASE WHEN c.column_name='delivery_date' AND c.data_type='date' THEN 'delivery_date' END),"
            "    MAX(CASE WHEN c.column_name='operday'      AND c.data_type='date' THEN 'operday' END),"
            "    MAX(CASE WHEN c.column_name='date'         AND c.data_type='date' THEN 'date' END),"
            "    MAX(CASE WHEN c.column_name='content_date' THEN 'content_date' END))"
            " FROM information_schema.tables t"
            " JOIN information_schema.columns c"
            "   ON c.table_schema=t.table_schema AND c.table_name=t.table_name"
            " WHERE t.table_schema=%s AND t.table_name NOT LIKE %s"
            " GROUP BY t.table_name", (schema, "\\_bak%"))
        tables = {r[0]: r[1] for r in cur.fetchall()}

    def interval_expr(tbl, datecol):
        """SQL counting the distinct dispatch intervals a table holds.

        A sub-hourly report repeats every settlement point / bus / resource per
        interval, so COUNT(*) says nothing about coverage. Count what actually
        identifies an interval instead, cheapest identifier first.

        The identifier must be DATE-QUALIFIED. `hourending` only runs 1..24 and
        an hour+interval pair only 1..96, so counting those alone saturates at
        one day's worth however wide the window is -- divided by the day count
        it then reports a complete table as 1/days full (a complete hourly
        report read as 7%). A full timestamp is already date-qualified; an
        hour-of-day is not, so the date column goes into the key."""
        c = cols.get(tbl, set())
        for name in ("scedtimestamp", "sced_timestamp", "interval_ending",
                     "intervalending", "rtdtimestamp"):
            if name in c:
                return f"COUNT(DISTINCT `{name}`)"
        hour = next((h for h in ("deliveryhour", "hourending", "hour_ending",
                                 "hourbeginning") if h in c), None)
        ival = next((i for i in ("deliveryinterval", "intervalid") if i in c), None)
        day = f"`{datecol}`" if datecol else "''"
        if hour and ival:
            return f"COUNT(DISTINCT CONCAT({day},'-',`{hour}`,'-',`{ival}`))"
        if hour:
            return f"COUNT(DISTINCT CONCAT({day},'-',`{hour}`))"
        return "COUNT(*)"

    def _best(have, rec):
        """Which table speaks for a stem. Multi-report products now land one
        table per CSV member -- NP3-911-ER has 26 -- and the old `info[stem] =
        rec` in table order let the alphabetically last member (24 rows of
        self-arranged RRSUFR) represent the whole family, while NP4-197-M was
        represented by its renamed January archive. Prefer the member still
        arriving, then the one carrying the most rows in the window."""
        if have is None:
            return rec
        key = lambda r: (str(r.get("last") or ""), r.get("rows") or 0)
        return rec if key(rec) > key(have) else have

    freqs = load_frequencies()
    info = {}
    by_table = {}
    members = {}
    for tbl, datecol in sorted(tables.items()):
        stem = "_".join(tbl.split("_")[:2])
        members[stem] = members.get(stem, 0) + 1
        freq = freqs.get("_".join(tbl.split("_")[:3])) or freqs.get(stem) or ""
        rec = {"table": tbl, "date_col": datecol, "freq": freq,
               "expect": expected_per_day(freq), "last": None, "days": 0,
               "rows": 0, "ivals": 0, "per_day": 0.0, "ivals_per_day": 0.0,
               "status": STALE}
        # Same object as the one `_best` may file under the product stem; it is
        # filled in below, so this sees the finished measurement either way.
        by_table[tbl] = rec
        if not datecol:
            rec["status"] = STALE
            info[stem] = _best(info.get(stem), rec)
            continue
        try:
            with conn.cursor() as cur:
                cur.execute(f"SELECT MAX(`{datecol}`) FROM `{tbl}`")
                rec["last"] = cur.fetchone()[0]
                cur.execute(
                    f"SELECT COUNT(*), COUNT(DISTINCT `{datecol}`), "
                    f"{interval_expr(tbl, datecol)} FROM `{tbl}` "
                    f"WHERE `{datecol}` >= %s", (cutoff,))
                rec["rows"], rec["days"], rec["ivals"] = cur.fetchone()
        except Exception as e:                       # odd column type, etc.
            rec["note"] = str(e)[:80]
            info[stem] = _best(info.get(stem), rec)
            continue

        if rec["days"]:
            rec["per_day"] = rec["rows"] / rec["days"]
            # Intervals are counted across the whole window, so per-day coverage
            # is capped at the cadence: 300 distinct timestamps over 14 days is
            # ~21 a day, not 300.
            rec["ivals_per_day"] = rec["ivals"] / rec["days"]
        # A report is READY when it is still arriving AND each day it covers is
        # reasonably complete against its own published cadence.
        fill = min(1.0, rec.get("ivals_per_day", 0) / rec["expect"]) if rec["expect"] else 0
        fresh = rec["days"] >= max(2, window_days // 3)
        if not rec["days"]:
            # An event-driven report has nothing to publish until ERCOT issues
            # the event, and price corrections land a handful of times a year.
            # An empty window means "nothing happened", not "the feed broke" --
            # but STALE is what the website's panel disables, so reporting it
            # that way greyed out a topic whose table holds good history and
            # buried the genuinely broken feeds among the merely dormant ones.
            # `last` comes from an unfiltered MAX(), so it is the newest date in
            # the whole table: non-null means there IS something to chart.
            rec["status"] = (QUIET if event_driven(rec["freq"]) and rec["last"]
                             else STALE)
        elif rec["expect"] > 1 and fill < 0.5:
            rec["status"] = PARTIAL
        elif not fresh:
            rec["status"] = PARTIAL
        else:
            rec["status"] = READY
        rec["fill"] = fill
        info[stem] = _best(info.get(stem), rec)
    # How many tables share this stem, so the catalogue can say "1 of 26" rather
    # than quietly describing a family by one member.
    for stem, rec in info.items():
        rec["members"] = members.get(stem, 1)
    return info, by_table


def resolve(info, by_table, key):
    """The measurement a topic source stands for, or None if nothing matches.

    A two-segment product stem hits `info` directly. Anything longer is matched
    as a prefix against real table names and must land on exactly one: an
    ambiguous prefix returns None and shows up as a missing source in the
    document, which is the honest answer and louder than silently charting the
    wrong member."""
    rec = info.get(key)
    if rec is not None:
        return rec
    hits = [t for t in by_table if t.startswith(key)]
    if len(hits) != 1:
        return None
    # `members` counts a product's reports; a named table is one report.
    return dict(by_table[hits[0]], members=1)


def product_stem(key):
    """np4_196_m_pricecorrection_dam_spp -> np4_196, so a topic that names a
    table still counts as covering its product in the orphan list."""
    return "_".join(key.split("_")[:2])


def slug(title):
    """Stable id for a topic. A generated chart card re-requests its data with
    this, so it must not drift when the title is lightly reworded -- keep the
    rule dumb and obvious."""
    out = []
    for ch in title.lower():
        if ch.isalnum():
            out.append(ch)
        elif out and out[-1] != "-":
            out.append("-")
    return "".join(out).strip("-")


def catalogue(info, by_table, window_days):
    """The machine-readable half: what the website's panel reads.

    Carries the *measurement* (status, fill, last seen, cadence) and the
    resolved table names. It deliberately does NOT carry column shapes --
    chart_builder.php introspects those live, because a seeder normalization
    can change a column between two weekly runs and a stale option list draws
    a chart of nothing."""
    cats = []
    for cat, topics in TOPICS:
        out = []
        for title, stems, note in topics:
            srcs = []
            for stem in stems:
                rec = resolve(info, by_table, stem)
                if not rec:
                    srcs.append({"stem": stem, "table": None, "status": MISSING,
                                 "fill": None, "last": None, "freq": None,
                                 "expect": None, "date_col": None})
                    continue
                srcs.append({
                    "stem": stem,
                    "table": rec["table"],
                    "date_col": rec.get("date_col"),
                    "status": rec["status"],
                    "fill": round(rec["fill"], 4) if rec.get("fill") is not None else None,
                    "last": rec["last"].isoformat() if rec.get("last") else None,
                    "freq": rec.get("freq") or None,
                    "expect": rec.get("expect"),
                    # >1 when the product posts several reports under one id and
                    # each lands in its own table (NP3-911-ER: 26). `table` is
                    # then the freshest member, not the only one.
                    "members": rec.get("members", 1),
                })
            # A topic is only as ready as its weakest source.
            worst = max((x["status"] for x in srcs), key=lambda st: RANK[st])
            fills = [x["fill"] for x in srcs if x["fill"] is not None]
            out.append({
                "id": slug(title),
                "title": title,
                "category": cat,
                "note": note or None,
                "status": worst,
                "fill": min(fills) if fills else None,
                "last": min([x["last"] for x in srcs if x["last"]], default=None),
                "tables": [x["table"] for x in srcs if x["table"]],
                "sources": srcs,
            })
        cats.append({"name": cat, "topics": out})
    n = sum(len(c["topics"]) for c in cats)
    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "window_days": window_days,
        "topic_count": n,
        "categories": cats,
    }


def render(info, by_table, window_days):
    now = datetime.now()
    lines = []
    w = lines.append

    w("# Chart Topics — Power.Talks / Stats Illustrator")
    w("")
    w(f"_Generated by `Database Codes/gen_chart_topics.py` on "
      f"{now:%Y-%m-%d %H:%M}. Status is measured over the last {window_days} days "
      f"against each report's own published cadence — do not edit by hand; "
      f"edit `TOPICS` in the generator and re-run._")
    w("")

    # Headline counts
    tally = defaultdict(int)
    for _cat, topics in TOPICS:
        for name, stems, _note in topics:
            sts = [(resolve(info, by_table, s) or {}).get("status", MISSING)
                   for s in stems]
            tally[max(sts, key=lambda s: RANK[s])] += 1
    total = sum(tally.values())
    w(f"**{total} chart topics** across {len(TOPICS)} categories — "
      f"{tally[READY]} ready, {tally[PARTIAL]} partial, {tally[QUIET]} quiet, "
      f"{tally[STALE]} stale, {tally[MISSING]} with no table yet.")
    w("")
    w("A topic is only as ready as its weakest source table. *Partial* almost "
      "always means a sub-hourly report is holding a fraction of its intervals, "
      "not that the data is unavailable upstream. *Quiet* is an event-driven "
      "report that holds history but published nothing in the window — ERCOT "
      "issued no such event, which is working as intended. *Stale* is the one "
      "that wants attention: a report on a schedule that has stopped arriving.")
    w("")

    used = set()
    for cat, topics in TOPICS:
        w(f"## {cat}")
        w("")
        w("| Topic | Status | Sources | Note |")
        w("|---|---|---|---|")
        for name, stems, note in topics:
            sts, bits = [], []
            for s in stems:
                used.add(s)
                used.add(product_stem(s))
                rec = resolve(info, by_table, s)
                if not rec:
                    sts.append(MISSING)
                    bits.append(f"`{s}`?")
                    continue
                sts.append(rec["status"])
                if rec["expect"] > 1 and rec.get("fill") is not None:
                    bits.append(f"`{s}` {rec['fill']*100:.0f}%")
                else:
                    bits.append(f"`{s}`")
            worst = max(sts, key=lambda s: RANK[s])
            w(f"| {name} | {MARK[worst]} | {', '.join(bits)} | {note} |")
        w("")

    # Anything in the schema no topic claims yet — this is how the catalogue grows.
    orphans = sorted(k for k in info if k not in used and k not in NON_REPORT)
    if orphans:
        w("## Tables no topic covers yet")
        w("")
        w("New EMIL products land here automatically. Promote one by adding it "
          "to `TOPICS` in the generator.")
        w("")
        w("| Table | Status | Last date | Cadence |")
        w("|---|---|---|---|")
        for s in orphans:
            r = info[s]
            w(f"| `{r['table']}` | {MARK[r['status']]} | {r['last'] or '—'} | {r['freq'] or '—'} |")
        w("")

    # Full measurement appendix
    w("## Coverage detail")
    w("")
    w(f"Rows and days measured over the last {window_days} days. *Fill* is "
      f"rows per day against the cadence the report publishes at, so a "
      f"5-minute report wants 288 a day and an hourly one 24.")
    w("")
    w("| Table | Status | Last date | Cadence | Days | Rows/day | Intervals/day | Fill |")
    w("|---|---|---|---|---|---|---|---|")
    for s in sorted(info, key=lambda k: (RANK[info[k]["status"]], k)):
        r = info[s]
        fill = f"{r.get('fill', 0)*100:.0f}%" if r["expect"] > 1 else "—"
        iv = f"{r.get('ivals_per_day', 0):.0f} / {r['expect']}" if r["expect"] > 1 else "—"
        w(f"| `{r['table']}` | {MARK[r['status']]} | {r['last'] or '—'} | "
          f"{r['freq'] or '—'} | {r['days']} | {r['per_day']:.0f} | {iv} | {fill} |")
    w("")
    return "\n".join(lines) + "\n"


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14,
                    help="recency window in days (default 14)")
    ap.add_argument("--stdout", action="store_true",
                    help="print the document instead of writing it")
    args = ap.parse_args()

    cfg = db_config()
    conn = pymysql.connect(host=cfg["host"], user=cfg["user"],
                           password=cfg["password"], database=cfg["database"],
                           port=int(cfg["port"]))
    try:
        info, by_table = survey(conn, args.days)
    finally:
        conn.close()

    doc = render(info, by_table, args.days)
    if args.stdout:
        sys.stdout.write(doc)
        return 0
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write(doc)
    ready = doc.count("| READY |")
    print(f"Wrote {OUT_PATH}")
    # `info` is keyed by stem, not by table: a multi-report product contributes
    # one entry for many tables (np3_911 -> 26), so calling this a table count
    # read as "97 tables" while the schema held 131.
    n_tbl = sum(r.get("members", 1) for r in info.values())
    print(f"  {len(info)} report stems measured over {n_tbl} tables, "
          f"{ready} topic row(s) ready")

    # Second output, same run: the website's topic list.
    cat = catalogue(info, by_table, args.days)
    os.makedirs(os.path.dirname(JSON_PATH), exist_ok=True)
    with open(JSON_PATH, "w", encoding="utf-8") as f:
        json.dump(cat, f, indent=1, ensure_ascii=False)
    by = defaultdict(int)
    for c in cat["categories"]:
        for t in c["topics"]:
            by[t["status"]] += 1
    print(f"Wrote {JSON_PATH}")
    print(f"  {cat['topic_count']} topics in {len(cat['categories'])} categories "
          f"({by[READY]} ready, {by[PARTIAL]} partial, {by[QUIET]} quiet, "
          f"{by[STALE] + by[MISSING]} stale)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
