---
name: ERCOT-Public-API-Daily-Data-Tables-Update
description: Daily maintenance of the stats_illustrator MySQL database that mirrors ERCOT EMIL DATA products. Refreshes the product catalog, creates a table for every DATA product across all posting frequencies (5-minute, 15-minute, hourly, daily, per-SCED, per-DAM/RUC run — RTD products excluded), uploads the latest day's rows into each table (idempotent), and rebuilds the DATA-products -> table checklist. Wired into the 2 AM "Power.Talks Daily Refresh" scheduled run.
trigger: When the user asks to update/refresh the ERCOT data tables, create tables for ERCOT DATA products, upload the latest ERCOT report data to MySQL, refresh stats_illustrator, or run/repair the daily ERCOT table build. Also when re-assessing which EMIL DATA products do or don't have a database table.
---

# ERCOT Public API — Daily Data Tables Update

Keeps the `stats_illustrator` MySQL schema in step with the ERCOT EMIL **DATA**
product catalog: one relational table per report, kept current with the latest
day's postings. Runs every night as part of the 2 AM refresh, and can be run by
hand for a repair or a one-off date.

## What "DATA products" are

The EMIL catalog (`Documents Database/ERCOT.PUBAPI/emil_products_latest.json`,
written by the *List EMIL Products* skill) tags each product with a
`contentType`. The **`DATA`** ones are the row-structured CSV reports that map
cleanly to SQL tables; the rest (reports, notices) are out of scope here.

## Scope decisions baked into the scripts

- **All frequencies are seeded** — from `Chron - 5 Minutes` and
  `Chron - 15 Minutes` up through `Chron - Hourly` and `Chron - Daily`, plus the
  event-driven `Event - Per SCED Run` / `Per DAM Run` / `Per HRUC/DRUC/WRUC Run`
  reports.
- **RTD products are excluded entirely.** A product is treated as RTD — never
  listed, never given a table — if its `generationFrequency` is
  `Event - Per RTD Run` (`NP6-325-CD`, `NP6-329-CD`) **or** its `name` contains
  an `RTD` token (`NP6-970-CD` "RTD Indicative LMPs", which posts on a 5-minute
  chron). The rule lives in `_is_excluded` (`EXCLUDE_MARKERS` + `NAME_EXCLUDE_RE`)
  in `seed_data_product_tables.py` and in the matching `_rtd()` filter in
  `gen_data_products_checklist.py` — keep the two in agreement.

## The two loaders (why sub-hourly is different)

`seed_data_product_tables.py` picks a path per product:

| Path | Applies to | How it loads |
|------|-----------|--------------|
| **daily** (`_seed_daily`) | daily / hourly / event reports | One posting holds the whole content day. It finds the newest posting containing `--date`, keys the table on that report's own DATE column, and reloads just that content-date. |
| **multi-report** (`_seed_latest_multi`) | products in `MULTI_MEMBER` | See below: one EMIL id, several reports. Loads **every** `.csv` member of a posting, each into its own table. |
| **high-freq** (`_seed_highfreq`) | 5-min, 15-min, per-SCED (`HIGHFREQ_MARKERS`) | These post a small slice every few minutes, so chasing a specific past day would blow the download budget. It ingests the **newest `HF_POSTINGS` (24) postings** — the current rolling window — keeps every column verbatim (the interval timestamp is preserved as text so sub-hour resolution survives), and adds a derived `content_date` DATE for indexing/dedup. |

Both paths are **idempotent**: they DELETE the content-date(s) they're about to
load before inserting, so re-running never duplicates rows. Tables use a
surrogate `id` PK (report natural keys differ), a `posted_datetime` column from
the archive posting, `loaded_at`, and an index on the content-date column.

> Note on high-freq coverage: a nightly high-freq run captures roughly the last
> ~2 hours of 5-minute data (24 postings), not a full historical day. That's a
> deliberate bound to keep the nightly job fast. For a full historical backfill
> of one report, use `backfill_report_archive.py` (as done for NP3-560-CD).

