---
name: Set-Stats-Illustrator-Homepage
description: Build and maintain the "Stats Illustrator" section homepage on the Power.Talks website — the center view that shows a rolling 7-day ERCOT market & grid dashboard as five full-width cards (settlement-point prices at HB_BUSAVG with day-ahead and real-time overlaid as step lines; ancillary-service MCPCs as five sub-plots two to a row on one shared y scale; system-wide load forecast against actual from GEN-55; and top-20 congestion rents as two separate stacked cards, day-ahead and SCED), plus the section's right panel, whose Quick-runs card carries an "Available Charting Topics" tab beside Artifacts, listing every topic from the chart-topic catalogue as a button that opens an options popup and draws an ad-hoc chart in the content window. All chart data is read LIVE from the local MySQL "stats_illustrator" schema through its report tables, via WAMP PHP endpoints; the charts are inline SVG. Covers stats_dashboard.php and chart_builder.php and their queries, the chart_topics.json catalogue the panel reads, the StatsIllustratorHome component and its SIChartModal popup, the section route, and the Quick-runs panel changes.
trigger: When the user asks to create, change, or debug the Stats Illustrator section/homepage, its market/grid dashboard charts, the stats_dashboard.php or chart_builder.php data endpoints / their MySQL queries, the "Available Charting Topics" list or its chart-generation popup/options, or the Stats Illustrator right panel.
---

# Set Stats Illustrator Homepage

## What this is

The **Stats Illustrator** section (`activeSection === "stats-illustrated"`) renders
a **rolling 7-day ERCOT market & grid dashboard** in the center pane, plus a
right panel. Read **Set-Power-Talks-Website-Framework** first (app shell,
bundle/rebuild pipeline, module contract, the right panel). This skill covers only
this section.

The section has **two halves, and they are built differently**:

| Half | What it is | Spec'd in |
|---|---|---|
| **The standing dashboard** | five fixed cards, the same every visit, no controls | *Spec - the dashboard* |
| **The chart builder** | every topic in the chart-topic catalogue, as a button in the right panel -> options popup -> a generated card in the content window | *Spec - the chart builder* |

The dashboard is a **curated** answer to "how did the market look this week";
the builder is a **generic** one to "draw me this table". Keep them apart: the
dashboard's five cards are hand-written SQL in `stats_dashboard.php`, while a
builder chart is derived from whatever columns its table actually has. Do not
try to serve the dashboard out of the builder - its curated pairings (two
markets on one axis, GEN-55 forecast beside actual) are exactly what a generic
path cannot guess.

**All chart data comes LIVE from the local MySQL `stats_illustrator` schema**,
queried directly through its ERCOT report tables. The browser can't open a MySQL
connection, so a small **PHP endpoint on WAMP** runs the SQL on each request and
returns JSON — the page always reflects the current contents of the tables (no
snapshot, no generate step, no rebuild for data).

```
Browser ──fetch──► html/api/stats_dashboard.php ──mysqli──► stats_illustrator (MySQL)
   StatsIllustratorHome (illustration.jsx)  ◄──JSON──┘   renders 4 inline-SVG charts
```

WAMP = Apache + **MySQL** + **PHP**, so the database and a PHP runtime are already
present on `http://localhost/Power.Talks/…`. The endpoint reuses the same DB
credentials the Python tools use (`Database Codes/ercot_api/db_config.json`).

## Spec — the dashboard (main content panel)

Five cards over a **rolling 7-day window** ending on the latest `deliverydate`
common to the DAM anchor tables. **Each card spans the full width of the content
panel** — they stack vertically, not a grid. There are **no tabs**: day-ahead and
real-time are drawn on the same axes so the basis reads directly, the one
exception being congestion, where the markets bind different constraints and a
shared ranking would be meaningless.

**One shared x axis**: hours since midnight of the window's first day, so 7 days
span 0..168 and day *d* begins at `d*24`.

**Prices and MCPCs are STEP lines, never interpolated.** A day-ahead price holds
flat across its whole hour and a real-time price across its 15-minute interval;
sloping between them would draw a price that never cleared. Each `(x, y)` is the
LEFT edge of a block `step` hours wide (1 for hourly, 0.25 for 15-minute), and a
missing interval **breaks** the path rather than being bridged.

**Colour is fixed**: day-ahead green (`--si-dam`), real-time red (`--si-rtm`),
both defined on `.si-wrap` with a lifted dark-mode pair, because the theme ships
one green and no red.

| # | Card | Layout | Series |
|---|---|---|---|
| a | **Settlement-point prices** at `HB_BUSAVG` | full-width step chart, x = window hours, y = $/MWh | DAM hourly SPP and RTM 15-minute SPP **overlaid** |
| b | **Ancillary-service MCPCs by type** | **two sub-plots a row**, five types (REGUP, REGDN, RRS, ECRS, NSPIN), **one shared y domain** across all five | per sub-plot: DAM hourly and RT 15-minute MCPC overlaid |
| c | **System-wide load — forecast vs actual** | full-width step chart, y = MW | `dayaheadforecast` and `actualload`, both from **GEN-55**, same row, same hour |
| d | **Top-20 congestion rents — Day-Ahead** | its own card, full-width horizontal bars | `SUM(shadowPrice × constraintValue)` over the 7 days by `fromStation → toStation`, NP4-191 |
| e | **Top-20 congestion rents — Real-Time / SCED** | its own card, full-width horizontal bars | same, `× 5/60`, from NP6-86 |

**Chart sizing.** Every plot is exactly `SI_H` (300px) tall whatever column it
sits in. That needs a measured container: `siUseWidth()` reads `clientWidth` and
the SVG uses a **1:1 pixel viewBox** (`0 0 <measured> <H>`). Do not go back to a
fixed viewBox with `height:auto` — then a narrower column silently yields a
shorter chart and sub-plots can never match the full-width ones.

## Data source — the `stats_illustrator` tables

Every value is a `SELECT`/aggregate over these tables **in the `stats_illustrator`
schema**. Column names below are current — the endpoint should **re-inspect**
(`SHOW COLUMNS`) if a query errors; ERCOT report schemas drift. These tables are
seeded by the **ERCOT Public API - Daily Data Tables Update** pipeline.

