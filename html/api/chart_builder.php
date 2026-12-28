<?php
/**
 * chart_builder.php — ad-hoc charts for any topic in the chart-topic catalogue.
 *
 * The Stats Illustrator homepage has five curated cards (stats_dashboard.php).
 * This is the other half: the right panel's "Available Charting Topics" list
 * hands a topic id over here, and the options popup and the generated chart
 * card are both served from this one endpoint.
 *
 *   ?op=options&topic=<id>   what can be chosen for this topic, introspected
 *                            live from the table's own columns
 *   ?op=data&topic=<id>&...  chart-ready series for the chosen options
 *   ?op=values&...&q=        distinct values of one class column, for a
 *                            typeahead on a column with too many to list
 *
 * WHY INTROSPECT RATHER THAN HAND-WRITE. There are ~70 topics over ~90 tables
 * and each ERCOT report normalizes differently. Options are therefore derived
 * from the columns that are actually there: the date column becomes the time
 * period, the time-of-day parts become the x granularity, a low-cardinality
 * text column becomes a class selector, and a numeric column becomes a
 * measure. The catalogue (chart_topics.json, written weekly by
 * Database Codes/gen_chart_topics.py) supplies only the topic list, the
 * resolved table names and the published cadence.
 *
 * WHAT THE QUERY STRING MAY NOT DO. It never names a table or a column. The
 * topic id resolves to tables through the catalogue; every column name is
 * accepted only if it appears in the profile this endpoint just read out of
 * information_schema. Values bind as parameters. A chart builder that pastes
 * `&split=` into SQL is an injection endpoint with a chart on top.
 *
 * Series come back in the SAME SHAPE stats_dashboard.php uses — {x, y, step}
 * with x in hours since midnight of the window's first day, sparse, gaps
 * omitted — so the page's existing SIXY / SIHBar draw a generated chart with
 * no new primitive.
 *
 * Read-only: SELECTs against `stats_illustrator`, nothing else.
 */

header('Content-Type: application/json');
header('Cache-Control: no-store');

// This endpoint's body must stay parseable JSON. With display_errors on (and
// xdebug installed, as WAMP ships it) a single notice prepends an HTML table
// and the chart fails with "Unexpected token <" instead of a real message.
// Errors still go to the log; real failures come back as {"error": ...} below.
ini_set('display_errors', '0');

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

const CATALOGUE  = __DIR__ . '/chart_topics.json';
const CACHE_DIR  = __DIR__ . '/cache';
const CACHE_TTL  = 86400;      // profile cache: a day. Chart data is never cached.
const CLASS_MAX  = 200;        // more distinct values than this -> typeahead
// How many measures may be overlaid on one chart. SERIES_CAP still bounds the
// total, so 2 measures split 4 ways is 8 lines, not 8 per measure.
const MEASURE_CAP = 6;
const SERIES_CAP = 8;          // default series ceiling; top-N by |measure|
const ROW_CAP    = 40000;      // grouped rows we will accept before coarsening
const BAR_ROWS   = 20;         // ranked-bar list length
// A table this small can be grouped in full, so a multi-year window costs no
// more than a scan of the whole thing. Above it the day ceiling still applies:
// NP4-159-CD is also posted "as needed" and holds 4.5M rows, and a three-year
// raw GROUP BY over that is the hang the ceiling exists to prevent.
const LONG_WINDOW_ROWS = 250000;
// A box plot needs the RAW values: quartiles cannot be composed out of
// per-bucket averages, and MySQL 8 has no PERCENTILE_CONT to push the work
// into the server. So the values come back row by row and are sorted here,
// and past this many rows in the window the request is REFUSED rather than
// sampled -- a LIMIT without an ORDER BY returns storage order, which on
// these tables clusters by settlement point, and quartiles of that would
// look entirely plausible and be wrong.
const BOX_ROWS     = 200000;
const BOX_BUCKETS  = 180;      // boxes across one plot before it is unreadable
const BOX_SERIES   = 4;        // side-by-side boxes inside one interval
const BOX_OUTLIERS = 60;       // dots drawn beyond the whiskers, per box

/* ── small helpers ───────────────────────────────────────────────────────── */

function fail(string $msg, int $code = 400, array $extra = []) {
    http_response_code($code);
    echo json_encode(['error' => $msg] + $extra);
    exit;
}

function rows(mysqli $db, string $sql, array $params = []): array {
    $st = $db->prepare($sql);
    if ($params) $st->bind_param(str_repeat('s', count($params)), ...$params);
    $st->execute();
    $res = $st->get_result();
    $out = [];
    while ($r = $res->fetch_assoc()) $out[] = $r;
    $st->close();
    return $out;
}

function db(): mysqli {
    $p = __DIR__ . '/../../Database Codes/ercot_api/db_config.json';
    $cfg = json_decode(@file_get_contents($p), true);
    if (!$cfg) fail('Cannot read db_config.json', 500);
    $db = new mysqli($cfg['host'], $cfg['user'], $cfg['password'],
                     $cfg['database'], (int)$cfg['port']);
    $db->set_charset('utf8mb4');
    return $db;
}

/* ── the catalogue: the only source of topics and tables ─────────────────── */

function catalogue(): array {
    $raw = @file_get_contents(CATALOGUE);
    if ($raw === false) {
        fail('chart_topics.json is missing — run: py -3 "Database Codes/gen_chart_topics.py"', 503);
    }
    $j = json_decode($raw, true);
    if (!$j || empty($j['categories'])) fail('chart_topics.json is unreadable', 500);
    return $j;
}

function find_topic(string $id): array {
    foreach (catalogue()['categories'] as $cat) {
        foreach ($cat['topics'] as $t) {
            if ($t['id'] === $id) return $t;
        }
    }
    fail('Unknown topic: ' . $id, 404);
}

/** The table the request may touch — validated against the topic, not trusted. */
function pick_table(array $topic, ?string $want): array {
    $srcs = array_values(array_filter($topic['sources'] ?? [], fn($s) => !empty($s['table'])));
    if (!$srcs) fail('Topic "' . $topic['id'] . '" has no table in the database yet', 409);
    if ($want !== null && $want !== '') {
        foreach ($srcs as $s) if ($s['table'] === $want) return $s;
        fail('Table is not a source of this topic', 400);
    }
    return $srcs[0];
}

/* ── column profiling ────────────────────────────────────────────────────── */

// Time-of-day parts. These are not user choices: they define where a row sits
// on the x axis, and the cadence decides the step width.
const TIME_PARTS = ['scedtimestamp', 'sced_timestamp', 'rtdtimestamp',
                    'interval_ending', 'intervalending', 'intervalendingtime',
                    'hourending', 'hour_ending', 'hourbeginning', 'deliveryhour',
                    'deliveryinterval', 'intervalid', 'hour', 'interval'];

// Seeder bookkeeping and raw report echoes of the normalized date. Hidden from
// both measures and class selectors: charting them is never the intent.
const HIDE_EXACT = ['id', 'row_id', 'rowid', 'posted_datetime', 'posting_datetime',
                    'posted', 'post_datetime', 'postdatetime', 'source_file',
                    'sourcefile', 'emil_product', 'emilproduct', 'load_batch',
                    'inserted_at', 'created_at', 'updated_at', 'dstflag',
                    'dstflag_', 'repeatedhourflag', 'repeated_hour_flag'];

const DATEISH = ['deliverydate', 'delivery_date', 'operday', 'oper_day', 'date',
                 'content_date', 'postdate', 'post_date'];

function is_numeric_type(string $t): bool {
    return in_array($t, ['decimal', 'double', 'float', 'int', 'bigint',
                         'mediumint', 'smallint', 'tinyint', 'numeric'], true);
}

/**
 * How likely a numeric column is the thing someone wants to chart. The first
 * measure becomes the default, and in ordinal order that is often an id --
 * `constraintid` sits before `shadowprice` in NP4-191, so a ranked-bar chart
 * would open by summing identifiers. Identifier-looking columns stay available
 * in the dropdown; they just stop winning the default.
 */