## One EMIL id is not one table

Some products post **several distinct reports under a single EMIL id**, and the
original loader took the *first* `.csv` member of the zip. That assumption cost
eleven weeks of data before anyone noticed, because the failure was invisible
(see the exit-code contract below).

| Product | What the posting really contains |
|---|---|
| **NP3-911-ER** 2-Day DAM AS Reports | **27 CSVs in one zip**: aggregated DAM AS offers, cleared AS, self-arranged AS — each × 9 services (REGUP, REGDN, NSPIN, NSPNM, RRSPFR/UFR/FFR, ECRSS, ECRSM). ~34,000 rows a day. |
| **NP4-197-M** RTM Price Corrections | One member per posting, but a **different correction type each time**: SPLMP, EBLMP, SOGLMP, SOGPrice, SPP, ShadowPrice, MCPC_SCED, MCPC_SPP. |

Three rules came out of it:

- **Never trust the first member.** NP3-911-ER's first member is
  `2d_Agg_DAM_AS_Offers_NSPNM`, which is **empty every single day** — Non-Spin
  Non-Modeled is rarely offered. The loader read an empty report, paged back to
  an older posting, and then collided with the table it had built from a
  different member: `Unknown column 'total_self_arranged_as_ecrss'`.
- **A member *name* is not a table identity either.** ERCOT changes a file's
  columns while keeping its name — NP4-197-M's EBLMP file went from
  `(electricalbus, lmporiginal, lmpcorrected)` to capped/uncapped variants. So
  `resolve_layout_table()` compares the CSV's columns against the table's and
  sends a non-matching layout to `<tbl>_v2`, `_v3`, … One table per member
  **layout**, not per member name.
- **`MULTI_MEMBER` maps emil → postings to walk per run**, because the two
  products need opposite breadth. NP3-911-ER is `1`: one posting is a whole day
  of all 27 members. NP4-197-M is `25`: each posting is a different report, so
  stopping at the first would load one layout and never see the other seven.

Adding a multi-report product means adding it to `MULTI_MEMBER` with a posting
budget — not extending `download_csv`, which single-report products rely on.

Before trusting any new product, look inside one posting first:

```python
z = zipfile.ZipFile(io.BytesIO(r.content))
for n in z.namelist():
    rows = list(csv.reader(io.StringIO(z.read(n).decode("utf-8", "replace"))))
    print(n, len(rows) - 1, rows[0] if rows else [])
```

If that prints more than one `.csv`, or the first one has 0 data rows, it is a
multi-report product.

## Exit codes: a step that loads nothing must not return 0

`run_routine.py` reads `0 -> OK`, `3 -> BUDGET`, `5 -> DEADLINE`, anything else
`-> FAIL(n)`. A FAIL does not abort the run; it is counted in the summary.
BUDGET and DEADLINE are both "stopped on purpose with work left" and are tallied
apart from failures.

The seeder used to return 0 unconditionally, so the routine printed `-> OK`
directly beneath its own `Seeded 28/30` line and two products stayed broken from
early September to 2026-11-24. It returns 1 when any product's status starts with
`error:` -- and, since 2026-11-26, also for the statuses that report success while
loading nothing:

| Status | Why it is a failure |
|---|---|
| `date-not-found` | asked for a day and no posting carried it |
| `no-archives` | the product listed no postings at all in the window |
| `empty` | a posting was found and held no rows |
| `cap-*` | gave up after MAX_DOWNLOADS without a match |
| `Seeded 0/N` | the pass attempted a load and loaded nothing (2026-09-07 did this and exited 0) |

Deliberate skips stay silent and still exit 0: `delayed-skip`, `late-skip`,
`exists-skip`, `curated-skip`, `rtd-excluded` and `retired` are decisions, not
failures. `Seeded 0/N` only fails when at least one product was actually
attempted — a pass made up entirely of skips decided there was nothing to fetch
and says so.