**(a) Settlement-point prices at `HB_BUSAVG`** — mind the different column name per table.
- DAM (hourly): `np4_190_cd_dam_settlement_point_prices` — `deliverydate, hourending, settlementpoint, settlementpointprice`. Filter `settlementpoint = 'HB_BUSAVG'` and `deliverydate = ?` → 24 hourly points.
- SCED (15-min interval): `np6_905_cd_settlement_point_prices_at_resource_node` — `content_date, deliveryhour, deliveryinterval, settlementpointname, settlementpointprice`. Filter `settlementpointname = 'HB_BUSAVG'` and `content_date = ?`. Plot each interval; x = fractional hour-ending `= (deliveryhour - 1) + deliveryinterval/4`.

**(b) AS MCPCs by type (one sub-chart per type)**
- DAM (hourly): `np4_188_cd_dam_clearing_prices_for_capacity` — `deliverydate, hourending, ancillarytype, mcpc`. Per `ancillarytype`, an hourly series (24), `deliverydate = ?`.
- SCED (interval): `np6_331_cd_real_time_clearing_prices_for_capacity_b` — `content_date, deliveryhour, deliveryinterval, astype, mcpc`. Per `astype`, an interval series; **filter on `content_date`** (its `deliverydate` is a raw `MM/DD/YYYY` varchar). (5-min alternative: `np6_332_…` — `scedtimestamp, astype, cappedmcpc`.)
- Types: `REGUP, REGDN, RRS, ECRS, NSPIN` — five sub-charts, each DAM-hourly vs SCED-interval.

**(c) Actual load by forecast zone + day-ahead forecast**
- Actual by zone (stacked bars): `np6_346_cd_actual_system_load_by_forecast_zone` — `operday, hourending, north, south, west, houston, total`. Filter `operday = ?`; stack `north, south, west, houston` per hour (their sum = `total` = system-wide demand).
- Day-ahead forecast (line): `gen_55_cd_hourly_real_time_load_vs_actual_report` — `deliverydate, hourending, dayaheadforecast` (also has `actualload`, `currentdayforecast`). Filter `deliverydate = ?`, use `dayaheadforecast`.

**(d)/(e) Congestion rents — DAM and SCED computed independently** (two separate stacked cards, a top-20 list each). `rent = shadowPrice × constraintValue`, summed over the day, grouped by `(fromStation, toStation)`, top 20 by rent. Exclude rows with a null/blank `fromstation` (unmapped system constraints — no station→station axis).
- DAM: `np4_191_cd_dam_shadow_prices` — `deliverydate, hourending, shadowprice, constraintvalue, fromstation, tostation`. Rent per row = `shadowprice * constraintvalue`, filter `deliverydate = ?`.
- SCED: `np6_86_cd_sced_shadow_prices_and_binding_transmiss` — `content_date, shadowprice, value, fromstation, tostation`. Rent per row = `shadowprice * value * (5/60)` (5-min → hourly-equivalent), filter `content_date = ?`.

### Schema gotchas (verified against the DB)

The seeder normalizes each report differently — these bit the first build:

- **Which date column to filter on.** Daily reports (`np4_190`, `np4_188`, `np4_191`, `gen_55_cd_…`) carry a real `deliverydate` DATE; `np6_346` uses `operday` (DATE). Real-time reports (`np6_905`, `np6_331`, `np6_86`) carry a normalized **`content_date`** DATE — filter on that; their `deliverydate`/`deliveryhour`/`scedtimestamp` are raw report fields.
- **Settlement-point column name differs by table.** DAM `np4_190` uses **`settlementpoint`**; real-time `np6_905` uses **`settlementpointname`**. Both hold `HB_BUSAVG`.
- **Real-time interval math.** `np6_905` / `np6_331` express time as `deliveryhour` (1–24) + `deliveryinterval` (1–4 for 15-min); fractional hour-ending = `(deliveryhour - 1) + deliveryinterval/4`. `np6_86`'s `scedtimestamp` is `MM/DD/YYYY HH:MM:SS` varchar — parse with `STR_TO_DATE(...,'%m/%d/%Y %H:%i:%s')` if you need its hour (congestion only needs the date filter + sum).
- **System-wide load comes from GEN-55, not from zone tables.** `gen_55_cd_hourly_real_time_load_vs_actual_report` carries `dayaheadforecast` and `actualload` side by side for the same hour, is posted once daily for the whole previous day, and is therefore never partial. Its `actualload` reconciles **exactly** with the sum of the NP6-346 forecast zones on days where both exist. `np6_346`/`np6_345` lag by weeks — do not rebuild the system total out of zones.

- **Real-time coverage can still be partial.** The sub-hourly tables are seeded from a bounded number of postings per run, so a 15-minute report may hold a fraction of its 96 daily intervals. The endpoint reports this in `coverage` (`rtm_price_ivals` / `rtm_price_max`) and the page says so under the chart. Series are returned **sparse** — only intervals that exist — so the step renderer breaks the line across gaps instead of inventing values. The component must tolerate gaps and empty series. Pass `?date=` / `?days=` for another window.

## The PHP endpoint (live DB access)

Create `html/api/stats_dashboard.php`, served at
`http://localhost/Power.Talks/html/api/stats_dashboard.php`. It:

1. **Reads DB credentials from the shared config** — don't hard-code them:
   ```php
   $cfg = json_decode(file_get_contents(__DIR__ . '/../../Database Codes/ercot_api/db_config.json'), true);
   $db  = new mysqli($cfg['host'], $cfg['user'], $cfg['password'], $cfg['database'], (int)$cfg['port']);
   $db->set_charset('utf8mb4');
   ```
   (`db_config.json` = host `127.0.0.1`, port `3306`, user `root`, empty password,
   database `stats_illustrator` — the WAMP default the Python tools already use.)
2. Resolves the **target day** = latest `deliverydate` common to the DAM anchor
   tables (`np4_190`, `np4_188`, `np4_191`, `gen_55_cd_…`); real-time and zone
   overlays use that same day where present. Optional `?date=YYYY-MM-DD` override —
   bind it with a prepared statement.
3. Runs the aggregations above with `SELECT`s (read-only; use prepared
   statements for the date param) and assembles the response.
4. Emits JSON with no-cache headers so the page is always live:
   ```php
   header('Content-Type: application/json');
   header('Cache-Control: no-store');
   echo json_encode($out);
   ```

Response shape (keep it chart-ready — the component should not aggregate):