function measure_rank(string $name): int {
    $n = strtolower($name);
    // Tier 0: a market outcome -- what a chart of this report is normally
    // about. Tier 1: a quantity, true but usually supporting. NP4-191 holds
    // both `constraintlimit` and `shadowprice`, and the rent chart wants the
    // price, so these cannot share a rank.
    foreach (['price', 'mcpc', 'rent', 'lambda', 'shadow', 'cost', 'charge'] as $k) {
        if (str_contains($n, $k)) return 0;
    }
    foreach (['load', 'mw', 'value', 'quantity', 'volume', 'capacity', 'offer',
              'award', 'forecast', 'actual', 'cleared', 'limit', 'flow',
              'output', 'energy', 'telemetered', 'basepoint'] as $k) {
        if (str_contains($n, $k)) return 1;
    }
    if (str_ends_with($n, 'id') || str_ends_with($n, 'num')
        || str_ends_with($n, 'number') || str_ends_with($n, 'flag')) return 3;
    return 2;
}

/**
 * The measure a topic should open on. Ranking by name alone cannot tell
 * "congestion rents" from "shadow price duration curves" -- both live in
 * NP4-191 -- so the topic's own words break the tie. Table-level ranking stays
 * in the cached profile; this per-topic nudge is applied on each request.
 */
function pick_measure(array $prof, string $title): ?string {
    $cols = array_column($prof['measures'], 'col');
    if (!$cols) return null;
    $t = strtolower(preg_replace('/[^a-z0-9]+/i', ' ', $title));
    $best = null; $bestScore = 99;
    foreach ($cols as $i => $c) {
        $n = strtolower($c);
        $score = measure_rank($c) * 10 + min(9, $i);
        // Does the topic name this column? "shadow price" -> shadowprice.
        $squashed = str_replace(' ', '', $t);
        if (str_contains($squashed, $n) || str_contains($n, str_replace(' ', '', $t))) {
            $score -= 25;
        } else {
            foreach (['shadow', 'price', 'rent', 'mcpc', 'lambda', 'load',
                      'forecast', 'actual', 'offer', 'award', 'capacity',
                      'limit', 'flow', 'energy'] as $w) {
                if (str_contains($t, $w) && str_contains($n, $w)) { $score -= 8; break; }
            }
        }
        if ($score < $bestScore) { $bestScore = $score; $best = $c; }
    }
    return $best;
}

function is_text_type(string $t): bool {
    return in_array($t, ['varchar', 'char', 'enum', 'text', 'tinytext'], true);
}

/**
 * Columns that are two readings of one quantity: the price before a correction
 * and the price after it. ERCOT names them by suffix -- spporiginal /
 * sppcorrected, cappedlmporiginal / cappedlmpcorrected -- and that suffix rule
 * picks out exactly the fourteen price-correction tables in this schema and
 * nothing else, which is why it is a rule and not a list of table names.
 *
 * The DIFFERENCE is what a correction report is about, and no column holds it:
 * "how big was the correction" cannot be charted without deriving it.
 */
function correction_pairs(array $cols): array {
    $out = [];
    foreach ($cols as $lc => $c) {
        if (!is_numeric_type($c['type']) || !str_ends_with($lc, 'original')) continue;
        $stem = substr($lc, 0, -strlen('original'));
        $corr = $stem . 'corrected';
        if (!isset($cols[$corr]) || !is_numeric_type($cols[$corr]['type'])) continue;
        $out[] = ['stem' => $stem === '' ? 'value' : $stem,
                  'orig' => $c['name'], 'corr' => $cols[$corr]['name']];
    }
    return $out;
}

/**
 * Measures that are not columns: how MANY rows an interval holds, and how BIG
 * the correction in it was. Both are published in the profile so the popup can
 * offer them and op_data can rebuild the same SQL from the same id -- the
 * client sends an id, never an expression.
 *
 * `kind` is what both ends switch on. A count has one value per interval, so
 * there is no spread to box and no statistic to take of it; a delta has both.
 *
 * Why these two at all: a price-correction report publishes one posting per
 * event, and a chart of `spporiginal` against time is every corrected
 * settlement point scattered over one day -- true, unreadable, and not what
 * "price-correction frequency and magnitude" asks. Frequency is a count and
 * magnitude is a difference, and neither was reachable from a column list.
 */
function derived_measures(array $cols): array {
    $pairs = correction_pairs($cols);
    if ($pairs) {
        // A correction report asks exactly two questions and the dropdown
        // offers exactly those two, because every other measure on this table
        // is a step on the way to one of them: the two raw price columns are
        // only interesting as a difference, a count of ROWS is a count of
        // settlement points rather than of corrections, and a count of
        // POSTINGS is a count of files.
        //
        // Frequency is counted DISTINCTLY within one delivery unit. ERCOT
        // republishes the same corrected price for hundreds of settlement
        // points in the same hour -- 13,344 rows for one event -- so COUNT(*)
        // measures how wide the market is, not how much was corrected.
        // COUNT(DISTINCT delivery-unit, difference) measures the corrections:
        // on NP4-196's one event it is 1,115 rather than 13,344.
        $unit = delivery_unit($cols);
        $out = [['col' => '__count__', 'kind' => 'count', 'distinct' => true,
                 'label' => 'Frequency — distinct ' . $pairs[0]['stem']
                          . ' corrections per ' . $unit,
                 'axis'  => 'distinct corrections',
                 'unit'  => $unit,
                 'orig'  => $pairs[0]['orig'], 'corr' => $pairs[0]['corr']]];
        foreach ($pairs as $p) {
            $out[] = ['col' => '__delta_' . $p['stem'] . '__', 'kind' => 'delta',
                      'label' => 'Magnitude — ' . $p['corr'] . ' − ' . $p['orig'],
                      'axis'  => 'Δ ' . $p['stem'], 'abs' => false,
                      'unit'  => $unit, 'distinct' => true,
                      'orig'  => $p['orig'], 'corr' => $p['corr']];
        }
        return $out;
    }
    $out = [['col' => '__count__', 'kind' => 'count',
             'label' => 'Frequency — row count', 'axis' => 'rows']];
    if (isset($cols['posted_datetime'])) {
        $out[] = ['col' => '__postings__', 'kind' => 'count',
                  'label' => 'Frequency — postings', 'axis' => 'postings'];
    }
    return $out;
}

/**
 * The delivery unit a correction belongs to, named for the reader.
 *
 * ERCOT corrects a real-time price per 15-minute delivery interval and a
 * day-ahead price per delivery hour, and "how many different corrections did
 * that interval carry" is the frequency question -- so the unit has to be read
 * off the table's own columns rather than assumed. x_expr() already groups on
 * exactly these columns; this only puts a word to it.
 */
function delivery_unit(array $cols): string {
    if (isset($cols['deliveryinterval']) || isset($cols['intervalid'])) {
        return '15-minute interval';
    }
    if (isset($cols['deliveryhour']) || isset($cols['hourending'])) return 'hour';
    return 'interval';
}

/** Step width in hours implied by a report's published cadence. */
function cadence_step(?string $freq, array $cols): float {
    $f = strtolower($freq ?? '');
    if (str_contains($f, '5 minute') || str_contains($f, 'per sced run')
        || str_contains($f, 'per rtd run')) return 5 / 60;
    if (str_contains($f, '15 minute')) return 0.25;
    if (str_contains($f, 'hourly') || str_contains($f, 'per hruc run')) return 1.0;
    // No usable cadence string — fall back to the columns that are present.
    if (isset($cols['scedtimestamp']) || isset($cols['sced_timestamp'])) return 5 / 60;
    if (isset($cols['deliveryinterval']) || isset($cols['intervalid'])) return 0.25;
    if (isset($cols['hourending']) || isset($cols['deliveryhour'])) return 1.0;
    return 24.0;
}