### The 05:50 products: `late-skip`, not `date-not-found`

NP6-344/345/346 (Actual System Load by study area / weather zone / forecast
zone) post content day D at **05:50 on D+1**, hours after the 01:00 routine has
asked for day D. The file does not exist yet, so coming back empty is the
correct answer, not a fault.

This bit twice, in opposite directions:

1. From 2026-11-08 the pass printed `date-not-found` and exited 0, so the
   routine wrote `-> OK` over three dead tables for eighteen days.
2. Making barren statuses exit 1 on 2026-11-26 closed that blind spot but then
   reported `FAIL(1)` *every night* for a race that was expected and already
   handled. A nightly failure that is always benign is how a real one gets
   missed.

Since 2026-12-21 the `--date` pass skips a `LATE_PUBLISH` product **only while
its posting is genuinely not due yet** (`_late_publish_due`), printing
`late-skip  (posts 05:50 on <date>; heal pass owns it)` and exiting 0. Step 4's
`--auto` heal pass loads day D from the D+1 posting on the following night, and
has done so without a miss since 2026-10-15.

The guard is time-aware, not a blanket exemption:

| Situation | Behaviour |
|---|---|
| 01:00 routine asks for yesterday | `late-skip`, exit 0 — heal pass takes it tomorrow |
| Hand run after 05:50 for yesterday | loads normally |
| Hand backfill of an old day | loads normally |
| Posting **is** due and still missing | `date-not-found`, exit 1 — a real failure |

The publish clock is read back from the catalogue's `lastPostDatetime`, not
hard-coded, so if ERCOT moves the 05:50 slot nothing needs editing; only
*membership* of `LATE_PUBLISH` is a human judgement. If a `date-not-found`
appears for a product that turns out to publish after the run, add it to
`LATE_PUBLISH` rather than widening the barren-status rule.

## Order: market data runs FIRST

The PUBAPI block used to be steps 44-46 of 55, behind every AI summarisation
step. On 2026-11-04 the run was cut off at step 20 and that night's market data
was simply lost; the same happened on 11-05 and 10-14, and 28 nights with no run
at all in September compounded it into a 29-day hole across 84 tables. Since
2026-11-26 the block is steps 1-5 of 56. Summaries can be regenerated from
documents already on disk; a day of ERCOT postings cannot be regenerated once it
ages out of the archive.

Note that moving it earlier does NOT help the 05:50 reports -- it puts the run
further ahead of their posting time, not closer. `--auto` is what recovers those.

## The daily job (four steps, in order)

These run automatically inside `Database Codes/run_routine.py` on a full run
(the ERCOT PUBLIC API block), between the market/stakeholder tracks and the web
rebuild:

1. **Refresh the catalog** — `list_emil_products.py --quiet`
   rewrites `emil_products_{<date>,latest}.json/csv`.
2. **Seed / upload tables** — `seed_data_product_tables.py --date <yesterday>
   --all --reseed-existing`. `--all` covers every DATA product (RTD excluded);
   `--reseed-existing` makes it both **create** missing tables and **upload**
   the new day into tables that already exist. `<yesterday>` is computed in
   `run_routine.py` as the most recently complete content day. The **delayed
   set** (see below) is skipped here (`delayed-skip`) so this pass doesn't waste
   downloads failing on reports that never publish yesterday's data.
3. **Refresh the delayed set** — `seed_data_product_tables.py --latest --delayed
   --reseed-existing` reloads the disclosure / correction / as-needed reports
   from each one's most recent available posting.
4. **Rebuild the checklist** — `gen_data_products_checklist.py --quiet` rewrites
   `data_products_table_checklist_{<date>,latest}.csv` and upserts the
   `data_products_table_checklist` DB snapshot, labelling each product's
   `in_database` / `existing_table`.

This job is registered under the Windows task **"Power.Talks Daily Refresh"**
(2 AM) via `run_routine.py`; no separate task is needed.