```json
{
  "generated_at": "2026-11-23T…",
  "start": "2026-11-16", "end": "2026-11-22", "days": 7,
  "day_labels": ["Nov 16","Nov 17",…],                     // 7, for the x axis
  "prices_hub": {
    "point": "HB_BUSAVG",
    "dam": { "x":[0,1,…,167], "y":[…], "step":1 },         // x = hours since window start
    "rtm": { "x":[0,0.25,…],  "y":[…], "step":0.25 }       // sparse - gaps omitted
  },
  "as_mcpc": {
    "types": ["REGUP","REGDN","RRS","ECRS","NSPIN"],
    "series": { "REGUP": { "dam":{…}, "rtm":{…} }, … }      // same {x,y,step} shape
  },
  "load":       { "forecast": {…}, "actual": {…} },         // both from GEN-55, step 1
  "congestion": {
    "dam":  [ { "from":"…", "to":"…", "rent":123.4 }, … 20 ],
    "sced": [ { "from":"…", "to":"…", "rent":98.7 }, … 20 ]
  },
  "coverage": {
    "dam_price_hours": 168, "rtm_price_ivals": 96, "rtm_price_max": 672,
    "forecast_hours": 168, "actual_hours": 168, "load_hours_max": 168
  }
}
```

Every series is `{x, y, step}` in **window hours**, sparse, ready to hand
straight to `SIXY`. `coverage` is what the page quotes under a chart when a
real-time report is thin - report it, never silently draw a short line as if it
were the whole week. **The chart builder returns this same series shape**, which
is why a generated chart needs no new drawing primitive.

**Keep it read-only and self-contained**: only `SELECT`s against
`stats_illustrator`, no writes, no user input beyond an optional bound `date`. On a
DB/query error, return `{ "error": "…" }` with HTTP 500 so the component can show a
useful message. There is **no nightly generate step and no rebuild for data** — the
endpoint reads the tables live; the data is as current as the last seed run.

> Requires PHP's **mysqli** extension (default-on in WAMP). If the endpoint 500s
> with "Class mysqli not found", enable `php_mysqli` in WAMP's PHP config and
> restart Apache.

## The component

`StatsIllustratorHome` — **append it inside `html/src/illustration.jsx`** (exports
`window.StatsIllustratorHome`), for this reason:
`rebuild_standalone.py` only *updates* the 11 known entries, so reuse an existing
module rather than adding a `src/*.jsx` file (which would need a manifest + ANCHORS
entry and bump the count).

- Fetch `/Power.Talks/html/api/stats_dashboard.php` with `cache: "no-store"`.
  Handle `loading` / `error` (Apache/MySQL down, mysqli disabled, or a query error —
  surface the endpoint's `error` message and point the user at the tables /
  `db_config.json`) / `ready`, like the other homepages.
- **Charts are inline SVG** — the framework pins its CDN scripts and loads **no chart
  library or bundler**. Draw axes, gridlines, lines, and bars by hand in `<svg>`,
  sized with `viewBox` and scaled to the data's min/max. Theme with the site CSS
  vars (`--ink`, `--muted`, `--rule`, `--accent`, `--accent-2`, `--ok`, `--warn`,
  `--mono`, `--serif`); include a small legend per chart. Do **not** add
  Recharts/D3/Chart.js.
- **The y-axis label is vertical.** `SIXY` rotates it −90° about its own anchor
  and centres it on the plot's vertical midpoint `(y0 + y1) / 2`, so it reads
  bottom-to-top alongside the axis it describes rather than floating above the
  first tick. It needs a column of its own: `padL` gains `labW = 14` whenever a
  label is present, because the tick numbers are drawn right-aligned at `x0 - 6`
  and a four-digit price already reaches back to about `x0 - 32`. Every chart on
  the page goes through `SIXY`, including generated ones, so there is one place
  to change this — a 20-character measure name like `settlementpointprice`
  occupies 114px of a 262px plot, which is the worst realistic case.
- **Legends are centred**, on every chart including generated ones. Each one
  renders through `SILegend`, so `.si-legend { justify-content: center }` is the
  single place that decides it — don't align a legend per card.
- **Every chart's caption is centred and self-describing.** Title and subtitle
  are centred on the card (`.si-ct, .si-cs { text-align: center }`), and the
  subtitle **opens with the span the chart actually covers** —
  `2026-11-17 → 2026-11-23 · 7 days · …`. `siCovered()` reads that span from the
  points drawn, not from the window requested, because the two differ routinely:
  GEN-55 publishes a day's actuals the next morning, a partial RTM feed stops
  short, and a request can run off either end of a table's history. There is no
  date in the section header and no badge on any card: one statement of the
  range per chart, in the same place and the same words on dashboard and
  generated cards alike. Ranked bars have no time axis to read a span off, so
  those cards state the window they were summed over.

  **No subtitle names a database table.** A generated card used to end on
  `np4_190_cd_dam_settlement_point_prices`; the topic title already says what is
  charted and Options names the table. ERCOT *report* ids (NP4-191, NP6-86,
  GEN-55) are kept — they are how the market refers to these products, not
  internal names.

  The generated card's header is a **grid with equal side columns**
  (`1fr minmax(0, auto) 1fr`), because it also carries a tag on the left and
  buttons on the right: a flex row would centre the caption between two blocks
  of different widths, which is not the middle of the card. Note there are two
  `.si-ghd` rules' worth of history here — define it once, or the later rule
  silently wins.

- Layout: **each chart is its own full-width card**, stacked vertically (no 2×2 grid),
  with a header showing the data date. Per chart:
  - **(a) prices** — one wide dual-line chart; DAM as a 24-point hourly line, SCED as
    a denser 15-min line/points on the same fractional-hour x-axis.
  - **(b) AS MCPCs** — five small-multiple sub-plots, **two to a row**
    (`repeat(2, minmax(0, 1fr))`), each DAM-vs-RTM, each `SI_H` tall, all five on
    **one shared y domain** so the products compare by eye. Day labels thin out
    (`every = band < 40 ? 2 : 1`) and shorten below ~54px a band — a sub-plot is
    ~286px wide and will otherwise collide its own ticks.
  - **(c) load** — one wide step chart, `dayaheadforecast` vs `actualload`, both
    from GEN-55. No zone stack: see the GEN-55 gotcha above.
  - **(d)/(e) congestion** — **two separate full-width cards stacked in two rows**,
    DAM above SCED, each a top-20 horizontal bar with `from → to` labels inside
    its own `overflow` box. Not side by side: 20 station-pair labels cannot be
    read in half a column. The page body must never scroll horizontally.
