#!/usr/bin/env python3
"""run_routine.py — One-shot driver for the Power.Talks refresh routine.

Runs the full pipeline end-to-end for both tracks and rebuilds the web page:

  MARKET RULES  (Paper Trails)
    1. download   — scrape ercot.com for new revision-request documents
    2. profile    — (re)build each issue's Profile.json from its documents
    3. summarize  — rebuild stale issue summaries (AI executive summary via
                    the Anthropic key in Windows Credential Manager)
    4. web data   — Documents-Submitted list + Paper Trails status arrays

  STAKEHOLDER MEETINGS  (Meeting Tracks)
    5. download   — scrape ercot.com for new committee-meeting documents
    6. profiles   — per-meeting Profile.json (group + meeting summaries)
    7. manifest   — per-committee _manifest.json for the group homepages
    7b. timeline  — _timeline.json: the +/-1 month stakeholder meeting window
                    behind the Meeting Tracks homepage "Meeting Timelines"
                    right-panel section (includes future, not-yet-held meetings)

  ERCOT PUBLIC API
    8b. emil      — refresh the EMIL product catalog (full run only), rewriting
                    Documents Database/ERCOT.PUBAPI/emil_products_{<date>,latest}.
    8c. tables    — seed/create a stats_illustrator table for every DATA product
                    (all frequencies, RTD excluded) and upload yesterday's rows
                    (seed_data_product_tables.py --all --reseed-existing), then a
                    --latest --delayed pass to refresh the disclosure / as-needed
                    "delayed set" from each report's most recent posting.
    8d. checklist — rebuild the DATA-products -> table checklist from that
                    catalog, labelling which products exist in stats_illustrator
                    (data_products_table_checklist_{<date>,latest}.csv).

  ERCOT MIS (no credentials)
    8c-crr        — load any newly posted CRR auction results into the crr_*
                    tables of stats_illustrator, scraped from the MIS mirror
                    because the Public Data API does not carry CRR
                    (ercot_mis/load_crr_auctions.py). A no-op on nights with no
                    new auction; ERCOT posts roughly two a month.

  REFERENCE
    8e. glossary  — refresh the ERCOT glossary doc from ercot.com/glossary
                    (Database Codes/reference_info/ERCOT_Glossary.md + .json).

  STUDY INDEX
    8f. index     — rebuild Database Codes/study_index/study_index.db, the
                    SQLite+FTS5 tiered retrieval index over the derived layer
                    (issue profiles/summaries, meeting profiles, glossary) that
                    backs the Study-a-Topic skill. Runs after profile/summarize
                    so it never indexes a half-rewritten profile.

    7c. calendar  — ERCOT calendar meeting log: one .log/.json per meeting
                    date (time, status, Webex number/password, webcast link)
                    under ERCOT.STKHDR.MEETS/_calendar_log/ for the recorder
    7d. committees— derive the live committee set from 7c and create a folder
                    for any committee ERCOT has newly stood up

  BUILD
    9. rebuild    — patch the standalone Power.Talks home page bundle
    10. charttopics— re-measure the chart catalogue against the schema and
                    rewrite "Design Documents/Chart Topics.md" plus
                    html/api/chart_topics.json (the website's charting-topic
                    panel). Last, so it sees everything loaded above.

Each step runs as its own subprocess with the correct working directory so the
scripts' relative imports and paths resolve. A failing step is logged and the
routine continues; the final summary lists each step's exit status. Full output
is streamed to the console and appended to a timestamped file under
`Database Codes/logs/`.

Usage:
    py -3 "Database Codes/run_routine.py"                # everything
    py -3 "Database Codes/run_routine.py" --only market  # market rules only
    py -3 "Database Codes/run_routine.py" --only stkhdr  # stakeholder only
    py -3 "Database Codes/run_routine.py" --skip-download # reprocess/rebuild only

Two scheduled tasks share this driver, each with a subscription window to
itself (the plan allows a window per ~5 hours, and until 2026-12-09 only one a
day was ever used):

    01:00  "Power.Talks Daily Refresh"  --skip-backfill   ~2.2 h, incremental
    08:00  "Power.Talks Backfills"      --only backfill    archive catch-up

The split exists because the backfills were 2.67 h of a 4.89 h night inside a
five-hour window -- five minutes of slack, and any late interactive session ate
it. See the comment at the top of build_steps().

Scope is incremental by default (the downloaders only crawl the current year and
skip files already on disk; profiles/summaries only rebuild what changed). For a
full backfill, adjust SINCE_YEAR / ONLY_STALE in the individual scripts.
"""