### Not part of this job: CRR auction results

One more data step runs in the same block of `run_routine.py`, immediately after
the heal pass, but it is **not** a Public Data API step and nothing here applies
to it: `ercot_mis/load_crr_auctions.py`. CRR auction results are not carried by
`api.ercot.com` at all (CRR is published on the "Public, EWS" channel, whose
programmatic route needs a digital certificate), so that loader scrapes the
anonymous `www.ercot.com/misapp/` mirror instead — no credentials, no EMIL
catalog, no backfill lock, and it writes only the `crr_*` tables.

It is idempotent against its own `crr_auction` catalog, so a night with no new
auction costs ~3.4 s. ERCOT posts roughly two auctions a month (one monthly,
one long-term sequence); a night that finds one costs a 25-35 MB zip and a few
minutes. See the `power-trades` skill in the sibling Power.Trades project for
the table catalog and the report IDs.

### Backfill lock

All three PUBAPI load steps yield to a running historical backfill so they don't
fight over the same tables and the ERCOT rate limit. `backfill_all_reports.py`
writes `Documents Database/STATS.ILLUSTRATOR/_backfill.lock` (refreshing its
mtime as it works); a `seed_data_product_tables.py` run -- or another
`backfill_all_reports.py` run -- sees a **fresh** lock and skips with a message.
A lock older than `LOCK_STALE_SECONDS` (30 min) means the backfill died and is
ignored automatically. Force either through with `--ignore-backfill-lock`.

Three rules the lock earned the hard way on 2026-11-27, when the August window
was still running at 01:09 as the routine started:

- **The lock is owned.** `remove_lock()` deletes it only if the recorded pid is
  the caller's. It used to delete whatever it found, so the heal step released
  the August backfill's lock when it finished at 01:23 and left 23 hours of
  backfill running with nothing protecting it.
- **The heal yields too.** Step 4 is `backfill_all_reports.py`, and it did not
  check the lock before -- it wrote its own over the backfill's. The seeds
  skipped correctly that night (printing `-> OK in 0.3s` twice), so the only
  reason no data was lost is that the heal happened to cover the same ground:
  `38/38 reports, 97 postings`.
- **The lock is written atomically** (temp file + `os.replace`). A plain
  `open("w")` truncates first, and a reader landing in that window read an empty
  file as "no lock".

Staleness, not `os.kill(pid, 0)`, is the liveness test. On Windows `os.kill`
does not probe -- it calls `TerminateProcess` -- so a naive liveness check would
kill the very backfill it was asking about.

## Filling a hole: backfill_all_reports.py

The nightly passes only ever move forward. `--date` asks for yesterday and
`--latest --delayed` takes the newest posting; neither repairs a day that was
missed. `backfill_all_reports.py` is the repair tool, and four of its behaviours
will bite if you do not know them.

**It yields the nightly run, so schedule around it.** Both seed steps skip
entirely while `Documents Database/STATS.ILLUSTRATOR/_backfill.lock` is fresh,
and the backfill refreshes that lock every 25 postings. A backfill still running
when the routine reaches the seed steps costs that night's data for all 98
products. Use `--deadline HH:MM`: it saves state, releases the lock and exits
**5**, so the caller can tell a deadline stop from a clean finish.

`--deadline HH:MM` resolves to the NEXT occurrence of that time, so a step that
starts at 01:03 with `--deadline 00:30` gets a 23-hour runway, not a 27-minute
one. A script running several windows in turn must therefore stop on exit 5
instead of starting the next one -- which is what `run_backfill_windows.sh` does
(and what the old `run_phase1.sh` did not, on 2026-11-27).

**Windows are POSTED dates, not content dates**, and the two differ by a day in
both directions: a day-ahead report posts the day before the day it describes, a
next-morning actuals report the day after. Open the window a day wider on each
side than the content days you want.