- Header: title + the response window (e.g. "Nov 16 – Nov 22, 2026").
- Tolerate empty/partial series: a sub-chart or the SCED side may have no rows for
  the newest day — render a small "no data" placeholder rather than a broken axis.

Route it in `html/src/app.jsx`, in the `MessageStream` illustration switch:

```jsx
: activeSection === "stats-illustrated"
? <StatsIllustratorHome/>
```

`SECTION_LABELS["stats-illustrated"] = "Stats Illustrator"` already exists; the
sidebar and ERCOT-home Quick-Access card already link to `stats-illustrated`.

## Spec — the right panel (Quick runs)

Three changes in `html/src/rightpanel.jsx`, treating `stats-illustrated` like the
existing "no For-the-talk" sections (`isErcotHome`, `onMeetingTree`):

1. **Remove the "For the talk" tab** for this section, and open on **Charting
   Topics**.
   - Add `const isStatsHome = ctx.section === "stats-illustrated";`
   - Add `!isStatsHome` alongside `!isErcotHome && !onMeetingTree` on the
     **tab button** render (the `"For the talk"` `<button>`) and on the
     **`tab === "runs"`** content block.
   - In the effect that picks the landing tab, give this section its own branch
     **before** the Artifacts fallback — the catalogue is what the section is
     for, and the dashboard beside it already stands on its own:
     ```jsx
     if (onMeetingTree) setTab("timeline");
     else if (isStatsHome) setTab("topics");
     else if (isErcotHome || isGalleryLanding) setTab("artifacts");
     ```
     Leave the guard in the later effect (`if (tab === "topics" && !isStatsHome)
     setTab("artifacts")`) alone: it is what stops the panel stranding on a tab
     that no longer exists when you navigate away.

2. **Trim the Artifacts list to exactly two** — "Write a briefing note" (`a3`) and
   "Summarise as a tweet thread" (`a7`) — removing all others for this section.
   - Add `const STATS_HOME_ARTIFACT_IDS = ["a3", "a7"];` near
     `ERCOT_HOME_ARTIFACTS` / `CATEGORY_HIDDEN_ARTIFACT_IDS`.
   - In `activeArtifacts`, add a branch:
     `isStatsHome ? allArtifacts.filter(a => STATS_HOME_ARTIFACT_IDS.includes(a.id)) : …`
     (filtering `ARTIFACTS` preserves DATA order, so `a3` then `a7`).

   The ids come from `data.jsx` `ARTIFACTS`: `a3` = *Write a briefing note*,
   `a7` = *Summarise as a tweet thread* (note ERCOT-site British spelling). If you
   want the American "Summarize", change the label in `data.jsx`, not here.

3. **Add the Charting Topics tab beside Artifacts** — this section only, and the
   one the panel opens on (item 1).
   - Tab id `topics`; the existing `tab` state takes any id, no refactor needed.
   - Button rendered only when `isStatsHome`, placed **before** the Artifacts
     button so the two market tabs read left to right:
     ```jsx
     {isStatsHome && (
       <button className={`pt-right-tab ${tab === "topics" ? "is-on" : ""}`}
               onClick={() => setTab("topics")}>Charting Topics</button>
     )}
     ```
   - Content block: `{tab === "topics" && isStatsHome && <ChartTopicsCard onPick={onChartTopic}/>}`
   - Add `topics` to the guard that bounces a stale tab when the section changes
     (same shape as `if (tab === "timeline" && !onMeetingTree) setTab("artifacts")`),
     so leaving the section cannot leave the panel on a tab that no longer renders.
   - The forced default stays `artifacts` — the standing dashboard is what a
     visitor sees first, so the panel should not open on a builder they did not
     ask for. The tab **label** is the short "Charting Topics" (three tabs must fit
     the panel width); the **card heading inside it** is the full
     "Available Charting Topics".

## Spec — the chart builder (Available Charting Topics)

Beyond the five standing cards, the section can draw **any topic in the
chart-topic catalogue** on demand. Four pieces, in the order a click moves
through them:

```
gen_chart_topics.py ──► html/api/chart_topics.json ──► ChartTopicsCard  (right panel)
                                                              │ click a topic
                                                              ▼
                        chart_builder.php?op=options  ──► SIChartModal   (popup over
                                                              │           the content
                                                              │ Generate  window)
                                                              ▼
                        chart_builder.php?op=data     ──► a generated card on top of
                                                          the dashboard stack
```

### 1. The catalogue the panel reads

**The topic list is never hand-written in JSX.** It is the editorial `TOPICS`
table in `Database Codes/gen_chart_topics.py` — the one source that also
produces `Design Documents/Chart Topics.md`. Two copies of that list would
diverge within a week, so the generator emits a **second, machine-readable
output** for the browser on every run:

```
gen_chart_topics.py ─┬─► Design Documents/Chart Topics.md   (for people)
                     └─► html/api/chart_topics.json         (for the panel)
```

```json
{
  "generated_at": "2026-11-24T09:47:02", "window_days": 14, "topic_count": 72,
  "categories": [
    { "name": "Prices & settlement", "topics": [
      { "id": "dam-settlement-point-prices-by-hub-load-zone",
        "title": "DAM settlement-point prices by hub / load zone",
        "category": "Prices & settlement",
        "note": "built — Stats Illustrator",
        "status": "ready", "fill": 1.0, "last": "2026-11-23",
        "tables": ["np4_190_cd_dam_settlement_point_prices"],
        "sources": [
          { "stem": "np4_190", "table": "np4_190_cd_dam_settlement_point_prices",
            "date_col": "deliverydate", "status": "ready", "fill": 1.0,
            "last": "2026-11-23", "freq": "Event - Per DAM Run", "expect": 1 } ] } ]}
  ]
}
```

`sources` is per table — a topic's `status`/`fill` is its **weakest** source, which
is the number the panel shows, while `sources` is what the endpoint resolves a
request against.

- `id` is a slug of the title and must be **stable** — it is what a generated
  card re-requests its data with.
- `tables` holds **resolved** table names, not the `np4_190` stems: the
  stem-to-table prefix match belongs in Python where the schema is already in
  hand, not in the browser.
