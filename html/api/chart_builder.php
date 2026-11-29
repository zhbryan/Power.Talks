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
 * Profile one table: which column is the clock, which are classes, which are
 * measures. Cached for a day because SELECT DISTINCT over a nodal table is the
 * expensive part of this endpoint; chart data itself is always live.
 */
function profile(mysqli $db, array $src, bool $use_cache = true): array {
    $tbl = $src['table'];
    $key = CACHE_DIR . '/chart_options_' . preg_replace('/[^a-z0-9_]/i', '', $tbl) . '.json';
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
        // A table with a time axis gets the two time-based forms. Ranked bars
        // stay for the handful of tables with no date column at all, where
        // there is nothing to plot a time axis against.
        'forms'      => $date_col ? ['lines', 'stack'] : ['bars'],
        'profiled_at'=> date('c'),
        'cached'     => false,
    ];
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

/* ── op=options ──────────────────────────────────────────────────────────── */

function op_options(mysqli $db): array {
    $id = $_GET['topic'] ?? '';
    $topic = find_topic($id);
    $srcs = array_values(array_filter($topic['sources'] ?? [], fn($s) => !empty($s['table'])));
    $fresh = isset($_GET['fresh']);
    $out = [];
    foreach ($srcs as $s) $out[] = profile($db, $s, !$fresh);
    return [
        'topic' => [
            'id' => $topic['id'], 'title' => $topic['title'],
            'category' => $topic['category'], 'status' => $topic['status'],
            'fill' => $topic['fill'], 'note' => $topic['note'],
            'last' => $topic['last'],
        ],
        'tables' => $out,
        'defaults' => ['days' => 7, 'bucket' => 'raw', 'agg' => 'avg', 'form' => 'lines',
                       'measure' => $out ? pick_measure($out[0], (string)$topic['title']) : null],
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

    // A chart may overlay SEVERAL measures. `measure` arrives either as a scalar
    // (the old single-measure form, still accepted) or as measure[]=a&measure[]=b.
    // Every one is resolved against this table's own numeric columns before it
    // can reach SQL -- the array form must not become a hole in that check.
    $notes = [];
    $want = $_GET['measure'] ?? null;
    $measures = [];
    foreach ((is_array($want) ? $want : [$want]) as $m) {
        if (!is_scalar($m)) continue;
        $r = $resolve((string)$m, $meas_cols, 'measure');
        if ($r !== null && !in_array($r, $measures, true)) $measures[] = $r;
    }
    if (!$measures) {
        $d = pick_measure($prof, (string)$topic['title']);
        if ($d !== null) $measures[] = $d;
    }
    if (!$measures) fail('This table has no numeric column to chart', 409);
    if (count($measures) > MEASURE_CAP) {
        $notes[] = 'Charting the first ' . MEASURE_CAP . ' of ' . count($measures)
                 . ' measures — more than that is unreadable on one pair of axes.';
        $measures = array_slice($measures, 0, MEASURE_CAP);
    }
    $measure = $measures[0];          // the response keeps a primary, for compatibility
    $split = $resolve($_GET['split'] ?? null, $class_cols, 'split column');

    $agg = strtolower($_GET['agg'] ?? 'avg');
    if (!in_array($agg, ['avg', 'sum', 'max', 'min'], true)) fail('Unknown agg: ' . $agg);
    $form = (string)($_GET['form'] ?? 'lines');
    if (!in_array($form, ['lines', 'stack', 'bars'], true)) $form = 'lines';
    // `stack` is the same query as `lines` -- stacking is a drawing decision,
    // not a different question -- so only the label travels. Without a date
    // column neither time form has an axis to sit on.
    if (!$prof['date_col']) $form = 'bars';

    /* window — clamped to the table's own range, and to something a browser can
       actually draw. A 90-day nodal request would hang Apache, not fail. */
    $max = $prof['range']['max'] ?: date('Y-m-d');
    $to   = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['to'] ?? '') ? $_GET['to'] : $max;
    $days = (int)($_GET['days'] ?? 7);
    $from = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['from'] ?? '')
        ? $_GET['from'] : date('Y-m-d', strtotime("$to -" . max(1, $days - 1) . " day"));
    if ($from > $to) [$from, $to] = [$to, $from];
    $span = (int)floor((strtotime($to) - strtotime($from)) / 86400) + 1;
    $ceiling = $prof['step'] < 1 ? 31 : 92;
    if ($span > $ceiling) {
        $from = date('Y-m-d', strtotime("$to -" . ($ceiling - 1) . " day"));
        $span = $ceiling;
        $notes[] = "Window clamped to $ceiling days — this report publishes "
                 . ($prof['step'] < 1 ? "sub-hourly" : "daily") . " and a longer "
                 . "span would return more rows than a chart can show.";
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
        $rs = rows($db, "SELECT `$label` AS k, " . strtoupper($agg) . "(`$measure`) AS v
                           FROM `$tbl` $w GROUP BY k ORDER BY v DESC LIMIT " . BAR_ROWS, $args);
        return [
            'topic' => $topic['id'], 'title' => $topic['title'], 'table' => $tbl,
            'form' => 'bars', 'measure' => $measure, 'measures' => [$measure], 'agg' => $agg,
            'split' => $label, 'y_label' => $measure,
            'window' => ['from' => $from, 'to' => $to, 'days' => $span],
            'bars' => array_map(fn($r) => ['label' => (string)$r['k'],
                                           'value' => $r['v'] === null ? null : (float)$r['v']], $rs),
            'picked' => $picked, 'notes' => $notes,
        ];
    }

    /* ── step lines over the window ── */
    [$xsql, $step] = x_expr($prof, $from, $colmap);
    $cap = max(1, min(16, (int)($_GET['max_series'] ?? SERIES_CAP)));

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
        $rankExpr = implode(' + ', array_map(fn($m) => "AVG(ABS(`$m`))", $measures));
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

    // One auto-coarsen: if a raw request comes back at the row cap, step up
    // rather than hand the browser a chart it cannot draw.
    $order = ['raw', 'hour', 'day'];
    $try = array_slice($order, array_search($bucket, $order, true));
    $rs = []; $used = $bucket; $xstep = $step;
    foreach ($try as $b) {
        if ($b === 'hour')      { $sel = "FLOOR($xsql)";        $xstep = 1.0; }
        elseif ($b === 'day')   {
            // Never parse a varchar timestamp just to throw the time away: a
            // daily bucket is DATEDIFF on the indexed date column, which turns
            // a 17-second nodal query into about one second.
            $sel = $prof['date_col']
                 ? "DATEDIFF(`{$prof['date_col']}`, '$from') * 24"
                 : "FLOOR(($xsql)/24)*24";
            $xstep = 24.0;
        }
        else                    { $sel = "($xsql)";              $xstep = $step; }
        $gs = $split ? "`$split`" : "''";
        // One aggregate per measure in the SAME grouped pass: the row count is
        // set by gx/gk, so overlaying measures costs columns, not rows, and the
        // auto-coarsen threshold below stays meaningful.
        $cols = [];
        foreach ($measures as $i => $m) $cols[] = strtoupper($agg) . "(`$m`) AS gy$i";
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
        $name = $s['k'] === '' ? $s['m']
              : (count($measures) > 1 ? $s['k'] . ' · ' . $s['m'] : $s['k']);
        $series[] = ['name' => $name, 'measure' => $s['m'],
                     'x' => $s['x'], 'y' => $s['y'], 'step' => round($xstep, 6)];
    }

    $days_list = [];
    for ($i = 0; $i < $span; $i++) $days_list[] = date('Y-m-d', strtotime("$from +$i day"));
    $points = array_sum(array_map(fn($s) => count($s['x']), $series));
    // Expected intervals follow the X STEP actually drawn, not the posting
    // cadence: "Per DAM Run" is one posting a day but 24 hourly values.
    $expect = $xstep > 0 ? (int)round($span * 24 / $xstep) : null;

    return [
        'topic' => $topic['id'], 'title' => $topic['title'], 'table' => $tbl,
        'form' => $form, 'measure' => $measure, 'measures' => $measures, 'agg' => $agg,
        'split' => $split, 'bucket' => $used, 'step' => round($xstep, 6),
        // The axis label is drawn rotated, so its length is bounded by the plot
        // HEIGHT: name the measures while they fit, else let the legend carry it.
        'y_label' => (count($measures) === 1 || strlen(implode(' · ', $measures)) > 40)
                     ? (count($measures) === 1 ? $measure : count($measures) . ' measures')
                     : implode(' · ', $measures),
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