/**
 * The widest window this table may be charted over.
 *
 * The flat old rule (31 days sub-hourly, 92 days otherwise) read the shape of
 * ONE posting rather than the rate postings arrive at. cadence_step() sees
 * `deliveryhour` on a price-correction report and calls it hourly, but ERCOT
 * issues those a handful of times a year -- so the topic was capped at a span
 * too short to hold two events, and a "frequency and magnitude" chart could
 * never show a frequency.
 *
 * Event-driven reports therefore get three years, but only while the whole
 * table still fits inside LONG_WINDOW_ROWS. Cadence says a long window is the
 * MEANINGFUL one; size says it is an AFFORDABLE one; both have to hold.
 */
function window_ceiling(array $prof): int {
    $f = strtolower((string)($prof['freq'] ?? ''));
    // "As Needed" only. "Event - Per DAM Run" also starts with "Event -" but
    // fires daily, so it has no trouble filling a 30-day window and does not
    // need -- or want -- a three-year default.
    $event = str_contains($f, 'as needed');
    if ($event && (int)($prof['rows'] ?? 0) <= LONG_WINDOW_ROWS) return 1096;
    return ($prof['step'] ?? 24) < 1 ? 31 : 92;
}

/**
 * Profile one table: which column is the clock, which are classes, which are
 * measures. Cached for a day because SELECT DISTINCT over a nodal table is the
 * expensive part of this endpoint; chart data itself is always live.
 */