- `status` / `fill` / `last` are the weekly *measurement*. Column shapes are
  **not** baked in here; they are introspected live at click time (§3), because a
  seeder normalization can change a column between two weekly runs.

Written into `html/api/` deliberately: Apache serves it beside the endpoints, so
the panel fetches a static file with no PHP and no DB hit.

### 2. The panel card — `ChartTopicsCard`

In `rightpanel.jsx`, alongside the other panel cards.

- Fetch `/Power.Talks/html/api/chart_topics.json` once with `cache: "no-store"`;
  same loading / error states as `GalleryChartCard`. On a 404 say
  *"Run `py -3 gen_chart_topics.py` to build the catalogue"* — that is the actual
  fix, so the panel should name it.
- Heading **"Available Charting Topics"**, then a provenance line:
  *"N topics · measured <generated_at date>"*.
- **Grouped by category**, each group a collapsible header (name + count badge) —
  ~70 topics across 9 categories is far too long to sit open. Open the first group
  only; keep the open set in component state, not storage.
- A **filter box** at the top matching title, category and table name. At this
  size, scrolling is not navigation.
- Each topic is a **full-width button** (`.pt-ct-topic`, same visual family as
  `.pt-artifact`): title on one line, below it a status dot plus the table stems
  in mono, and the editorial `note` when there is one.
- **Status gates the button; it does not hide it:**

  | `status` | Dot | Button |
  |---|---|---|
  | `ready` | `--ok` | enabled |
  | `partial` | `--warn` | enabled, with "thin — N% of intervals" under the title |
  | `stale` / `missing` | `--muted` | `disabled`, `title` = "no rows in the last N days" |

  Never filter the dead ones out. A topic greying over is how a broken ingest path
  gets noticed; hiding it is how it stays broken.
- Clicking calls `onPick(topic)`. The panel fetches **no chart data and draws
  nothing** — it hands the topic up and stops.
- A collapsed category keeps its topics **out of the DOM**, so anything that
  looks for a topic by name (a test, a script) must either open its category or
  type in the filter box — with a filter active every category renders.

### 3. The options popup — derived from the table, not hand-written

`onPick` is wired like `onArtifactClick`: a new `onChartTopic` prop on
`RightPanel`, lifted to `app.jsx` state (`chartTopic` / `setChartTopic`) and read
by `StatsIllustratorHome`, which renders the popup and owns the generated cards.
The popup is **modal over the content window**, not inside the ~300px panel —
these are real controls.

On open it fetches `chart_builder.php?op=options&topic=<id>`, which
**introspects the topic's tables** (`information_schema.columns` plus a few
bounded probes) and returns an option schema. The mapping from column shape to
control is fixed:

| Column shape | Becomes |
|---|---|
| The report's content date (`deliverydate`, `content_date`, `operday`) | the **time period** control; its `MIN`/`MAX` clamp the pickers |
| Time-of-day parts (`hourending`, `deliveryhour`, `deliveryinterval`, `scedtimestamp`, `interval_ending`) | the **x granularity** — computed, never a user control; cadence from the EMIL `generationFrequency`, as in the catalogue generator |
| Text/enum with `COUNT(DISTINCT) <= 200` in the window | a **class selector**: multi-select of the distinct values, and a candidate for *break series by* |
| Text with `> 200` distinct (nodal buses, resource nodes, station pairs) | the same, but a **typeahead** served by `op=values`, adding each choice as a removable chip — never a 9,000-row dropdown, and never a comma-separated text box either: three settlement points should take three keystrokes and read back as three chips |
| Numeric that is not a date part or an id | a **measure**; default = the column the topic is about |
| Row ids, `posted_datetime`, seeder bookkeeping, a redundant second date | **hidden** |

Controls in the modal, in this order:

1. **Time period** — presets (Last 24 h · 7 days · 30 days · Custom), with custom
   `from`/`to` clamped to the table's own range. Default 7 days, matching the
   dashboard so a generated chart reads against it.
2. **Bucket** — Raw interval · Hourly · Daily. Offer only buckets **coarser than
   the cadence**; "hourly" on an hourly report is not a choice.
3. **Break series by** — one class column, or None. This is the only column that
   becomes multiple lines.
4. **One selector per remaining class column**, each defaulting to "all".
5. **Measure** — a **single choice** in the popup: one chart answers one
   question about one quantity, and several lines come from picking several
   values of a class column, not from stacking unrelated columns. The endpoint
   still accepts several (`measure[]=a&measure[]=b`) for a URL-built chart, and
   the rules below govern that path. Ordinal
   order is the wrong default for the proposal: `constraintid` precedes
   `shadowprice` in NP4-191, so a congestion chart would open by summing
   identifiers. Columns are ranked (market outcome > quantity > other > id/flag)
   and the topic's own title breaks the tie, which is what separates *congestion
   rents* from *shadow-price duration curves* in the same table.

   Overlay rules — they apply to the endpoint's `measure[]` form, which the
   popup no longer exercises; keep them working rather than assuming one measure:
   - Measures travel as repeated **`measure[]`** params. The endpoint accepts a
     scalar too, so a spec written before overlay support still resolves. Every
     element is validated against the table's own numeric columns — the array
     form must not become a hole in the identifier check.
   - **One grouped pass, one aggregate column per measure** (`AVG(m1) AS gy0,
     AVG(m2) AS gy1`). Rows are set by `gx`/`gk`, so overlaying costs columns and
     not rows, and the auto-coarsen threshold keeps its meaning.
   - **The series cap is shared, not multiplied.** `SERIES_CAP` bounds the total,
     so the split pre-ranking keeps `intdiv(cap, count(measures))` values: two
     measures over four settlement points is eight lines, not sixteen. The
     ranking sums `AVG(ABS(col))` across all the measures, so a split value that
     only matters to the second one is not dropped on the first one's behalf.
   - **Say when the scales do not match.** Overlaid measures share one y axis, so
     one two orders of magnitude smaller reads as a flat line along the bottom.
     When the ratio exceeds 50x the response carries a note naming both columns
     (`mw_offered` against `ecrss_offer_price` is 242x). Draw it anyway — a
     second y axis invites the reader to compare two unrelated scales as if they
     were one.
   - **Ranked bars rank one thing.** The bars path uses the first measure and
     notes the rest rather than letting them vanish.
   - The axis label is drawn rotated, so its length is bounded by the plot
     *height*: `y_label` names the measures while the joined string fits in 40
     characters and falls back to `"N measures"` after that, with the legend
     carrying the detail.