**`--one-per-day` is what you want, and it is not literally one per day.** The
flag keeps the last posting of each posted day, which is 9.4x fewer downloads
than every posting and leaves the filled days the same shape as the days the
nightly seeder writes either side of them. But a posting is not one content day:
GEN-55's 11-05 file carries 11-04, 11-05 and 11-06, and a seven-day forecast
carries seven, so a week of posted days leaves three to seven copies of each
content day. `collapse_window()` runs automatically after each report and folds
each content day down to its newest posting. It deletes only rows posted inside
the window -- never anything older -- because the July 2026 backfill deliberately
kept every forecast vintage, and a rule that merely kept "the newest per content
day" proposed deleting 224,775 of np3_161's legitimate vintages.

**State is per window.** `_backfill_all_state.json` records which windows have
been pre-cleared and which docIds are loaded. The pre-clear DELETE is bounded to
its own window; it used to be `WHERE posted_datetime >= since` with no upper
bound, which on a report with no state file would have deleted everything from
`since` to today and reloaded only the window.

Two sets of products it refuses:

- `MULTI_MEMBER_SKIP` (NP3-911-ER, NP3-906-EX, NP4-197-M). This loader still
  calls `download_csv()`, which returns the first `.csv` member, and
  `find_table()`, which returns the alphabetically first table -- so it would
  write one member's rows into another member's table. `--include-giants` does
  not override this. Teaching it `download_members()` + `resolve_layout_table()`
  is the fix.
- `BACKFILL_EXCLUDE`, the six reports whose postings run to ~1.5M rows each.

**NP3-560-CD cannot go through this tool at all**, and the failure is silent.
Its table was built by `backfill_report_archive.py` with hand-written column
names (`delivery_date`, `hour_ending`, `system_total`), while the generic path
matches CSV headers through `_snake()`, which produces `deliverydate`,
`hourending`, `systemtotal`. Every unmatched column is inserted as NULL and
nothing errors. It needs a column alias map before it can be wired into the
routine.

### Self-heal: `--auto`

`--auto` asks each table for its own newest content day and fills forward from
there, one posting per day, at most `--max-days` (default 10). On a healthy
night that is roughly forty `SELECT MAX()` queries and no downloads at all; the
night after a miss it loads exactly the days that were missed. It is step 4 of
the routine.

It fills from the OLDEST missing day forward, deliberately. Capping by jumping
the window to the last ten days heals a one-night miss but strands everything
older behind a table that now reports itself current -- NP3-560-CD, 91 days
behind, would have had ten days restored and 81 abandoned. Walking forward
closes a long hole a chunk per night.

Scope is tier B minus the delayed set, because a 60-day disclosure is always
~61 days "behind" by design and `--latest` already keeps it current.

#### Interior gaps: the watermark hides them

Filling forward from `MAX(content_date)` only ever repairs the TRAILING edge. It
cannot see a hole behind the watermark, and step 2 of the routine pins that
watermark to yesterday on every healthy night, so after any multi-night outage
the hole is permanent and silent.

2026-12-17..19 is the case that proved it. The machine slept from 12-16 21:03
and never woke -- `powercfg` has **Allow wake timers enabled on AC but disabled
on DC**, so the 01:00 trigger could not fire on battery, and the battery then
died (unexpected shutdown logged 12-19 15:42). Three nights missed. On 12-20,
*hours after* the outage, the heal pass reported **3 of 41 reports behind** --
only the three 05:50 late-publishers -- while **31 tables quietly kept holes**.
The `--date` pass had already loaded 12-19 and moved every watermark past the
damage.

So `heal_window()` now reports two kinds of work:

| Kind | What it means |
|---|---|
| `Nd behind` | trailing edge — days after the newest the table holds |
| `N interior gaps (a..b)` | days with **no rows at all** behind the watermark |

A day counts as an interior gap only if the report has rows both before and
after it. The "before" evidence may come from `ANCHOR_DAYS` (7) before the
lookback, or a hole starting exactly at the lookback edge would have nothing in
front of it — with `--max-days 10` on 12-22 that would have caught a 12-16..19
outage but hidden a 12-12..15 one.