function profile(mysqli $db, array $src, bool $use_cache = true): array {
    $tbl = $src['table'];
    // v2 added max_days; v3 added `derived` and the two extra forms; v4 changed
    // what `derived` and `forms` HOLD for a correction table. An entry from an
    // earlier version is missing a key the popup now reads, or carries a form
    // the data path no longer offers, and the failure is silent -- so the
    // version rides in the filename.
    $key = CACHE_DIR . '/chart_options_v4_' . preg_replace('/[^a-z0-9_]/i', '', $tbl) . '.json';
    if ($use_cache && is_file($key) && (time() - filemtime($key)) < CACHE_TTL) {
        $hit = json_decode(@file_get_contents($key), true);
        if ($hit) { $hit['cached'] = true; return $hit; }
    }

    $cols = [];
    foreach (rows($db,
        'SELECT column_name AS n, data_type AS t, column_type AS ct
           FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ?
          ORDER BY ordinal_position', [$tbl]) as $r) {
        $cols[strtolower($r['n'])] = ['name' => $r['n'], 'type' => $r['t'], 'ct' => $r['ct']];
    }
    if (!$cols) fail('Table not found: ' . $tbl, 404);

    // The clock. Prefer what the catalogue measured, then the usual suspects —
    // same order the generator uses, so the document and the page agree.
    $date_col = null;
    $cand = array_filter(array_merge([$src['date_col'] ?? null], DATEISH));
    foreach ($cand as $c) {
        if ($c && isset($cols[strtolower($c)])) { $date_col = $cols[strtolower($c)]['name']; break; }
    }

    $range = ['min' => null, 'max' => null];
    if ($date_col) {
        $r = rows($db, "SELECT MIN(`$date_col`) AS a, MAX(`$date_col`) AS b FROM `$tbl`");
        $range = ['min' => substr((string)($r[0]['a'] ?? ''), 0, 10) ?: null,
                  'max' => substr((string)($r[0]['b'] ?? ''), 0, 10) ?: null];
    }

    // Probe distinct values over a short recent window, anchored on the table's
    // OWN last day — a dormant report still has to describe itself.
    $probe_from = $range['max'] ? date('Y-m-d', strtotime($range['max'] . ' -14 day')) : null;

    $classes = $measures = $hidden = [];
    foreach ($cols as $lc => $c) {
        $name = $c['name'];
        if (in_array($lc, HIDE_EXACT, true)) { $hidden[] = $name; continue; }
        if ($date_col !== null && $lc === strtolower($date_col)) continue;
        if (in_array($lc, TIME_PARTS, true)) { $hidden[] = $name; continue; }
        if (in_array($lc, DATEISH, true) || $c['type'] === 'date'
            || $c['type'] === 'datetime' || $c['type'] === 'timestamp') {
            $hidden[] = $name; continue;         // a second date is never the chart
        }
        if (is_numeric_type($c['type'])) {
            $measures[] = ['col' => $name, 'type' => $c['type']];
            continue;
        }
        if (!is_text_type($c['type'])) { $hidden[] = $name; continue; }

        // Text: a class column if it has few enough distinct values to pick from.
        $sql = "SELECT DISTINCT `$name` AS v FROM `$tbl`";
        $p = [];
        if ($date_col && $probe_from) { $sql .= " WHERE `$date_col` >= ?"; $p[] = $probe_from; }
        $sql .= " ORDER BY v LIMIT " . (CLASS_MAX + 1);
        try {
            $vals = array_values(array_filter(
                array_map(fn($r) => $r['v'], rows($db, $sql, $p)),
                fn($v) => $v !== null && $v !== ''));
        } catch (Throwable $e) {
            $hidden[] = $name; continue;
        }
        $trunc = count($vals) > CLASS_MAX;
        // A truncated column still ships a sample. An empty box offers the
        // user nothing to recognize; 40 real values plus op=values lookup lets
        // them both browse and search.
        $classes[] = ['col' => $name,
                      'values'   => $trunc ? [] : $vals,
                      'sample'   => $trunc ? array_slice($vals, 0, 40) : [],
                      'distinct' => $trunc ? null : count($vals),
                      'truncated' => $trunc,
                      'input' => $trunc ? 'typeahead' : 'multiselect'];
    }

    // Stable sort (PHP >= 8.0), so within a rank the table's own order holds.
    usort($measures, fn($a, $b) => measure_rank($a['col']) <=> measure_rank($b['col']));

    $step = cadence_step($src['freq'] ?? null, $cols);
    $buckets = [['id' => 'raw', 'label' => $step >= 24 ? 'Daily (as published)'
                  : ($step >= 1 ? 'Hourly (as published)'
                  : ($step >= 0.25 ? '15-minute (as published)' : '5-minute (as published)'))]];
    // Granularity names the TIME BUCKET only. Calling the coarser ones
    // "hourly average" / "daily average" wired one statistic into the control
    // and left the Aggregate selector looking decorative -- "Daily" + "Maximum"
    // is a daily high, and that has always been what the query does.
    if ($step < 1)  $buckets[] = ['id' => 'hour', 'label' => 'Hourly'];
    if ($step < 24) $buckets[] = ['id' => 'day', 'label' => 'Daily'];

    // Approximate row count, for the popup's warning. information_schema's
     // estimate is free; COUNT(*) on a 24M-row table is not.
    $size = rows($db, 'SELECT table_rows AS n FROM information_schema.tables
                         WHERE table_schema = DATABASE() AND table_name = ?', [$tbl]);
    $prof = [
        'table'      => $tbl,
        'rows'       => (int)($size[0]['n'] ?? 0),
        'stem'       => $src['stem'] ?? null,
        'date_col'   => $date_col,
        'range'      => $range,
        'freq'       => $src['freq'] ?? null,
        'expect'     => $src['expect'] ?? null,
        'step'       => round($step, 6),
        'buckets'    => $buckets,
        'classes'    => $classes,
        'measures'   => $measures,
        'hidden'     => $hidden,
        // A table with a time axis gets the time-based forms. Ranked bars stay
        // for the handful of tables with no date column at all, where there is
        // nothing to plot a time axis against.
        //
        // `tbars` is one bar per interval rising from zero -- the same drawing
        // SIStack already does, since a stack of one series IS a bar chart --
        // but named for what it is, so a frequency chart does not have to be
        // asked for under the word "stacked". `box` draws the SPREAD of an
        // interval's raw values instead of one statistic of them.
        //
        // A correction table gets only the two drawings its two questions have
        // answers in: a scatter of one dot per delivery unit for the frequency,
        // and a box per week or month for the magnitude. Step lines and stacked
        // bars both imply a value that continues between its neighbours, and a
        // correction is a point event that does not.
        'forms'      => $date_col
                        ? (correction_pairs($cols) ? ['dots', 'box']
                                                   : ['tbars', 'lines', 'stack', 'box'])
                        : ['bars'],
        'derived'    => derived_measures($cols),
        // What the popup switches its whole option set on. Published rather
        // than re-derived in JSX, so the suffix rule lives in one place.
        'corrections'=> (bool)correction_pairs($cols),
        'profiled_at'=> date('c'),
        'cached'     => false,
    ];
    // Published so the popup offers exactly the ranges the data path will
    // honour. Two copies of this rule -- one in PHP, one in JSX -- would drift
    // into a chip that silently clamps to a quarter of what it says.
    $prof['max_days'] = window_ceiling($prof);
    if (!is_dir(CACHE_DIR)) @mkdir(CACHE_DIR, 0777, true);
    @file_put_contents($key, json_encode($prof));   // best effort; never fatal
    return $prof;
}

/* ── x-axis SQL ──────────────────────────────────────────────────────────── */

/** '01:00' and '1' and '24' all have to land on the same number. */
function hour_expr(string $col): string {
    return "CAST(SUBSTRING_INDEX(CAST(`$col` AS CHAR), ':', 1) AS DECIMAL(12,4))";
}

/**
 * SQL for "hours since midnight of $from", and the step width it implies.
 * Each x is the LEFT edge of its interval, matching the dashboard: a value
 * holds flat for `step` hours and the renderer never interpolates.
 */
function x_expr(array $prof, string $from, array $colmap): array {
    $dc = $prof['date_col'];
    $has = fn($n) => isset($colmap[$n]);
    $day = $dc ? "DATEDIFF(`$dc`, '$from') * 24" : "0";

    foreach (['scedtimestamp', 'sced_timestamp', 'rtdtimestamp'] as $ts) {
        if ($has($ts)) {
            $real = $colmap[$ts]['name'];
            // 'MM/DD/YYYY HH:MM:SS' varchar — the seeder keeps it raw.
            return ["TIMESTAMPDIFF(SECOND, '$from 00:00:00',
                      STR_TO_DATE(`$real`, '%m/%d/%Y %H:%i:%s')) / 3600", 5 / 60];
        }
    }
    foreach (['interval_ending', 'intervalending'] as $ie) {
        if ($has($ie)) {
            $real = $colmap[$ie]['name'];
            $t = $colmap[$ie]['type'];
            $parsed = in_array($t, ['datetime', 'timestamp'], true)
                ? "`$real`"
                : "STR_TO_DATE(`$real`, '%m/%d/%Y %H:%i:%s')";
            // interval_ENDING: shift back one interval so x is the left edge.
            return ["TIMESTAMPDIFF(SECOND, '$from 00:00:00', $parsed) / 3600
                     - " . (5 / 60), 5 / 60];
        }
    }
    $hcol = null;
    foreach (['hourending', 'hour_ending', 'deliveryhour', 'hourbeginning'] as $h) {
        if ($has($h)) { $hcol = $colmap[$h]; break; }
    }
    $icol = null;
    foreach (['deliveryinterval', 'intervalid'] as $i) {
        if ($has($i)) { $icol = $colmap[$i]; break; }
    }
    if ($hcol) {
        // hourending 1..24 -> left edge is he-1; hourbeginning is already it.
        $base = hour_expr($hcol['name']);
        $he = strtolower($hcol['name']) === 'hourbeginning' ? $base : "($base - 1)";
        if ($icol) {
            $iv = hour_expr($icol['name']);
            return ["$day + $he + ($iv - 1) * 0.25", 0.25];
        }
        return ["$day + $he", 1.0];
    }
    return [$day, 24.0];      // one row a day: a day-wide block
}

/**
 * SQL for one time bucket, and the step width it implies. Shared by the line
 * path and the box path so that "Daily" means the same thing in both.
 */
function bucket_sel(array $prof, string $b, string $xsql, string $from, float $step): array {
    if ($b === 'hour') return ["FLOOR($xsql)", 1.0];
    // Weeks and months exist for the correction charts, whose axis is marked in
    // them. A month is not a fixed number of hours, so the bucket's LEFT EDGE
    // is exact (the first of the month) and the step is only the nominal width
    // a glyph is sized against; box_centre() computes where the box actually
    // sits.
    if ($b === 'week' && $prof['date_col']) {
        return ["FLOOR(DATEDIFF(`{$prof['date_col']}`, '$from') / 7) * 168", 168.0];
    }
    if ($b === 'month' && $prof['date_col']) {
        return ["DATEDIFF(DATE_FORMAT(`{$prof['date_col']}`, '%Y-%m-01'), '$from') * 24",
                730.0];
    }
    if ($b === 'day') {
        // Never parse a varchar timestamp just to throw the time away: a daily
        // bucket is DATEDIFF on the indexed date column, which turns a
        // 17-second nodal query into about one second.
        return [$prof['date_col']
                ? "DATEDIFF(`{$prof['date_col']}`, '$from') * 24"
                : "FLOOR(($xsql)/24)*24", 24.0];
    }
    return ["($xsql)", $step];
}

/**
 * Where a week or month box sits on the axis.
 *
 * A box's x is its bucket's LEFT EDGE, and a renderer that centres a glyph on
 * "left + half a step" is right for a fixed interval and wrong for a month:
 * February is three days narrower than January, and the first and last buckets
 * of a window are usually cut short by it. So the centre is computed here --
 * over the part of the bucket that is actually inside the window -- and sent
 * with the box.
 */
function box_centre(string $unit, string $from, float $left, int $span): float {
    $hours = 168.0;
    if ($unit === 'month') {
        $d = date('Y-m-d', strtotime($from . ' ' . sprintf('%+d', (int)round($left / 24)) . ' day'));
        $hours = (float)date('t', strtotime($d)) * 24.0;
    }
    return (max($left, 0.0) + min($left + $hours, $span * 24.0)) / 2.0;
}

/* ── op=options ──────────────────────────────────────────────────────────── */

function op_options(mysqli $db): array {
    $id = $_GET['topic'] ?? '';
    $topic = find_topic($id);
    $srcs = array_values(array_filter($topic['sources'] ?? [], fn($s) => !empty($s['table'])));
    $fresh = isset($_GET['fresh']);
    $out = [];
    foreach ($srcs as $s) $out[] = profile($db, $s, !$fresh);
    $t0 = $out ? $out[0] : null;
    // A 7-day window on a report that posts a few times a year opens on an
    // empty chart, which reads as "broken" rather than "nothing happened".
    $def = ['days'    => ($t0 && ($t0['max_days'] ?? 92) >= 1096) ? 365 : 7,
            'bucket'  => 'raw', 'agg' => 'avg', 'form' => 'lines',
            'measure' => $t0 ? pick_measure($t0, (string)$topic['title']) : null];

    // A correction report opens on its frequency. The topic is "frequency and
    // magnitude"; the table holds one posting per event; and the alternative --
    // the first numeric column over time -- is a scatter of every corrected
    // settlement point against one day.
    //
    // Drawn as a scatter, one dot per delivery hour or interval: that is the
    // unit the count is taken over, so bucketing it would add together counts
    // from intervals that were corrected independently. There is no
    // granularity to choose -- the dots are at the published unit and the axis
    // marks follow the span -- so no bucket is recommended either.
    $derived = $t0['derived'] ?? [];
    $has_delta = (bool)array_filter($derived, fn($d) => ($d['kind'] ?? '') === 'delta');
    if ($has_delta && $t0['date_col']) {
        $def['measure'] = '__count__';
        $def['form']    = 'dots';
        $def['bucket']  = 'raw';
    }
    return [
        'topic' => [
            'id' => $topic['id'], 'title' => $topic['title'],
            'category' => $topic['category'], 'status' => $topic['status'],
            'fill' => $topic['fill'], 'note' => $topic['note'],
            'last' => $topic['last'],
        ],
        'tables' => $out,
        'defaults' => $def,
    ];
}

/* ── op=values: typeahead over one class column ──────────────────────────── */

function op_values(mysqli $db): array {
    $topic = find_topic($_GET['topic'] ?? '');
    $src   = pick_table($topic, $_GET['table'] ?? null);
    $prof  = profile($db, $src);
    $col   = null;
    foreach ($prof['classes'] as $c) {
        if (strcasecmp($c['col'], (string)($_GET['col'] ?? '')) === 0) { $col = $c['col']; break; }
    }
    if ($col === null) fail('Not a class column of this table', 400);

    $q = trim((string)($_GET['q'] ?? ''));
    $args = [];
    $w = [];
    if ($prof['date_col'] && $prof['range']['max']) {
        $w[] = "`{$prof['date_col']}` >= ?";
        $args[] = date('Y-m-d', strtotime($prof['range']['max'] . ' -14 day'));
    }
    if ($q !== '') {
        // `_` and `%` are LIKE wildcards: a search for "HB_" would otherwise
        // match BRAUNIG_VHB1. Escape them so the user's text is literal.
        $w[] = "`$col` LIKE ? ESCAPE '!'";
        $esc = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $q);
        $args[] = '%' . $esc . '%';
    }
    $sql = "SELECT DISTINCT `$col` AS v FROM `{$prof['table']}`"
         . ($w ? ' WHERE ' . implode(' AND ', $w) : '')
         . " ORDER BY v LIMIT 50";
    return ['col' => $col, 'q' => $q,
            'values' => array_values(array_filter(
                array_map(fn($r) => $r['v'], rows($db, $sql, $args)),
                fn($v) => $v !== null && $v !== ''))];
}

/* ── op=data ─────────────────────────────────────────────────────────────── */

function op_data(mysqli $db): array {
    $topic = find_topic($_GET['topic'] ?? '');
    $src   = pick_table($topic, $_GET['table'] ?? null);
    $prof  = profile($db, $src);
    $tbl   = $prof['table'];

    // Rebuild the column map for identifier validation. Nothing below may name
    // a column that is not in here.
    $colmap = [];
    foreach (rows($db,
        'SELECT column_name AS n, data_type AS t FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ?', [$tbl]) as $r) {
        $colmap[strtolower($r['n'])] = ['name' => $r['n'], 'type' => $r['t']];
    }
    $resolve = function (?string $want, array $allowed, string $what) use ($colmap) {
        if ($want === null || $want === '') return null;
        $lc = strtolower($want);
        if (!isset($colmap[$lc]) || !in_array($colmap[$lc]['name'], $allowed, true)) {
            fail("Unknown $what: $want", 400);
        }
        return $colmap[$lc]['name'];
    };

    $meas_cols = array_column($prof['measures'], 'col');
    $class_cols = array_column($prof['classes'], 'col');

    // The derived measures this table offers, keyed by the id the client sends.
    // Rebuilt from the profile rather than trusted from the query string: the
    // request may name an id, never an expression.
    $derived = [];
    foreach (($prof['derived'] ?? []) as $d) $derived[$d['col']] = $d;

    // A chart may overlay SEVERAL measures. `measure` arrives either as a scalar
    // (the old single-measure form, still accepted) or as measure[]=a&measure[]=b.
    // Every one is resolved against this table's own numeric columns -- or its
    // derived ids -- before it can reach SQL; the array form must not become a
    // hole in that check.
    $notes = [];

    /* window — clamped to the table's own range, and to something a browser can
       actually draw. A 90-day nodal request would hang Apache, not fail. */
    $max = $prof['range']['max'] ?: date('Y-m-d');
    $to   = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['to'] ?? '') ? $_GET['to'] : $max;
    $days = (int)($_GET['days'] ?? 7);
    $from = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['from'] ?? '')
        ? $_GET['from'] : date('Y-m-d', strtotime("$to -" . max(1, $days - 1) . " day"));
    if ($from > $to) [$from, $to] = [$to, $from];
    $span = (int)floor((strtotime($to) - strtotime($from)) / 86400) + 1;
    $ceiling = (int)($prof['max_days'] ?? window_ceiling($prof));
    if ($span > $ceiling) {
        $from = date('Y-m-d', strtotime("$to -" . ($ceiling - 1) . " day"));
        $span = $ceiling;
        $notes[] = $ceiling >= 1096
            ? "Window clamped to $ceiling days — three years is the widest span "
              . "offered."
            : "Window clamped to $ceiling days — this report publishes "
              . ($prof['step'] < 1 ? "sub-hourly" : "daily") . " and a longer "
              . "span would return more rows than a chart can show.";
    }

    // The window's days, as the x axis labels them. Computed once here because
    // every path below returns it and the box path returns before the line
    // path would have built it.
    $days_list = [];
    for ($i = 0; $i < $span; $i++) $days_list[] = date('Y-m-d', strtotime("$from +$i day"));

    /* ── the time axis. Built here, before the measures, because a correction
       FREQUENCY is a count taken over the delivery unit and so needs the x
       expression inside its own aggregate. ── */
    [$xsql, $step] = x_expr($prof, $from, $colmap);

    // How the axis is MARKED on a correction chart: weekly up to half a year,
    // monthly beyond it. A day-by-day axis over the three-year preset is 1,096
    // tick labels on about 900 pixels, and the Granularity control that used to
    // choose a bucket is gone from these topics -- the span answers it.
    $xunit = $span > 183 ? 'month' : 'week';
    $corr  = !empty($prof['corrections']);

    $want = $_GET['measure'] ?? null;
    $measures = [];
    foreach ((is_array($want) ? $want : [$want]) as $m) {
        if (!is_scalar($m)) continue;
        $m = (string)$m;
        if (isset($derived[$m])) {
            // The profile is this endpoint's own output, but it arrives through
            // a cache FILE. Re-check the pair against information_schema before
            // either name becomes an identifier in SQL.
            foreach (['orig', 'corr'] as $k) {
                if (isset($derived[$m][$k])) $resolve($derived[$m][$k], $meas_cols, 'measure');
            }
            if (!in_array($m, $measures, true)) $measures[] = $m;
            continue;
        }
        $r = $resolve($m, $meas_cols, 'measure');
        if ($r !== null && !in_array($r, $measures, true)) $measures[] = $r;
    }
    if (!$measures) {
        $d = pick_measure($prof, (string)$topic['title']);
        if ($d !== null) $measures[] = $d;
    }
    if (!$measures) fail('This table has no numeric column to chart', 409);

    // A derived measure is charted ALONE. A count of rows and a price in
    // $/MWh share no axis, and overlaying them would invite the reader to
    // compare two unrelated scales as though they were one.
    $first_derived = null;
    foreach ($measures as $m) if (isset($derived[$m])) { $first_derived = $m; break; }
    if ($first_derived !== null && count($measures) > 1) {
        $notes[] = 'Showing `' . $derived[$first_derived]['label'] . '` on its own — '
                 . 'a derived measure has its own units, so it does not share an axis '
                 . 'with the columns it is derived from.';
        $measures = [$first_derived];
    }
    if (count($measures) > MEASURE_CAP) {
        $notes[] = 'Charting the first ' . MEASURE_CAP . ' of ' . count($measures)
                 . ' measures — more than that is unreadable on one pair of axes.';
        $measures = array_slice($measures, 0, MEASURE_CAP);
    }
    $measure = $measures[0];          // the response keeps a primary, for compatibility

    /** The axis name for a measure: a column is its own name, a derived one is
        short enough to read rotated. */
    $axis_of = function (string $m) use ($derived): string {
        return $derived[$m]['axis'] ?? $m;
    };
    $label_of = function (string $m) use ($derived): string {
        return $derived[$m]['label'] ?? $m;
    };
    $split = $resolve($_GET['split'] ?? null, $class_cols, 'split column');

    $agg = strtolower($_GET['agg'] ?? 'avg');
    if (!in_array($agg, ['avg', 'sum', 'max', 'min'], true)) fail('Unknown agg: ' . $agg);

    /** The PER-ROW expression behind a measure, or null where there is none: a
        count is about rows, not values. The box path and the series-ranking
        pass both need the row's own value rather than a statistic of it. */
    $raw_expr = function (string $m) use ($derived): ?string {
        $d = $derived[$m] ?? null;
        if ($d === null) return "`$m`";
        if ($d['kind'] === 'count') return null;
        $e = "(`{$d['corr']}` - `{$d['orig']}`)";
        return empty($d['abs']) ? $e : "ABS$e";
    };
    /** The same measure as an aggregate over a group. */
    $agg_sql = function (string $m) use ($derived, $raw_expr, $agg, $colmap, $xsql): string {
        $d = $derived[$m] ?? null;
        if ($d !== null && $d['kind'] === 'count') {
            // A correction frequency counts CORRECTIONS, and one correction
            // arrives as a row per settlement point: NP4-196's single event is
            // 13,344 rows, 20 corrected hours and 1,115 distinct corrections.
            // Counting the pair (delivery unit, difference) is what separates
            // "how much was corrected" from "how wide the market is". Inside a
            // group already keyed on the delivery unit the first term is
            // constant and the count is simply of distinct differences; in a
            // WEEK or MONTH bucket it is what stops two hours that happened to
            // be corrected by the same cent from collapsing into one.
            if ($d !== null && !empty($d['distinct']) && isset($d['corr'], $d['orig'])) {
                return "COUNT(DISTINCT ($xsql), (`{$d['corr']}` - `{$d['orig']}`))";
            }
            if ($m !== '__postings__') return 'COUNT(*)';
            // The seeder's own column, never the client's -- but the profile
            // came out of a cache file, so check it is still there before it
            // becomes an identifier.
            if (!isset($colmap['posted_datetime'])) {
                fail('This table has no posting timestamp to count', 409);
            }
            return 'COUNT(DISTINCT `' . $colmap['posted_datetime']['name'] . '`)';
        }
        return strtoupper($agg) . '(' . $raw_expr($m) . ')';
    };
    /** How a split value is ranked when there are more of them than series.
        By size for a value, by how many rows it has for a count. */
    $rank_sql = function (string $m) use ($derived, $raw_expr, $agg_sql): string {
        $d = $derived[$m] ?? null;
        if ($d !== null && $d['kind'] === 'count') return $agg_sql($m);
        return 'AVG(ABS(' . $raw_expr($m) . '))';
    };
    $counting = isset($derived[$measure]) && $derived[$measure]['kind'] === 'count';

    $form = (string)($_GET['form'] ?? 'lines');
    if (!in_array($form, ['lines', 'stack', 'tbars', 'dots', 'box', 'bars'], true)) {
        $form = 'lines';
    }
    // `stack` and `tbars` are the same query as `lines` -- how a value is drawn
    // is a drawing decision, not a different question -- so only the label
    // travels. Without a date column none of the time forms has an axis to sit
    // on. `box` is its own query: it reads values, not aggregates of them.
    if (!$prof['date_col']) $form = 'bars';
    if ($form === 'box' && $counting) {
        $notes[] = 'A count is one number per interval, so there is no spread to box — '
                 . 'drawn as ' . ($corr ? 'dots' : 'bars') . ' over time instead.';
        $form = $corr ? 'dots' : 'tbars';
    }
    // The converse: a magnitude has no single number per interval to put a dot
    // at, so asking for one is asking for the box. Only for the DERIVED
    // magnitude -- a plain column has one value per interval like any other
    // table's, and a dot of it is a fair chart.
    $is_delta = isset($derived[$measure]) && $derived[$measure]['kind'] === 'delta';
    if ($form === 'dots' && $is_delta) {
        $notes[] = 'A correction magnitude is a spread rather than one number per '
                 . 'interval — drawn as a box plot instead.';
        $form = 'box';
    }

    /* filters: each class column may restrict to picked values */
    $where = [];
    $args  = [];
    if ($prof['date_col']) {
        $where[] = "`{$prof['date_col']}` BETWEEN ? AND ?";
        $args[] = $from; $args[] = $to;
    }
    $picked = [];
    foreach (($_GET['pick'] ?? []) as $col => $vals) {
        $real = $resolve((string)$col, $class_cols, 'filter column');
        $vals = array_values(array_filter(array_map('strval', (array)$vals), fn($v) => $v !== ''));
        if (!$real || !$vals) continue;
        if (count($vals) > 400) $vals = array_slice($vals, 0, 400);
        $where[] = "`$real` IN (" . implode(',', array_fill(0, count($vals), '?')) . ")";
        foreach ($vals as $v) $args[] = $v;
        $picked[$real] = $vals;
    }
    $w = $where ? 'WHERE ' . implode(' AND ', $where) : '';

    // The popup has no "break series by" control any more: naming several values
    // of a class column IS the request for several lines. Infer the split from
    // the picks -- the column with the most values chosen wins -- so picking
    // three settlement points draws three. An explicit `split` still overrides,
    // which is what keeps the top-N-by-magnitude path reachable from the API.
    if ($split === null) {
        foreach ($picked as $col => $vals) {
            if (count($vals) >= 2
                && ($split === null || count($vals) > count($picked[$split]))) {
                $split = $col;
            }
        }
    }

    /* ── ranked bars: no time axis, one value per class ── */
    if ($form === 'bars') {
        // Ranked bars rank ONE thing. Overlaying measures is a line-chart idea;
        // here the extra ones would silently vanish, so say so instead.
        if (count($measures) > 1) {
            $notes[] = 'Ranked bars use a single measure — showing `' . $measure
                     . '`. Switch to step lines to overlay '
                     . implode('`, `', array_slice($measures, 1)) . '.';
        }
        $label = $split ?: ($class_cols[0] ?? null);
        if (!$label) fail('This table has no class column to rank', 409);
        $label = $resolve($label, $class_cols, 'split column');
        $rs = rows($db, "SELECT `$label` AS k, " . $agg_sql($measure) . " AS v
                           FROM `$tbl` $w GROUP BY k ORDER BY v DESC LIMIT " . BAR_ROWS, $args);
        return [
            'topic' => $topic['id'], 'title' => $topic['title'], 'table' => $tbl,
            'form' => 'bars', 'measure' => $measure, 'measures' => [$measure],
            'measure_label' => $label_of($measure), 'agg' => $counting ? null : $agg,
            'split' => $label, 'y_label' => $axis_of($measure),
            'window' => ['from' => $from, 'to' => $to, 'days' => $span],
            'bars' => array_map(fn($r) => ['label' => (string)$r['k'],
                                           'value' => $r['v'] === null ? null : (float)$r['v']], $rs),
            'picked' => $picked, 'notes' => $notes,
        ];
    }

    $cap = max(1, min(16, (int)($_GET['max_series'] ?? SERIES_CAP)));

    /* ── box plot: the SPREAD of an interval's values, not a statistic of it ──
       Every other form answers "what was the number"; this one answers "what
       did the numbers look like". A price correction is mostly a cent and
       occasionally a hundred dollars, so its mean says almost nothing and its
       quartiles say the lot. */
    if ($form === 'box') {
        $expr = $raw_expr($measure);

        // The bucket comes first, because a box is a GLYPH about eight pixels
        // wide rather than an interval: a year of hourly boxes is 8,760 of them
        // and not a chart.
        if ($corr) {
            // One box per axis mark, so the boxes and the labels under them are
            // the same thing: weeks up to half a year, months beyond. Nothing
            // to choose and nothing to step through -- a quarter is 13 boxes
            // and three years is 36, both comfortably readable.
            $used = $xunit;
            [$sel, $xstep] = bucket_sel($prof, $used, $xsql, $from, $step);
        } else {
            // Step to the coarsest bucket the plot can hold.
            $order = ['raw', 'hour', 'day'];
            $bucket = (string)($_GET['bucket'] ?? 'raw');
            if (!in_array($bucket, $order, true)) $bucket = 'raw';
            $slots = fn(string $b): int => $b === 'day' ? $span
                   : ($b === 'hour' ? $span * 24
                      : ($step > 0 ? (int)ceil($span * 24 / $step) : $span));
            $used = $bucket;
            foreach (array_slice($order, array_search($bucket, $order, true)) as $b) {
                $used = $b;
                if ($slots($b) <= BOX_BUCKETS) break;
            }
            if ($used !== $bucket) {
                $notes[] = 'Boxed by ' . ($used === 'day' ? 'day' : 'hour') . ' — at '
                         . ($bucket === 'raw' ? 'the published interval' : $bucket)
                         . ' this window has ' . number_format($slots($bucket))
                         . ' slots, and a box is a glyph rather than an interval.';
            }
            [$sel, $xstep] = bucket_sel($prof, $used, $xsql, $from, $step);
        }

        // Boxes sit SIDE BY SIDE inside one interval, so the series cap here is
        // tighter than the line path's: four already divide a day into slivers.
        $bcap = max(1, min(BOX_SERIES, $cap));
        if ($split && empty($picked[$split])) {
            $rank = rows($db, "SELECT `$split` AS k, COUNT(*) AS n FROM `$tbl` $w
                                GROUP BY k HAVING k IS NOT NULL ORDER BY n DESC", $args);
            if (count($rank) > $bcap) {
                $keep = array_map(fn($r) => (string)$r['k'], array_slice($rank, 0, $bcap));
                $where[] = "`$split` IN (" . implode(',', array_fill(0, count($keep), '?')) . ")";
                foreach ($keep as $v) $args[] = $v;
                $w = 'WHERE ' . implode(' AND ', $where);
                $notes[] = "Boxing the $bcap busiest of " . count($rank) . " `$split` values — "
                         . "more than that will not fit side by side inside one interval.";
            }
        }

        // A correction report publishes one row per settlement point, so the
        // same corrected price arrives hundreds of times over: boxing the rows
        // would weight each distinct correction by how much of the market it
        // touched, and the median of NP4-196's event would be the median
        // settlement point rather than the median correction. The values boxed
        // are therefore the DISTINCT (delivery unit, difference) pairs -- 1,115
        // of them inside those 13,344 rows -- which is the same set the
        // frequency measure counts.
        $gs = $split ? "`$split`" : "''";
        $pick = $corr ? "DISTINCT $sel AS gx, $gs AS gk, ($xsql) AS xu, $expr AS v"
                      : "$sel AS gx, $gs AS gk, '' AS xu, $expr AS v";

        // Count before reading. A box plot has to see every value in the
        // window, and a partial read would produce quartiles that look right
        // and are not -- so this refuses rather than samples.
        $cnt = $corr ? "COUNT(DISTINCT ($xsql), $gs, $expr)" : 'COUNT(*)';
        $n_all = (int)(rows($db, "SELECT $cnt AS n FROM `$tbl` $w", $args)[0]['n'] ?? 0);
        if ($n_all > BOX_ROWS) {
            fail('A box plot reads every ' . ($corr ? 'correction' : 'row')
                 . ' in the window, and this one holds '
                 . number_format($n_all) . ' — past the ' . number_format(BOX_ROWS)
                 . '-row limit. Quartiles of a partial read would look right and be '
                 . 'wrong, so narrow the window or pick fewer values.', 409);
        }

        // Stream the values straight into per-box arrays. rows() would
        // materialise 200,000 associative arrays first, which is the one shape
        // of this query that can exhaust PHP's memory limit.
        $st = $db->prepare("SELECT $pick FROM `$tbl` $w");
        if ($args) $st->bind_param(str_repeat('s', count($args)), ...$args);
        $st->execute();
        $res = $st->get_result();
        $acc = [];
        while ($r = $res->fetch_row()) {
            if ($r[0] === null || $r[3] === null) continue;
            $acc[$r[0] . "\x1f" . (string)$r[1]][] = (float)$r[3];
        }
        $st->close();

        $slot_count = count(array_unique(array_map(
            fn($k) => explode("\x1f", $k, 2)[0], array_keys($acc))));
        if ($slot_count > BOX_BUCKETS) {
            fail('This window holds ' . number_format($slot_count) . ' boxes, and a box '
                 . 'plot stays readable up to about ' . BOX_BUCKETS . '. Narrow the '
                 . 'window or choose a coarser granularity.', 409);
        }

        $boxes = [];
        $names = [];
        foreach ($acc as $k => $vals) {
            [$gx, $gk] = explode("\x1f", $k, 2);
            sort($vals);
            $n = count($vals);
            // Linear interpolation between order statistics (the same
            // definition as Excel's PERCENTILE.INC and R's default), so a box
            // over four values is not quantised to those four values.
            $q = function (float $p) use ($vals, $n): float {
                $h = $p * ($n - 1);
                $lo = (int)floor($h);
                $hi = (int)ceil($h);
                return $vals[$lo] + ($h - $lo) * ($vals[$hi] - $vals[$lo]);
            };
            $q1 = $q(0.25); $med = $q(0.5); $q3 = $q(0.75);
            $iqr = $q3 - $q1;
            $f_lo = $q1 - 1.5 * $iqr;
            $f_hi = $q3 + 1.5 * $iqr;
            // Tukey whiskers: out to the furthest REAL value inside the fence,
            // so a whisker never reaches past data that exists.
            $w_lo = $vals[0];
            foreach ($vals as $v) { if ($v >= $f_lo) { $w_lo = $v; break; } }
            $w_hi = $vals[$n - 1];
            for ($i = $n - 1; $i >= 0; $i--) { if ($vals[$i] <= $f_hi) { $w_hi = $vals[$i]; break; } }
            $out = [];
            foreach ($vals as $v) if ($v < $w_lo || $v > $w_hi) $out[] = $v;
            $n_out = count($out);
            if ($n_out > BOX_OUTLIERS) {
                // Even stride over the SORTED outliers, so both tails survive
                // the thinning -- dropping the tail is dropping the finding.
                $thin = [];
                for ($i = 0; $i < BOX_OUTLIERS; $i++) {
                    $thin[] = $out[(int)round($i * ($n_out - 1) / (BOX_OUTLIERS - 1))];
                }
                $out = $thin;
            }
            $box = ['x' => round((float)$gx, 6), 'k' => $gk, 'n' => $n,
                        'min' => round($vals[0], 4), 'max' => round($vals[$n - 1], 4),
                        'q1' => round($q1, 4), 'med' => round($med, 4), 'q3' => round($q3, 4),
                        'lo' => round($w_lo, 4), 'hi' => round($w_hi, 4),
                        'out' => array_map(fn($v) => round($v, 4), $out),
                        'out_total' => $n_out];
            // Weeks and months are not a fixed width, and the first and last of
            // a window are usually cut short by it, so the renderer is told
            // where to centre the glyph instead of inferring it from the step.
            if ($corr) $box['xc'] = round(box_centre($used, $from, (float)$gx, $span), 6);
            $boxes[] = $box;
            if ($gk !== '') $names[$gk] = true;
        }
        usort($boxes, fn($a, $b) => [$a['x'], $a['k']] <=> [$b['x'], $b['k']]);
        $names = array_keys($names);
        sort($names);

        return [
            'topic' => $topic['id'], 'title' => $topic['title'], 'table' => $tbl,
            'form' => 'box', 'measure' => $measure, 'measures' => [$measure],
            'measure_label' => $label_of($measure),
            // No aggregate was taken: a box IS the distribution, so claiming a
            // mean in the card's sub-line would describe a statistic that never
            // entered the chart.
            'agg' => null,
            'split' => $split, 'bucket' => $used, 'step' => round($xstep, 6),
            'y_label' => $axis_of($measure),
            // How the client marks the x axis, and the noun for what is in a
            // box. Only a correction chart sets either; every other chart keeps
            // the day-by-day axis it has always had.
            'xunit' => $corr ? $xunit : null,
            'distinct' => $corr,
            'unit' => $derived[$measure]['unit'] ?? null,
            'window' => ['from' => $from, 'to' => $to, 'days' => $span],
            'days' => $days_list, 'hours' => $span * 24,
            'boxes' => $boxes, 'names' => $names,
            'picked' => $picked,
            'coverage' => ['points' => $n_all, 'series' => count($boxes),
                           'series_total' => count($boxes),
                           'cadence' => $prof['freq']],
            'notes' => $notes,
        ];
    }

    /* ── step lines over the window ── */
    // Choose WHICH series before fetching their points. Splitting NP4-190 by
    // settlement point is 735 series over a week -- 123k rows, far past the row
    // cap -- so a single query would coarsen itself to daily and hand back a
    // blocky chart of the eight series it was always going to draw. Rank first,
    // then fetch only those at full resolution. One extra aggregate pass buys
    // the chart its real cadence.
    // Each measure draws its own line per split value, so the cap is shared:
    // 2 measures over 4 settlement points is 8 lines. Rank by the measures
    // together, so a split value that only matters to the second measure is not
    // dropped on the first one's behalf.
    $per = max(1, intdiv($cap, count($measures)));
    $series_total = null;
    if ($split && empty($picked[$split])) {
        $rankExpr = implode(' + ', array_map($rank_sql, $measures));
        $rank = rows($db, "SELECT `$split` AS k, ($rankExpr) AS m
                             FROM `$tbl` $w GROUP BY k HAVING k IS NOT NULL
                            ORDER BY m DESC", $args);
        $series_total = count($rank);
        if ($series_total > $per) {
            $keep = array_map(fn($r) => (string)$r['k'], array_slice($rank, 0, $per));
            $where[] = "`$split` IN (" . implode(',', array_fill(0, count($keep), '?')) . ")";
            foreach ($keep as $v) $args[] = $v;
            $w = 'WHERE ' . implode(' AND ', $where);
            $notes[] = "Showing the $per largest of $series_total `$split` series by average magnitude"
                     . (count($measures) > 1 ? ', one line per measure.' : '.');
        }
    }
    $bucket = (string)($_GET['bucket'] ?? 'raw');
    if (!in_array($bucket, ['raw', 'hour', 'day'], true)) $bucket = 'raw';
    // A dot is one delivery unit. Bucketing a count of distinct corrections
    // would add together hours that were corrected independently, and the
    // question a frequency chart answers is how many different corrections ONE
    // interval carried -- so the dots sit where the data does.
    if ($form === 'dots') $bucket = 'raw';

    // One auto-coarsen: if a raw request comes back at the row cap, step up
    // rather than hand the browser a chart it cannot draw.
    $order = ['raw', 'hour', 'day'];
    $try = array_slice($order, array_search($bucket, $order, true));
    $rs = []; $used = $bucket; $xstep = $step;
    foreach ($try as $b) {
        [$sel, $xstep] = bucket_sel($prof, $b, $xsql, $from, $step);
        $gs = $split ? "`$split`" : "''";
        // One aggregate per measure in the SAME grouped pass: the row count is
        // set by gx/gk, so overlaying measures costs columns, not rows, and the
        // auto-coarsen threshold below stays meaningful.
        $cols = [];
        foreach ($measures as $i => $m) $cols[] = $agg_sql($m) . " AS gy$i";
        $sql = "SELECT $sel AS gx, $gs AS gk, " . implode(', ', $cols) . "
                  FROM `$tbl` $w GROUP BY gx, gk HAVING gx IS NOT NULL
                 ORDER BY gx LIMIT " . (ROW_CAP + 1);
        $rs = rows($db, $sql, $args);
        $used = $b;
        if (count($rs) <= ROW_CAP) break;
    }
    if ($used !== $bucket) {
        $label = ['raw' => 'the published interval', 'hour' => 'hourly', 'day' => 'daily'];
        $notes[] = "Aggregated to " . $label[$used] . " — at "
                 . $label[$bucket] . " this window held more than " . ROW_CAP . " points.";
    }
    if (count($rs) > ROW_CAP) $rs = array_slice($rs, 0, ROW_CAP);

    // Group into series, then keep the top-N by mean magnitude. Folding the
    // rest into a note is honest; silently dropping them is not.
    $by = [];
    foreach ($rs as $r) {
        $k = (string)$r['gk'];
        foreach ($measures as $i => $m) {
            $key = $k . "\x1f" . $i;          // one series per (split value, measure)
            if (!isset($by[$key])) {
                $by[$key] = ['x' => [], 'y' => [], 'sum' => 0.0, 'n' => 0,
                             'k' => $k, 'm' => $m];
            }
            $by[$key]['x'][] = round((float)$r['gx'], 6);
            $v = $r["gy$i"] === null ? null : round((float)$r["gy$i"], 4);
            $by[$key]['y'][] = $v;
            if ($v !== null) { $by[$key]['sum'] += abs($v); $by[$key]['n']++; }
        }
    }
    uasort($by, fn($a, $b) => ($b['n'] ? $b['sum'] / $b['n'] : 0) <=> ($a['n'] ? $a['sum'] / $a['n'] : 0));
    $total = $series_total !== null ? $series_total * count($measures) : count($by);
    if (count($by) > $cap) {          // fallback: a pre-ranked set cannot exceed it
        $dropped = count($by) - $cap;
        $by = array_slice($by, 0, $cap, true);
        if ($series_total === null) {
            $notes[] = "Showing the $cap largest of " . ($cap + $dropped)
                     . " series by average magnitude.";
        }
    }

    // Overlaid measures share one y axis, so a measure two orders of magnitude
    // smaller becomes a flat line along the bottom. Draw it, but say so -- the
    // alternative (a second axis) invites the reader to compare two unrelated
    // scales as if they were one.
    if (count($measures) > 1) {
        $mag = [];
        foreach ($by as $s) {
            if (!$s['n']) continue;
            $mag[$s['m']] = max($mag[$s['m']] ?? 0, $s['sum'] / $s['n']);
        }
        $mag = array_filter($mag, fn($v) => $v > 0);
        if (count($mag) > 1 && max($mag) / min($mag) > 50) {
            $big = array_search(max($mag), $mag, true);
            $small = array_search(min($mag), $mag, true);
            $notes[] = 'These measures differ in scale by about '
                     . round(max($mag) / min($mag)) . 'x (`' . $big . '` against `'
                     . $small . '`), so the smaller one reads flat on a shared axis.';
        }
    }

    $series = [];
    foreach ($by as $s) {
        $name = $s['k'] === '' ? $axis_of($s['m'])
              : (count($measures) > 1 ? $s['k'] . ' · ' . $axis_of($s['m']) : $s['k']);
        $series[] = ['name' => $name, 'measure' => $s['m'],
                     'x' => $s['x'], 'y' => $s['y'], 'step' => round($xstep, 6)];
    }

    $points = array_sum(array_map(fn($s) => count($s['x']), $series));
    // Expected intervals follow the X STEP actually drawn, not the posting
    // cadence: "Per DAM Run" is one posting a day but 24 hourly values.
    $expect = $xstep > 0 ? (int)round($span * 24 / $xstep) : null;

    return [
        'topic' => $topic['id'], 'title' => $topic['title'], 'table' => $tbl,
        'form' => $form, 'measure' => $measure, 'measures' => $measures,
        'measure_label' => $label_of($measure), 'agg' => $counting ? null : $agg,
        'split' => $split, 'bucket' => $used, 'step' => round($xstep, 6),
        'xunit' => $corr ? $xunit : null,
        'unit' => $derived[$measure]['unit'] ?? null,
        // The axis label is drawn rotated, so its length is bounded by the plot
        // HEIGHT: name the measures while they fit, else let the legend carry it.
        'y_label' => (count($measures) === 1
                      || strlen(implode(' · ', array_map($axis_of, $measures))) > 40)
                     ? (count($measures) === 1 ? $axis_of($measure)
                                               : count($measures) . ' measures')
                     : implode(' · ', array_map($axis_of, $measures)),
        'window' => ['from' => $from, 'to' => $to, 'days' => $span],
        'days' => $days_list, 'hours' => $span * 24,
        'series' => $series,
        'picked' => $picked,
        'coverage' => ['points' => $points, 'series' => count($series),
                       'series_total' => $total,
                       'intervals_expected' => $expect,
                       'cadence' => $prof['freq']],
        'notes' => $notes,
    ];
}

/* ── dispatch ────────────────────────────────────────────────────────────── */

try {
    $op = $_GET['op'] ?? 'options';
    $db = db();
    if ($op === 'data')          $out = op_data($db);
    elseif ($op === 'options')   $out = op_options($db);
    elseif ($op === 'values')    $out = op_values($db);
    else                         fail('Unknown op: ' . $op);
    $out['generated_at'] = date('c');
    echo json_encode($out);
    $db->close();
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