6. **Chart form** — proposed, overridable: time + <=8 series → **step lines**
   (step = the cadence, flat within the interval, exactly as the dashboard);
   time + many series → **top-N step lines**; no time dimension → **ranked
   horizontal bars**; two measures and no class → **scatter**.

Behaviour: Esc and a backdrop click close it, Generate is the primary action, the
card is ~560px wide and scrolls internally past ~82vh. Opening it must not
disturb the dashboard behind it.

### 4. `chart_builder.php` — one endpoint, two ops

`html/api/chart_builder.php`, read-only, the same `db_config.json` credentials as
`stats_dashboard.php`:

- `?op=options&topic=<id>` → the schema above. Add `&fresh` to bypass the
  profile cache.
- `?op=data&topic=<id>&from=&to=&days=&bucket=&split=&measure=&agg=&pick[col][]=&form=`
  → `{ series: [ { name, x, y, step } ], days, hours, y_label, window, coverage, notes }`
  — **the dashboard's series shape**, so `SIXY` / `SIHBar` / `SILegend` draw a
  generated chart with no new primitive. `form=bars` returns `bars[{label,value}]`
  instead of `series`.
- `?op=values&topic=<id>&col=<class>&q=<text>` → up to 50 distinct values, for the
  typeahead. `_` and `%` are LIKE wildcards, so the query is escaped and sent
  with `ESCAPE` — otherwise a search for `HB_` matches `BRAUNIG_VHB1`.

Rules that are not optional:

- **Identifiers are never interpolated from the query string.** Rebuild the
  topic's profile server-side and accept a table or column only if it appears in
  that profile; bind every *value* as a parameter. A builder that pastes `&split=`
  into SQL is an injection endpoint with a chart on top.
- **Cap the work.** <=8 series by default (top-8 by mean |measure|, the rest
  folded into a returned `note`), <=20,000 points, and clamp the window to 31 days
  for sub-hourly tables. `np6_787` holds tens of millions of rows — an unclamped
  90-day nodal request will hang Apache, not fail politely.
- **Cache the profile, not the data.** `SELECT DISTINCT` on a nodal table is the
  expensive part, so write each profile to
  `html/api/cache/chart_options_<id>.json` with a 24-hour TTL (the weekly
  catalogue run is a good moment to warm it). Chart data itself is always live,
  like the dashboard.
- **Return gaps as gaps.** Sparse series, missing intervals omitted, `coverage`
  filled in — the step renderer breaks the line and the card quotes the coverage
  under it.
- **Choose the series before fetching their points.** Splitting NP4-190 by
  settlement point is 1,135 series over a week — 123k rows, past the row cap —
  so a single query coarsens *itself* to daily and returns a blocky chart of the
  eight series it was always going to draw. Rank with one cheap aggregate pass,
  narrow the data query to the survivors, then fetch at full cadence. Measured:
  5.9 s and daily → **0.9 s and hourly**.
- **Keep the body parseable JSON.** WAMP ships xdebug with `display_errors` on,
  so one notice prepends an HTML table and the page fails with "Unexpected token
  <" instead of a readable message. The endpoint sets `ini_set('display_errors',
  '0')` and returns real failures as `{"error": …}`.

### Series come from the picks, not from a "break series by" selector

There is **no split control** in the popup. Naming several values of a class
column *is* the request for several lines, and a second control asking which
column to break on was the same decision twice. The endpoint infers it: the
class column with the most values picked wins, and an explicit `split=` still
overrides — which is what keeps the top-N-by-magnitude path reachable from the
API without putting it in front of everyone.

**At most `SI_PICK_CAP` (5) values per class column.** Picks draw the series, so
this is a readability limit rather than a safety one — five step lines over a
week can still be told apart. Both pickers enforce it the same way: the chips
field disables its input and says so, and the list picker keeps the **earliest**
choices rather than whatever the browser last reported, so a stray ctrl-click
cannot silently swap out what is already charted. The search also stops at the
cap: a request still in flight would strand "searching…" in the hint with
nothing arriving to clear it. The endpoint's `SERIES_CAP` (8, shared with the
measures) stays the backstop — 5 values × 2 measures is 10 series, trimmed to 8
with a note.

The consequence to keep in mind: with nothing picked, a chart is **one line
aggregated across every value**, not the eight biggest. If discovery ("show me
the largest") is wanted back, add it as a button that fills the chips, not as a
second way to say the same thing.

### Granularity is a time bucket; Aggregate is the statistic

These two controls were saying each other's job. Granularity used to offer
"Daily average", which wired one statistic into the time bucket and left
Aggregate looking decorative — while the query had always applied `agg` to the
bucket. So the labels are now plain time buckets ("Hourly (as published)",
"Daily"), and Aggregate names the statistic: **Daily + Maximum is a daily high**,
and the card's sub-line says `daily maximum`. At the published cadence Aggregate
still matters, but only where several rows share one interval — the hint under
it says which case the current form is in.

Verified against SQL, because a label change that quietly kept averaging would
be worse than the original: three hubs over seven days returned 21 points, all
equal to `MAX(settlementpointprice)` grouped by day, with the first point 45.2
against an average of 26.59 for the same bucket.

### Chart forms: two time forms, and ranked bars only as a last resort

`forms` is `['lines', 'stack']` for any table with a date column, and `['bars']`
for the five or so sources without one — those have no axis to plot time
against, so ranked bars stay reachable there rather than leaving a topic with no
chart at all. The popup follows that list; it does not offer ranked bars
alongside a time form.

**`stack` is the same query as `lines`.** Stacking is a drawing decision, not a
different question, so the endpoint changes only the label it echoes back and
`SIStack` does the work. Two rules in that component:

- **Negatives stack downward from zero**, with a zero rule drawn when any
  appear. ERCOT prices go negative, and a bar that netted +40 against −40 into
  nothing would be a lie about a busy interval. Verified on 2026-11-01, where
  `PANDA_T1_CC1`/`CT2` go to −76.66: ten segments below the line, eighty-six
  above.
- **Series need not share an x grid.** Each is indexed by position and the union
  is walked, so a gap in one series is simply absent from that column instead of
  shifting everything after it.

A stacked chart is only honest when the parts belong to one whole, which the
hint under the control says. The bar width follows the granularity, so the
coarser buckets are also the readable ones.

### What it costs

Honest numbers from this machine, so nobody optimizes the wrong thing:

| Request | Time |
|---|---|
| `op=options`, first ever call on a 24M-row table (profiles it) | ~17 s |
| `op=options`, same table within 24 h (cached) | instant |
| A 7-day chart from a normal report (`np4_190`) | ~1 s |
| A 7-day chart from a nodal report (`np6_787`, ~7M rows in range) | 13–20 s |

The nodal cost is the scan itself, not a missing index — `idx_content_date`
already exists on the large tables. Daily buckets avoid parsing the varchar
timestamp (`DATEDIFF` on the date column instead) and save about a third; the
rest is the price of aggregating seven million rows. The popup says so when a
table is over three million rows rather than letting the page look hung.

### What it deliberately will not do

- **Derived measures.** Congestion rent is `shadowprice × constraintvalue`, and
  the builder charts one column at a time. The curated card in the dashboard
  does the arithmetic; the generic path does not guess it. Build it into
  `stats_dashboard.php` if a derived measure is worth having.
- **Saved charts.** Generated cards are session-only — no storage, no URL state.

### 5. The generated card

- Appears at the **top of the content stack**, above the five standing cards, so
  the thing just asked for is the thing in view. The dashboard stays below,
  untouched.
- Header: topic title; sub-line = the window, bucket and split **actually used** —
  if the window was clamped, show the clamped one, not what was asked for.
- Two controls: **Options** reopens the modal pre-filled with the same values,
  **✕** removes the card.
- Several generated cards stack newest-first. They are **session-only** — no
  storage, no URL state — until someone asks for saved charts.
- Multi-series colour: the green/red pair is *semantic* (`--si-dam` / `--si-rtm`)
  and means day-ahead vs real-time. A builder chart that is not DAM-vs-RTM must
  not borrow it — use an ordered `SI_SERIES` palette off the theme vars
  (`--accent`, `--accent-2`, `--ok`, `--warn`, `--ink-2`, …) and keep green/red
  reserved for the one comparison they name.

## Workflows

### Build / change the dashboard
1. Write/adjust `html/api/stats_dashboard.php`; test it directly (it's live):
   ```bash
   curl "http://localhost/Power.Talks/html/api/stats_dashboard.php" | head -c 800
   ```
   Confirm valid JSON with the four sections and a `date`.
2. Add/edit `StatsIllustratorHome` in `html/src/illustration.jsx`; route it in
   `app.jsx`; make the two `rightpanel.jsx` edits.
3. Rebuild the bundle — **must report 11 entries**:
   ```bash
   py -3 "html/rebuild_standalone.py"
   ```
4. Hard-refresh `http://localhost/Power.Talks/html/Power.Talks%20home%20page.html`
   (Ctrl+F5) and **drive the real page**: open **Stats Illustrator** from the
   sidebar; verify the 4 charts render, the right panel shows **no "For the talk"
   tab** and exactly the two artifacts.