import argparse
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta

# ─── Paths ───────────────────────────────────────────────────────────────────
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB           = os.path.join(PROJECT_ROOT, "Database Codes")
HTML         = os.path.join(PROJECT_ROOT, "html")
LOG_DIR      = os.path.join(DB, "logs")

MKT_CATS = ["nprr", "nogrr", "pgrr", "rmgrr", "scr", "copmgrr"]

PY = sys.executable  # the interpreter running this driver


def _mkt(sub, script):
    return os.path.join(DB, sub, script)


# ─── Pipeline definition ─────────────────────────────────────────────────────
# Each step: (label, [python-args], cwd). cwd matters because some scripts use
# relative paths (gen_mkt_doc_summaries reads "Documents Database/…") or import
# a sibling module (summarize_* imports anthropic_key; gen_stkhdr_manifest
# imports gen_stkhdr_profiles).
def build_steps(args):
    steps = []

    # Which families of step this run may queue.
    #
    # The four BACKFILL passes are AI catch-up work on the historical archive,
    # not part of the nightly incremental refresh, and they select independently
    # of the two tracks so they can be given a subscription window of their own.
    # Measured 2026-12-08: the backfills were 2.67 h of a 4.89 h night, against
    # a five-hour window opened at 01:00 -- about five minutes of slack, which
    # is why a late-night interactive session starves the routine. Splitting
    # them out puts the night at ~2.2 h and spends the 06:00-18:30 window that
    # no AI task touches, roughly doubling daily backfill throughput at no cost.
    #
    #   --only backfill   the 08:00 "Power.Talks Backfills" task: the four
    #                     BACKFILL passes and nothing else
    #   --skip-backfill   the 01:00 nightly routine: everything else
    #
    # Neither flag changes what the passes do. Both are resumable per document
    # and exit without writing on a spent window, so the two tasks can overlap
    # or be run by hand in any order without double-spending a call.
    do_market = args.only in (None, "market")
    do_stkhdr = args.only in (None, "stkhdr")
    do_backfill = (args.only in (None, "backfill")
                   and not args.skip_backfill and not args.no_ai)
    # Hoisted out of the stkhdr block: the two meeting-document backfill passes
    # live below it now and still need the folder.
    stk = os.path.join(DB, "download_STKHDR_Meets")

    # 1. ERCOT Public API -- market data FIRST.
    #
    # This block used to sit at steps 44-46 of 55, behind every AI summarisation
    # step. On 2026-11-04 the run was cut off at step 20 and the market data was
    # simply lost for that night; the same happened on 11-05 and 10-14, and the
    # 28-night September outage compounded it. Summaries can be regenerated from
    # documents we already hold. A day of ERCOT postings cannot be regenerated at
    # all once it ages out of the archive, so it goes first.
    if args.only is None:
        steps.append(("PUBAPI refresh EMIL product list",
                      [os.path.join(DB, "ercot_api", "list_emil_products.py"),
                       "--quiet"],
                      PROJECT_ROOT))
        # Seed/create a stats_illustrator table for every DATA product (all
        # frequencies, RTD excluded) and upload the prior day's rows into it.
        # --reseed-existing makes it idempotent AND incremental: missing tables
        # are created, existing tables get yesterday's content-date (re)loaded.
        # All three PUBAPI load steps below -- both seeds and the heal -- yield
        # if a historical backfill (backfill_all_reports.py) holds the lock, so
        # they don't contend for tables or the per-account rate limit. The heal
        # only learned to yield on 2026-11-27: until then it wrote its own lock
        # over the running backfill's and deleted it on the way out.
        seed_date = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
        steps.append(("PUBAPI seed/upload DATA-product tables",
                      [os.path.join(DB, "ercot_api", "seed_data_product_tables.py"),
                       "--date", seed_date, "--all", "--reseed-existing"],
                      os.path.join(DB, "ercot_api")))
        # Delayed set: disclosures / corrections / as-needed reports whose content
        # isn't published for `seed_date`. Refresh them from each report's most
        # recent available posting (--latest), which the --date pass skips.
        steps.append(("PUBAPI refresh delayed-set tables (latest)",
                      [os.path.join(DB, "ercot_api", "seed_data_product_tables.py"),
                       "--latest", "--delayed", "--reseed-existing"],
                      os.path.join(DB, "ercot_api")))
        # Self-heal. Every table is asked what its own newest content day is and
        # filled forward from there, one posting per day, at most --max-days
        # back. On a healthy night this is ~40 MAX() queries and zero downloads;
        # after a missed night it loads exactly the days that were missed. It is
        # also what recovers the late-posting reports (NP6-344/345/346 publish at
        # 05:50, after this run finishes, so their day always lands a day later).
        steps.append(("PUBAPI heal recent gaps",
                      [os.path.join(DB, "ercot_api", "backfill_all_reports.py"),
                       "--auto", "--max-days", "10", "--deadline", "05:30"],
                      os.path.join(DB, "ercot_api")))
        # CRR auction results come from the MIS mirror (www.ercot.com/misapp/),
        # NOT the Public Data API, which does not carry CRR at all. So this step
        # shares nothing with the PUBAPI steps above: different host, no
        # credentials, no lock contention -- it only writes the crr_* tables.
        #
        # ERCOT posts one monthly auction and one long-term sequence roughly
        # once a month each, so on most nights this is two listing fetches and
        # ~47 "already loaded" skips: a couple of seconds. When an auction IS
        # new it pulls one or two zips (~25-35 MB) and loads 0.5-0.9M rows, a
        # few minutes. Idempotent, so a repeat night costs nothing.
        #
        # Nightly rather than monthly for the same reason the PUBAPI block runs
        # first: monthly results age out of MIS after ~12 months and nothing
        # else holds them. Missing one posting is cheap; missing it until the
        # window rolls loses that auction permanently.
        steps.append(("MIS load new CRR auction results",
                      [os.path.join(DB, "ercot_mis", "load_crr_auctions.py")],
                      os.path.join(DB, "ercot_mis")))
        # NP3-560-CD is NOT wired in here, deliberately. It is in CURATED_SKIP so
        # neither seed pass touches it, and it went 97 days without a row while
        # ERCOT posted it 26 times a day -- but the generic backfill cannot load
        # it. Its table was built by backfill_report_archive.py with hand-written
        # column names (`delivery_date`, `hour_ending`, `system_total`), while the
        # generic path matches CSV headers through _snake(), which yields
        # `deliverydate`, `hourending`, `systemtotal`. Nothing would error: every
        # unmatched column is simply inserted as NULL. It needs either a column
        # alias map or its own loader scheduled; until then, leaving the table
        # stale is better than filling it with nulls.
        # Rebuild the DATA-products -> table checklist from the freshly written
        # catalog, labelling which products already exist in stats_illustrator.
        steps.append(("PUBAPI refresh DATA-products table checklist",
                      [os.path.join(DB, "ercot_api", "gen_data_products_checklist.py"),
                       "--quiet"],
                      PROJECT_ROOT))


    if do_market:
        # 1. Download
        if not args.skip_download:
            for c in MKT_CATS:
                steps.append((f"MKT download {c.upper()}",
                              [_mkt("download_MKT_Rules", f"download_ercot_{c}.py")],
                              PROJECT_ROOT))
        # 2. Profile
        for c in MKT_CATS:
            steps.append((f"MKT profile {c.upper()}",
                          [_mkt("profile_MKT_Rules", f"profile_ercot_{c}.py")],
                          os.path.join(DB, "profile_MKT_Rules")))
        # 3. Summarize (AI; ONLY_STALE=True inside each script). Paid Anthropic
        #    API (Haiku 4.5) — skipped under --no-ai to suspend API cost.
        if not args.no_ai:
            for c in MKT_CATS:
                steps.append((f"MKT summarize {c.upper()}",
                              [_mkt("summarize_MKT_Rules", f"summarize_ercot_{c}.py")],
                              os.path.join(DB, "summarize_MKT_Rules")))
        # 3b. Comment-derived sections: ERCOT/IMM Opinions (opinion-table
        #     extraction from the most recent doc/docx) + Stakeholder Key Debates
        #     (AI over participant comment docs). Runs after summarize; summarize
        #     preserves existing values, so this only fills issues that are new or
        #     still missing them (resume-skip inside the script). Paid Anthropic
        #     API — skipped under --no-ai.
        if not args.no_ai:
            for c in MKT_CATS:
                steps.append((f"MKT stakeholder sections {c.upper()}",
                              [_mkt("summarize_MKT_Rules", "gen_stakeholder_sections.py"),
                               c.upper(), "--all"],
                              os.path.join(DB, "summarize_MKT_Rules")))
        # 4. Web data for Paper Trails
        steps.append(("MKT web: documents-submitted",
                      [os.path.join(DB, "gen_mkt_doc_summaries.py")],
                      PROJECT_ROOT))
        steps.append(("MKT web: paper-trails status arrays",
                      [os.path.join(HTML, "regen_paper_trails_data.py")],
                      HTML))

    # 8e2. Gradual gap backfill. Two passes, both resumable and both capped by
    #      --backfill-budget so a night's AI spend stays inside the subscription
    #      window: first the issues still missing Key Debates (cheap, usually
    #      none), then the per-document reports, which are filled a slice at a
    #      time. Nothing is written for a failed call, so whatever is left over
    #      is simply picked up by the next night.
    if do_backfill and args.backfill_budget > 0:
        for cat in ("NPRR", "NOGRR", "PGRR", "RMGRR", "SCR", "COPMGRR"):
            steps.append((f"BACKFILL key debates {cat}",
                          [os.path.join(DB, "summarize_MKT_Rules",
                                        "gen_stakeholder_sections.py"),
                           cat, "--refill", "--budget", str(args.backfill_budget)],
                          os.path.join(DB, "summarize_MKT_Rules")))
        steps.append(("BACKFILL per-document reports (paced)",
                      [os.path.join(DB, "gen_mkt_doc_summaries.py"),
                       "--ai", "--budget", str(args.backfill_budget)],
                      PROJECT_ROOT))

    if do_stkhdr:
        # 5. Download
        if not args.skip_download:
            steps.append(("STKHDR download (all committees)",
                          [os.path.join(stk, "download_ercot_stkhdr.py")],
                          stk))
        # 6. Per-meeting profiles (script uses a project-root-relative ROOT, so
        #    it must run from PROJECT_ROOT, not its own folder)
        steps.append(("STKHDR meeting profiles",
                      [os.path.join(stk, "gen_stkhdr_profiles.py")],
                      PROJECT_ROOT))
        # 6b. Per-document titles, agenda items and download links for every
        #     meeting document. No AI, no quota, ~1 minute for the whole tree,
        #     and it is what makes a document page show a readable title and a
        #     working download button instead of a raw filename. Must run after
        #     step 6, which creates the Profile.json it writes into.
        steps.append(("STKHDR meeting document index (titles + downloads)",
                      [os.path.join(stk, "gen_stkhdr_doc_summaries.py")],
                      PROJECT_ROOT))

        # 7. Group manifests
        steps.append(("STKHDR group manifests",
                      [os.path.join(stk, "gen_stkhdr_manifest.py")],
                      stk))

        # 7b. Meeting Timelines feed — the rolling +/-1 month window of
        #     stakeholder meetings shown in the Meeting Tracks homepage right
        #     panel. Re-scrapes each committee landing page for scheduled
        #     (future) meetings, which the document downloader never sees, and
        #     writes ERCOT.STKHDR.MEETS/_timeline.json. Imports the downloader
        #     for the committee registry, so it runs from the stk folder.
        steps.append(("STKHDR meeting timeline feed",
                      [os.path.join(stk, "gen_stkhdr_timeline.py"), "--quiet"],
                      stk))

        # 7c. ERCOT calendar meeting log — reads ercot.com/calendar and every
        #     upcoming meeting page, writing one log (.log + .json) per meeting
        #     date with time, status, Webex link/number/password and webcast
        #     link, under ERCOT.STKHDR.MEETS/_calendar_log/. Re-checks every run
        #     because ERCOT posts Webex numbers/passwords close to the date.
        #     Feeds the meeting-recording agent.
        steps.append(("STKHDR calendar meeting log",
                      [os.path.join(stk, "ercot_calendar_logger.py"), "--quiet"],
                      stk))

        # 7d. Committee sync — derives the live committee set from the calendar
        #     log just written and creates ERCOT.STKHDR.MEETS/<ACRONYM>/ for any
        #     committee ERCOT has stood up since the downloader's COMMITTEES
        #     dict was last edited, so its meetings and recordings are filed
        #     under their own folder instead of _unfiled. Must run AFTER 7c,
        #     which is what gives it the verified committee names.
        steps.append(("STKHDR committee sync (new committees -> folders)",
                      [os.path.join(stk, "committee_registry.py"),
                       "--create", "--quiet"],
                      stk))


    # 6c/6d. Executive summaries for meeting documents, split by era and by
    #     model. 32,887 readable documents is too many for one tier: Opus in
    #     lean mode costs $0.0501 a call, Haiku $0.00093 -- 54x less -- so
    #     the archive runs on Haiku (the whole of it in roughly a month at
    #     1,000 calls a night) and the current year, the part anyone
    #     actually opens, runs on Opus.
    #
    #     The archive pass goes FIRST on purpose. If an earlier Opus step
    #     has eaten the subscription window, whatever is left should go to
    #     the cheap pass that clears thousands of documents, not to the
    #     expensive one that clears forty. Both resume per document and both
    #     exit 2 without writing anything on a spent window, so a bad night
    #     costs a night and nothing else.
    if do_backfill and args.meeting_doc_budget > 0:
        steps.append((f"BACKFILL meeting documents, archive (haiku, "
                      f"{args.meeting_doc_budget})",
                      [os.path.join(stk, "gen_stkhdr_doc_summaries.py"),
                       "--ai", "--model", "haiku",
                       "--until", f"{datetime.now().year - 1}-12-31",
                       "--budget", str(args.meeting_doc_budget)],
                      PROJECT_ROOT))
    if do_backfill and args.meeting_doc_live_budget > 0:
        steps.append((f"BACKFILL meeting documents, current year (opus, "
                      f"{args.meeting_doc_live_budget})",
                      [os.path.join(stk, "gen_stkhdr_doc_summaries.py"),
                       "--ai", "--model", "opus",
                       "--since", f"{datetime.now().year}-01-01",
                       "--budget", str(args.meeting_doc_live_budget)],
                      PROJECT_ROOT))

    # 8e. Reference: refresh the ERCOT glossary doc from ercot.com/glossary
    #     (full run only; independent of the market/stkhdr/API tracks). Writes
    #     Database Codes/reference_info/ERCOT_Glossary.md (+ .json).
    if args.only is None:
        steps.append(("REFERENCE refresh ERCOT glossary",
                      [os.path.join(DB, "reference_info", "update_ercot_glossary.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 8e-bis0. Reference: enforce the three laws of the keyword vocabulary --
    #     generic terms only, one concept per term, no overlapping coverage.
    #     Runs before the build so a bad hand-edit is reported on its own line
    #     rather than as a confusing failure further down; build_keywords_json
    #     re-checks and refuses to write regardless.
    if args.only is None:
        steps.append(("REFERENCE validate keyword vocabulary",
                      [os.path.join(DB, "reference_info", "validate_vocabulary.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 8e-bis. Reference: mirror the curated vocabulary into its JSON companion.
    #     Deterministic YAML -> JSON (no network, no AI quota), so the generated
    #     file can never drift from the authored one. The YAML is hand-edited;
    #     "REFERENCE propose keywords" below says what it is missing.
    if args.only is None:
        steps.append(("REFERENCE rebuild market-keyword JSON",
                      [os.path.join(DB, "reference_info", "build_keywords_json.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 8e-bis2. Reference -> DB: upsert the keyword list into gallery.keyword_id,
    #     so the ids emitted in the JSON above have a queryable home. Skipped if
    #     db_config.json is absent; a down MySQL fails this step alone (the
    #     driver logs it and carries on). generated_at is preserved per id.
    if args.only is None and os.path.exists(
            os.path.join(DB, "ercot_api", "db_config.json")):
        steps.append(("REFERENCE sync keyword ids -> gallery.keyword_id",
                      [os.path.join(DB, "sync_keyword_ids.py"), "--quiet"],
                      PROJECT_ROOT))

    # 8e-bis3. Gallery: re-apply the vocabulary to every chart already in the
    #     gallery. Each chart's matchable text is stored, so a term added,
    #     split, renamed or rejected in the YAML reaches the whole corpus here
    #     in seconds -- no workbook is reopened and no AI call is spent. Links
    #     the model assigned while reading a PDF page are left untouched.
    #     Must run AFTER the sync above, so the ids it writes all exist.
    if args.only is None and os.path.exists(
            os.path.join(DB, "ercot_api", "db_config.json")):
        steps.append(("GALLERY retag charts from vocabulary",
                      [os.path.join(DB, "download_GALLERY_charts", "retag_charts.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 8e-bis4. Reference: report what the untagged charts are about that no
    #     concept can name. Read-only -- promoting a proposal is a deliberate
    #     hand edit of the YAML, because a vocabulary that grows itself grows
    #     redundant.
    if args.only is None and os.path.exists(
            os.path.join(DB, "ercot_api", "db_config.json")):
        steps.append(("REFERENCE propose keywords from untagged charts",
                      [os.path.join(DB, "reference_info", "propose_keywords.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 8e-ter. Gallery: relink the extracted-chart index to the two reference
    #     files refreshed just above. Skipped when the curated index does not
    #     exist yet (Documents Database/ is local-only, so a fresh checkout has
    #     no gallery). Must run AFTER 8e and 8e-bis.
    if args.only is None and os.path.exists(
            os.path.join(PROJECT_ROOT, "Documents Database", "GALLERY", "gallery_index.json")):
        steps.append(("GALLERY relink chart keyword index",
                      [os.path.join(DB, "build_gallery_index.py"), "--quiet"],
                      PROJECT_ROOT))

    # 8f. Study index — tiered retrieval (SQLite + FTS5) over the derived layer
    #     written above: issue profiles/summaries, meeting profiles, and the
    #     glossary refreshed in 8e. Must come AFTER the profile/summarize steps,
    #     because the profilers rewrite Profile.json in place and a build taken
    #     mid-run captures a torn snapshot. Backs the Study-a-Topic skill.
    if not args.no_study_index:
        steps.append(("STUDY INDEX rebuild (SQLite + FTS5)",
                      [os.path.join(DB, "study_index", "build_index.py"),
                       "--quiet"],
                      PROJECT_ROOT))

    # 9. Rebuild the standalone web bundle (once, at the end)
    if not args.no_rebuild:
        steps.append(("BUILD rebuild standalone page",
                      [os.path.join(HTML, "rebuild_standalone.py")],
                      HTML))

    # 10. Chart topics — re-measure the chart catalogue against the schema and
    #     rewrite both of its outputs (the design document and the JSON the
    #     website's "Available Charting Topics" panel reads).
    #
    #     Runs AFTER the rebuild, last of all: it measures the tables every
    #     step above has just loaded, so an earlier slot would publish last
    #     night's coverage. It is safe there because the panel reads
    #     html/api/chart_topics.json at request time, not from the bundle the
    #     rebuild produces — nothing above consumes what this writes.
    #
    #     Nothing scheduled this until 2026-12-05, and a catalogue whose whole
    #     point is being re-measured went stale exactly as its own header warns:
    #     the published JSON still offered a topic against
    #     np4_196_m_dam_price_corrections months after that table was renamed
    #     out of the schema. Costs ~8 min, nearly all of it COUNT(DISTINCT)
    #     over the big archives.
    #
    #     Left out of --only backfill: it measures the chart catalogue against
    #     the database schema, and an AI document-summary pass cannot change
    #     either one. The two steps above it are kept in that mode on purpose,
    #     because together they cost ~60 s and they publish what the 08:00
    #     backfill just wrote instead of leaving it unseen until 01:00.
    if not args.no_chart_topics and args.only != "backfill":
        steps.append(("CHART TOPICS re-measure catalogue",
                      [os.path.join(DB, "gen_chart_topics.py")],
                      PROJECT_ROOT))

    return steps


def _kill_tree(pid):
    """Kill a step and every process it started.

    taskkill /T is what reaches the grandchildren; a plain kill of the step
    leaves them running, which is exactly how 2026-12-10 ended up with an
    orphaned python holding two Office instances for ten hours. Office itself
    is COM-activated and so is nobody's child - gen_stkhdr_doc_summaries.py
    kills its own instances on its own watchdog, well before this fires.
    """
    try:
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=120)
    except Exception:
        pass


def run(logf):
    def emit(line):
        # The log is UTF-8; the console may be cp1252 (Windows) or absent (Task
        # Scheduler). Never let an un-encodable child character abort a step.
        try:
            print(line, flush=True)
        except (UnicodeEncodeError, OSError):
            enc = (getattr(sys.stdout, "encoding", None) or "ascii")
            try:
                sys.stdout.buffer.write((line + "\n").encode(enc, "replace"))
                sys.stdout.flush()
            except Exception:
                pass
        logf.write(line + "\n")
        logf.flush()

    parser = argparse.ArgumentParser(description="Power.Talks refresh routine")
    parser.add_argument("--only", choices=["market", "stkhdr", "backfill"],
                        help="run only one track (default: all). 'backfill' is "
                             "the four archive catch-up passes on their own, "
                             "for the 08:00 task that owns a subscription "
                             "window of its own")
    parser.add_argument("--skip-backfill", action="store_true",
                        help="leave out the four BACKFILL passes -- the "
                             "nightly 01:00 routine's flag, since those run at "
                             "08:00 under --only backfill. Measured 2.67 h of "
                             "a 4.89 h night, so dropping them restores the "
                             "slack the 01:00 window did not have.")
    parser.add_argument("--skip-download", action="store_true",
                        help="reprocess/rebuild from documents already on disk")
    parser.add_argument("--no-rebuild", action="store_true",
                        help="skip the final standalone-page rebuild")
    parser.add_argument("--no-ai", action="store_true",
                        help="skip paid-Anthropic-API steps (summarize + "
                             "stakeholder sections) to suspend API cost")
    parser.add_argument("--backfill-budget", type=int, default=250,
                        help="AI calls the nightly gap backfill may spend "
                             "(0 disables it). Paces the per-document report "
                             "backfill inside the subscription window. Opus in "
                             "lean mode costs ~15x Haiku per call and this step "
                             "measures 11.5 s/call, so 250 is ~48 min of run "
                             "time. Raised from 80 on 2026-11-30 with the move "
                             "to the Max 5x plan; on Haiku this was 1500.")
    parser.add_argument("--meeting-doc-budget", type=int, default=2000,
                        help="Haiku-lean AI calls the meeting-document "
                             "backfill may spend on the ARCHIVE (meetings "
                             "before this year) each night; 0 disables it. "
                             "Measured 3.5 s/call, so 2,000 is ~1.9 h of run "
                             "time and ~$1.86 of quota weight. Raised from "
                             "1,000 on 2026-11-30 with the move to the Max 5x "
                             "plan; clears the ~27,700 remaining documents in "
                             "about two weeks.")
    parser.add_argument("--meeting-doc-live-budget", type=int, default=100,
                        help="Opus-lean AI calls the same backfill may spend on "
                             "THIS YEAR's meetings each night; 0 disables it. "
                             "Measured 5.9 s/call, so 100 is ~10 min of run "
                             "time and ~$5.00 of quota weight. Raised from 40 "
                             "on 2026-11-30 with the move to the Max 5x plan. "
                             "This is still the expensive knob -- turn it down "
                             "first if a night ends on a spent window.")
    parser.add_argument("--no-study-index", action="store_true",
                        help="skip the study-index rebuild")
    parser.add_argument("--no-chart-topics", action="store_true",
                        help="skip re-measuring the chart-topic catalogue")
    parser.add_argument("--step-timeout", type=float, default=21600,
                        metavar="SECONDS",
                        help="kill any single step that runs longer than this, "
                             "and its children, then carry on with the next "
                             "one (default 21600 = 6 h). The longest "
                             "legitimate step is the PUBAPI upload: it was "
                             "2.5 h, and went to about 4 h when the SCED "
                             "products started ingesting a whole operating "
                             "day of runs instead of the newest 120 postings. "
                             "The per-document Office watchdog is what guards "
                             "the summarizers now, so this is only a backstop "
                             "against a step wedged all night.")
    args = parser.parse_args()

    steps = build_steps(args)
    emit("=" * 72)
    emit(f"Power.Talks routine — {datetime.now():%Y-%m-%d %H:%M:%S}")
    emit(f"Python: {PY}")
    emit(f"Steps:  {len(steps)}"
         + (f"  (only={args.only})" if args.only else "")
         + ("  [skip-download]" if args.skip_download else "")
         + ("  [no-rebuild]" if args.no_rebuild else "")
         + ("  [no-ai: API cost suspended]" if args.no_ai else "")
         + ("  [skip-backfill]" if args.skip_backfill else "")
         + (f"  [backfill budget={args.backfill_budget}]"
            if (args.backfill_budget > 0 and not args.no_ai
                and not args.skip_backfill and args.only != "market"
                and args.only != "stkhdr") else "  [no backfill]"))
    emit("=" * 72)

    results = []
    t0 = time.time()
    for i, (label, cmd, cwd) in enumerate(steps, 1):
        emit("")
        emit(f"[{i}/{len(steps)}] {label}")
        emit(f"    $ {os.path.basename(cmd[0])}   (cwd={os.path.relpath(cwd, PROJECT_ROOT)})")
        start = time.time()
        child_env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
        try:
            proc = subprocess.Popen(
                [PY] + cmd, cwd=cwd, env=child_env,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace",
            )
            try:
                out, _ = proc.communicate(timeout=args.step_timeout)
                code = proc.returncode
            except subprocess.TimeoutExpired:
                # On 2026-12-10 a step blocked on an Office dialog and the
                # routine waited behind it for ten hours: there was no timeout
                # here, and Task Scheduler's own limit killed the wrapper while
                # leaving this tree alive and frozen. Popen's timeout would
                # kill the direct child only, so take the tree.
                _kill_tree(proc.pid)
                # Bounded: a bare communicate() here could hang on exactly the
                # kind of wedge this branch exists to clean up.
                try:
                    out, _ = proc.communicate(timeout=120)
                except Exception:
                    out = ""
                emit(f"    ! ran past --step-timeout "
                     f"({args.step_timeout / 3600:.1f}h); killed the step and "
                     f"its children")
                code = 124
            for out_line in (out or "").splitlines():
                emit(f"    | {out_line}")
        except Exception as e:  # script missing, interpreter error, etc.
            emit(f"    ! launch failed: {e}")
            code = -1
        dt = time.time() - start
        if code == 0:
            status = "OK"
        elif code == 3:
            status = "BUDGET"     # finished its nightly allowance; work remains
        elif code == 5:
            status = "DEADLINE"   # stopped at its wall-clock stop time; resumable
        elif code == 124:
            status = "TIMEOUT"    # wedged and killed; counts as a failure
        else:
            status = f"FAIL({code})"
        emit(f"    -> {status} in {dt:.1f}s")
        results.append((label, status, dt))

    # ─── Summary ────────────────────────────────────────────────────────────
    total = time.time() - t0
    emit("")
    emit("=" * 72)
    emit(f"SUMMARY  ({total/60:.1f} min total)")
    emit("=" * 72)
    failed = capped = 0
    for label, status, dt in results:
        if status in ("BUDGET", "DEADLINE"):
            capped += 1
        elif status != "OK":
            failed += 1
        emit(f"  {status:<10} {dt:>6.1f}s  {label}")
    emit("-" * 72)
    tail = f", {capped} at budget/deadline" if capped else ""
    emit(f"  {len(results) - failed - capped} ok, {failed} failed{tail}")
    emit("=" * 72)
    return 1 if failed else 0


def main():
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass  # older/redirected streams without reconfigure
    os.makedirs(LOG_DIR, exist_ok=True)
    log_path = os.path.join(LOG_DIR, f"routine_{datetime.now():%Y%m%d_%H%M%S}.log")
    with open(log_path, "w", encoding="utf-8") as logf:
        rc = run(logf)
        print(f"\nLog written to: {log_path}", flush=True)
    sys.exit(rc)


if __name__ == "__main__":
    main()