**Empty days that are supposed to be empty.** Plenty of these reports post only
when something happens (`Chron - Hourly, when needed`, event triggers), so a day
with no rows is their normal. Each interior day is therefore asked for **once**:
if it is still empty after the attempt, it is recorded in that report's own
state file under `heal_tried` and never asked for again. A day the attempt
actually filled is never recorded, so it stays eligible if it empties again.
Without that memory this pass would re-download the same empty day every night
forever. The first run after this change is the expensive one — every sparse
report spends one attempt per empty day before the memory settles.

Horizon: a hole older than `--max-days` is out of scope by design and belongs to
an explicit `--since/--until` backfill, not to a nightly heal.

> Presence is read with `SELECT DISTINCT <content_date>`, not a `COUNT(*)` per
> day. A day with no rows simply does not come back, and on the content-date
> index it is an index-only scan — which matters because NP4-212-CD alone
> carries ~185k rows a day and this runs for every report every night.

`--auto` also retires the 05:50 problem without a special case: NP6-344/345/346
publish after the routine finishes, so their day lands on the following night's
heal instead of being lost. The `--date` pass no longer reports those three as
failures while it waits — see "The 05:50 products" above. This pass is what
makes `late-skip` safe, so if you ever drop `--auto` from the routine, the three
tables go one day stale per night with nothing complaining.

## Run it by hand

```bash
cd "D:\wamp64\www\Power.Talks\Database Codes\ercot_api"

# Nightly-equivalent: create missing + upload yesterday into all tables
py -3 seed_data_product_tables.py --date 2026-08-27 --all --reseed-existing

# Create only the tables that don't exist yet (skip the ones already built)
py -3 seed_data_product_tables.py --date 2026-08-27 --all

# One specific report
py -3 seed_data_product_tables.py --date 2026-08-27 NP6-345-CD

# Most-recent-available data, ignoring --date (for delayed / as-needed reports:
# 60-day / 2-day / 3-day disclosures, "Event - As Needed"). Loads each report's
# newest posting whatever content-date it carries.
py -3 seed_data_product_tables.py --latest --reseed-existing NP3-966-ER NP1-302

# Re-assess coverage (which DATA products have / lack a table)
py -3 gen_data_products_checklist.py
```

Per-row statuses: `ok`, `exists-skip` (already built, no `--reseed-existing`),
`rtd-excluded`, `curated-skip` (hand-maintained, e.g. NP3-560-CD), `no-archives`,
`date-not-found` (daily path found no posting with that content-date in the
window), `empty`, `not-data`.

### `--date` vs `--latest`

- `--date` (daily/high-freq loaders) is what the nightly run uses — it targets a
  specific content day (yesterday). It fails (`date-not-found`) for reports that
  don't publish that day's data on that day: the 60-day/2-day/3-day disclosures
  and `Event - As Needed` reports.
- `--latest` sidesteps that: it loads each report's newest available posting
  regardless of date (window anchored on the catalog's `lastPostDatetime`, so
  dormant reports still resolve). Use it to (re)build those delayed/as-needed
  tables.

The delayed reports are enumerated in the built-in **`DELAYED`** set
(`seed_data_product_tables.py`), selectable with **`--delayed`**. The nightly
run refreshes them with a dedicated `--latest --delayed --reseed-existing` pass;
the `--all --date` pass skips them (`delayed-skip`). If a new report only builds
via `--latest`, add its EMIL id to `DELAYED`.

```bash
# Refresh the whole delayed set from most-recent postings (nightly-equivalent)
py -3 seed_data_product_tables.py --latest --delayed --reseed-existing
```

### Discontinued products (`DISCONTINUED`)

A product ERCOT has **removed**. No further posting will ever appear, but the
table and the history it already holds stay queryable — so this is *not*
`RETIRED`, which means "table was dropped and is deliberately not rebuilt".