### Add or change a charting topic
1. Edit `TOPICS` in `Database Codes/gen_chart_topics.py` (category, title, table
   stems, note) — **not** the panel, and **not** `Chart Topics.md`.
2. Re-run the generator; it rewrites the document *and* the panel's catalogue:
   ```bash
   py -3 "Database Codes/gen_chart_topics.py"
   ```
3. Hard-refresh the page. **No bundle rebuild** — `chart_topics.json` is data.
   Rebuild only if you changed `ChartTopicsCard`, the modal or the component.
4. If the new topic's table has a column shape nothing else uses, click through
   the popup once and confirm the control it produced makes sense. The mapping
   table in §3 is the thing to fix if it doesn't — not a per-topic special case.

See **Chart-Topics-Catalog** for the weekly refresh and the status model.

### Change the data
Edit the **SQL in `stats_dashboard.php`** (or seed a missing day into the tables) —
the page reflects it on the next load. **No rebuild** is needed for data, only for
the component. Freshness tracks the tables, which the nightly seed keeps current.

## Verifying

- `stats_dashboard.php` returns HTTP **200** and valid JSON at
  `http://localhost/Power.Talks/html/api/stats_dashboard.php`; the home page also 200s.
- The endpoint's `date` equals the latest day common to all four datasets; changing
  the tables (or passing `?date=`) changes the response with no redeploy.
- The served bundle contains the component: decode the `illustration.jsx` manifest
  entry and grep for `function StatsIllustratorHome` / `window.StatsIllustratorHome`,
  and the `app.jsx` entry for `<StatsIllustratorHome/>`.
- Right panel on this section: only the **Artifacts** tab; exactly **Write a briefing
  note** + **Summarise as a tweet thread**.
- Spot-check a number: run the same SQL in MySQL (e.g. one DAM `settlementpointprice`
  hour at `HB_BUSAVG`, or `SUM(shadowprice*constraintvalue)` for a top DAM congestion
  pair) and compare to the endpoint's JSON.
- `html/api/chart_topics.json` exists, parses, and its topic count matches the
  tally line in `Design Documents/Chart Topics.md` — both come from one run.
- Right panel on this section: **Charting Topics** and **Artifacts**, no "For the
  talk"; the topics card lists every category, STALE topics present but disabled.
- The panel **opens on Charting Topics** without a click. Then navigate to another
  section and back: Paper Trails must land on "For the talk" with no Charting
  Topics tab at all, and returning here must land on Charting Topics again.
- `chart_builder.php?op=options&topic=<id>` returns a time control, at least one
  measure, and a class selector for each low-cardinality text column of that
  table — compare against `SHOW COLUMNS` on it.
- **Injection, deliberately.** `&split=1;DROP TABLE …`, `&measure=../x`,
  `&table=information_schema.tables`, `&table=<another topic's table>`,
  `&agg=count(*),sleep(5)`, `&pick[1=1 OR ``a``][]=x`, `&topic=../../etc/passwd`
  must each return a clean JSON 400/404, never SQL and never HTML — then the
  targeted table must still answer a normal request.
- **Each card states its own range and the section header states none.** The
  decisive check is a request that overruns the data: ask the DAM
  settlement-point topic for 2026-06-25 → 2026-07-05 when the table starts
  2026-07-02, and the card must say `2026-07-02 → 2026-07-05 · 4 days`, not the
  eleven days asked for. On a generated card that text leads the sub-line, there
  is no badge beside it, and no table name anywhere in it.