| EMIL | Report | Frozen at | Removed by |
|---|---|---|---|
| `NP3-990-EX` | 60-Day SASM Disclosure Reports | delivery 2025-11-27 | PR447-03 (RTC) |
| `NP4-179-CD` | Total Ancillary Service Offers | delivery 2025-12-05 | PR447-03 (RTC) |

Both were retired by Real-Time Co-optimization. Under RTC, ancillary services
are co-optimized with energy in SCED every five minutes, so the Supplemental AS
Market that NP3-990-EX disclosed no longer exists, and DAM-only AS offer totals
no longer describe how AS are procured. ERCOT's catalogue entry for each ends:
*"Report removed with PR447-03 RTC. Link to remain available until postings have
expired."* Both carry `lastUpdated 2025-12-05` — RTC go-live — and the rows
agree: NP4-179-CD's final posting (2025-12-04 12:34) carries the last pre-RTC
DAM day, and NP3-990-EX's (2026-01-26) carries delivery day 2025-11-27 at the
usual 60-day lag.

What membership changes:

- the seeder skips them in the **bulk** passes (`--all`, `--delayed`,
  `--pilot`) with status `discontinued`, which counts as a deliberate skip and
  cannot fail a run. Before this, the nightly `--latest --delayed` pass
  re-downloaded the same two final postings and rewrote the same rows **every
  night**, and every gap scan reported them as a year-stale hole no repair
  could close.
- `backfill_all_reports.py` drops them from `tier-b`, `--tier all` and
  `--auto`.
- naming one **explicitly** on either script's command line still runs. That is
  deliberate: it is the only route left for pulling more of ERCOT's archive
  into a frozen table (`archiveDuration` is 2555 days for both), and each table
  currently holds just one content day — 106 rows and 24 rows respectively.

They are intentionally left in `DELAYED` as well. Membership there is what makes
the nightly pass print their `discontinued` line, so the log states every night
why two of its reports load nothing; drop them and the skip goes silent.

Check `DISCONTINUED` before treating a stale table as a fault. To find others,
look for `removed with PR` in the catalogue description — as of 2026-12-30 these
two are the only such products of the 121 tracked.

## DB config

Env-var overrides (same names across all three scripts), defaults in
`db_config.json`:

```
STATS_DB_HOST (127.0.0.1)  STATS_DB_USER (root)  STATS_DB_PASSWORD ("")
STATS_DB_NAME (stats_illustrator)  STATS_DB_PORT (3306)
```

Credentials for the ERCOT API come from `ercot_api_credentials.json` (gitignored)
or the `ERCOT_API_*` env vars — see the *List EMIL Products* skill.

## Troubleshooting

- **`date-not-found` on a daily report** → the target date isn't in any posting
  in the `[-8, +1]` day window (report posted late, or the date is too old).
  Try a more recent `--date`, or widen `WINDOW_BEFORE`.
- **A high-freq table only has ~2 hours of data** → expected; see the coverage
  note above. Raise `HF_POSTINGS` for a wider nightly window, or backfill.
- **`cap-60-no-match`** (daily path) → the report's date column isn't being
  detected; check the CSV header and the hints in `DATE_HEADER_HINTS`.
- **`Unknown column '<x>' in 'field list'`** → the product posts more than one
  report layout and the table was built from a different one. Do **not** add the
  column: list the zip's members (snippet above), add the emil to
  `MULTI_MEMBER`, and let each layout get its own table. Retrying cannot help —
  this error is permanent until the layout question is settled.
- **`N table(s) from M posting(s), K empty member(s)`** → normal for a
  multi-report product. An empty member creates no table; it gets one the first
  day it carries data.
- **DB unreachable** → the checklist step degrades gracefully (writes the CSV
  with blank labels); the seed step will error for that product but the batch
  continues. Start WAMP/MySQL and re-run.
- Uses `requests` + `pymysql` (both already installed).