- **The worked example.** DAM settlement-point prices: add `HB_BUSAVG`,
  `HB_NORTH` and `HB_HOUSTON` as chips, set Granularity to **Daily** and
  Aggregate to **Maximum**. Expect three lines, a legend of the three hubs, a
  sub-line reading `daily maximum · by settlementpoint`, and values equal to
  `MAX()` per day in SQL — not the average. Then try to add a sixth point: the
  field must stop at five, disable itself, and come back the moment a chip is
  removed.
- **Stacked bars draw what the data says.** Three settlement points over seven
  daily buckets must give 7 columns × 3 segments, contiguous (each segment's
  top meets the next one's bottom), with each segment's share of the column's
  pixels equal to its share of the day's total — measured, not eyeballed. Then
  pick a window containing negative prices at the published cadence and confirm
  they stack *below* a drawn zero line.
- **Measure is one value.** On a many-measure table (the seven-day load forecast
  has nine weather zones) the control must be a plain `<select>`: one selected,
  one line, the y label naming it, no legend, and **Options** reopening on the
  same value.
- **The `measure[]` form still works by URL** — two measures that share units
  draw one line each with the legend naming both; two that do not carry the
  scale-mismatch note. Exercise it with a request, not through the popup.
- **Cross-check a generated chart against the dashboard.** Build DAM prices at
  `HB_BUSAVG` through the builder and compare the first hour with
  `prices_hub.dam.y[0]` from `stats_dashboard.php`; they are different queries
  over the same rows and must agree exactly.
- Generate a chart for a **PARTIAL** topic and confirm the line **breaks** across
  the missing intervals and the card quotes its coverage.
- Ask a nodal topic for 90 days: the response must come back **clamped to 31**
  with a note, not hang.
- Split a topic with hundreds of distinct values: the note must say "showing the
  8 largest of N", and the chart must still be at its **published cadence** — a
  daily-looking chart there means the series cap is being applied after the data
  query instead of before it.

## Common mistakes

| Mistake | Fix |
|---|---|
| Charts blank / "couldn't load" | Apache/MySQL down or the endpoint errored — open `stats_dashboard.php` directly, read its `error` |
| Endpoint 500 "Class mysqli not found" | Enable `php_mysqli` in WAMP's PHP config, restart Apache |
| Hard-coded DB password in PHP | Read `Database Codes/ercot_api/db_config.json` so credentials stay in one place |
| Tried to open a MySQL connection from the browser / JSX | Not possible — the browser calls the PHP endpoint, which runs the SQL |
| Added a chart library from a CDN | Framework loads no bundler/chart lib — draw inline SVG with CSS-var theming |
| Split the component into a new `src/*.jsx` | Keep it in `illustration.jsx`, or hand-add a manifest + ANCHORS entry (else rebuild < 11) |
| Edited component but page unchanged | Served page is a frozen bundle — `rebuild_standalone.py` then Ctrl+F5 (data needs no rebuild) |
| Wrong settlement-point column | DAM `np4_190` = `settlementpoint`; RT `np6_905` = `settlementpointname`. Both filter `HB_BUSAVG` |
| SCED congestion rents dwarf/undershoot DAM | Multiply 5-min SCED rents by `5/60` (hourly-equivalent) before summing; DAM is already hourly |
| Chart mixes days / real-time day empty | Target the latest `deliverydate` on the DAM anchors; RT (`content_date`) and zone (`operday`) tables may lag — render their gaps, or pass `?date=` |
| AS sub-chart or zone bars blank | That type/day has no rows — show a "no data" placeholder, don't break the axis |
| Missing a day in a source table | Backfill it (`seed_data_product_tables.py --date <d> <EMIL> --reseed-existing`) — see the daily-tables skill |
| SQL injection via `?date=` | Bind it with a prepared statement; keep the endpoint SELECT-only |
| Topic list hand-written in `rightpanel.jsx` | It comes from `chart_topics.json`, generated from `TOPICS` — two lists diverge in a week |
| Edited `Chart Topics.md` to add a topic | It is generated; edit `TOPICS` and re-run the generator |
| Column/table name pasted into the builder's SQL | Accept identifiers only from the server-side profile; bind values. Otherwise it is an injection endpoint |
| Builder hangs on a nodal topic | Clamp the window (31 days sub-hourly), cap series (8) and points (20k); `np6_787` is tens of millions of rows |
| 9,000-entry dropdown for a resource node | `> 200` distinct → typeahead with a top-N default |
| STALE topics filtered out of the panel | Show them disabled — a greyed topic is how a broken ingest gets noticed |
| Generated chart borrows green/red | That pair *means* DAM vs RTM; use the `SI_SERIES` palette for anything else |
| Popup rendered inside the right panel | It is modal over the content window — the panel is ~300px, too narrow for real controls |
| Rebuilt the bundle to publish a new topic | `chart_topics.json` is data; rebuild only for component changes |
| Chart silently became daily | The series cap was applied after the data query — pre-rank the split values, then fetch only those |
| Default measure is an id | Rank measures (`measure_rank`) and let the topic title break ties; ordinal order puts `constraintid` first |
| "Unexpected token <" in the browser | A PHP notice rendered as xdebug HTML — `ini_set('display_errors','0')` and return `{"error": …}` |
| Typeahead for `HB_` returns `BRAUNIG_VHB1` | `_` is a LIKE wildcard — escape the query and use `ESCAPE` |
| First click on a nodal topic takes ~17s | That is the one-off column profile; it caches for 24 h. Don't "fix" it by dropping the DISTINCT probes |

## Related skills

- **Set-Power-Talks-Website-Framework** — app shell, bundle pipeline, module
  contract, right panel.
- **ERCOT Public API - Daily Data Tables Update** — how the `stats_illustrator`
  tables (this dashboard's live source) are seeded/refreshed.
- **Chart-Topics-Catalog** — the editorial `TOPICS` list, the weekly refresh that
  writes both `Chart Topics.md` and this section's `chart_topics.json`, and what
  READY / PARTIAL / STALE mean.
- **Set-ERCOT-Homepage** — the `market-home` view whose Quick-Access grid links into
  this section, and the model for a section with no "For the talk" tab.
