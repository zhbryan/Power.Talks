<?php
/**
 * stats_dashboard.php — live ERCOT market & grid dashboard feed for the
 * Power.Talks "Stats Illustrator" homepage.
 *
 * Reads ALL data on each request straight from the local MySQL `stats_illustrator`
 * schema, through its ERCOT report tables, and returns chart-ready JSON. No
 * snapshot, no generate step — the page always reflects the current tables.
 *
 * Window: a rolling 7 operating days ending on the latest day the day-ahead
 * tables all cover. Every series is returned on one shared x axis measured in
 * HOURS SINCE MIDNIGHT OF THE FIRST DAY (0 .. 24*days), so a 7-day window
 * spans x = 0..168 and day d starts at x = d*24.
 *
 * Series are returned as step intervals, not point samples: each (x, y) is the
 * LEFT edge of a block that holds its value for `step` hours — 1.0 for hourly
 * day-ahead values, 0.25 for 15-minute real-time values. x/y are sparse (only
 * the intervals that exist), so the renderer can break the line across gaps
 * instead of interpolating through missing data.
 *
 * Four chart groups, each split into a day-ahead and a real-time view:
 *   a) settlement-point prices at HB_BUSAVG   — DAM hourly / RTM 15-minute
 *   b) AS MCPCs, one sub-plot per type        — DAM hourly / RT 15-minute
 *   c) system-wide load                      — DAM forecast / RT actual (GEN-55)
 *   d) top-20 congestion rents                — DAM (NP4-191) / SCED (NP6-86)
 *
 * Served at: http://localhost/Power.Talks/html/api/stats_dashboard.php
 *            [?date=YYYY-MM-DD]  end the window on this day instead
 *            [?days=N]           window length, 1..31 (default 7)
 * Credentials reused from Database Codes/ercot_api/db_config.json. Read-only.
 */

header('Content-Type: application/json');
header('Cache-Control: no-store');

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

/** Rows for a query whose placeholders are all bound as strings. */
function rows(mysqli $db, string $sql, ...$params): array {
    $st = $db->prepare($sql);
    if ($params) {
        $st->bind_param(str_repeat('s', count($params)), ...$params);
    }
    $st->execute();
    $res = $st->get_result();
    $out = [];
    while ($r = $res->fetch_assoc()) { $out[] = $r; }
    $st->close();
    return $out;
}

/** Normalize an hour-ending value ('1', '01', '01:00', '24:00') to 1..24. */
function he_index($v): int {
    $h = (int)$v;                 // (int)'01:00' === 1, (int)'24:00' === 24
    if ($h < 1)  $h = 1;
    if ($h > 24) $h = 24;
    return $h;
}

function r2($v) { return $v === null ? null : round((float)$v, 2); }  // prices
function r1($v) { return $v === null ? null : round((float)$v, 1); }  // MW / rents

try {
    $cfgPath = __DIR__ . '/../../Database Codes/ercot_api/db_config.json';
    $cfg = json_decode(file_get_contents($cfgPath), true);
    if (!$cfg) { throw new RuntimeException("could not read db_config.json"); }

    $db = new mysqli($cfg['host'], $cfg['user'], $cfg['password'],
                     $cfg['database'], (int)$cfg['port']);
    $db->set_charset('utf8mb4');

    // ── window: N operating days ending on the latest day-ahead day ──────────
    $span = 7;
    if (isset($_GET['days']) && ctype_digit((string)$_GET['days'])) {
        $span = max(1, min(31, (int)$_GET['days']));
    }

    $end = null;
    if (isset($_GET['date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date'])) {
        $end = $_GET['date'];
    } else {
        // Anchor on the day-ahead tables: they publish a full 24 hours at once,
        // so the newest day they share is the newest day worth charting. The
        // real-time tables often run a day ahead of this; that extra partial
        // day is deliberately left out so both tabs cover the same window.
        $res = $db->query(
            "SELECT LEAST(
                (SELECT MAX(deliverydate) FROM np4_190_cd_dam_settlement_point_prices),
                (SELECT MAX(deliverydate) FROM np4_188_cd_dam_clearing_prices_for_capacity),
                (SELECT MAX(deliverydate) FROM np4_191_cd_dam_shadow_prices),
                (SELECT MAX(deliverydate) FROM gen_55_cd_hourly_real_time_load_vs_actual_report)
             ) AS d"
        );
        $end = $res->fetch_assoc()['d'] ?? null;
    }
    if (!$end) { throw new RuntimeException("no data available to pick a target day"); }

    $start = date('Y-m-d', strtotime($end . ' -' . ($span - 1) . ' day'));
    $days  = [];
    for ($i = 0; $i < $span; $i++) {
        $days[] = date('Y-m-d', strtotime($start . ' +' . $i . ' day'));
    }
    $dayIdx = array_flip($days);          // 'YYYY-MM-DD' => 0..span-1
    $hours  = $span * 24;                 // x axis upper bound

    /** Left edge, in window hours, of a day-ahead hour-ending value. */
    $xHour = function ($date, $he) use ($dayIdx) {
        if (!isset($dayIdx[$date])) return null;
        return $dayIdx[$date] * 24 + (he_index($he) - 1);
    };
    /** Left edge, in window hours, of a real-time (hour, interval) value.
     *  deliveryhour is hour-ENDING 1..24 and deliveryinterval is 1..4, so
     *  interval (1,1) is 00:00–00:15 and its left edge is 0.00. */
    $xIval = function ($date, $dh, $di) use ($dayIdx) {
        if (!isset($dayIdx[$date])) return null;
        $h = (int)$dh; $i = (int)$di;
        if ($h < 1) $h = 1; if ($h > 24) $h = 24;
        if ($i < 1) $i = 1; if ($i > 4)  $i = 4;
        return round($dayIdx[$date] * 24 + ($h - 1) + ($i - 1) / 4, 4);
    };

    $out = [
        'generated_at' => date('c'),
        'date_start'   => $start,
        'date_end'     => $end,
        'days'         => $days,
        'hours'        => $hours,
        'step_dam'     => 1,
        'step_rtm'     => 0.25,
    ];

    // ── (a) settlement-point prices at HB_BUSAVG ──────────────────────────────
    $damX = []; $damY = [];
    foreach (rows($db,
        "SELECT deliverydate AS d, hourending AS he, AVG(settlementpointprice) AS val
           FROM np4_190_cd_dam_settlement_point_prices
          WHERE settlementpoint = 'HB_BUSAVG' AND deliverydate BETWEEN ? AND ?
          GROUP BY deliverydate, hourending
          ORDER BY deliverydate, (hourending + 0)", $start, $end) as $r) {
        $x = $xHour($r['d'], $r['he']);
        if ($x === null) continue;
        $damX[] = $x; $damY[] = r2($r['val']);
    }
    $rtmX = []; $rtmY = [];
    foreach (rows($db,
        "SELECT content_date AS d, deliveryhour AS dh, deliveryinterval AS di,
                AVG(settlementpointprice) AS val
           FROM np6_905_cd_settlement_point_prices_at_resource_node
          WHERE settlementpointname = 'HB_BUSAVG' AND content_date BETWEEN ? AND ?
          GROUP BY content_date, deliveryhour, deliveryinterval
          ORDER BY content_date, (deliveryhour + 0), (deliveryinterval + 0)", $start, $end) as $r) {
        $x = $xIval($r['d'], $r['dh'], $r['di']);
        if ($x === null) continue;
        $rtmX[] = $x; $rtmY[] = r2($r['val']);
    }
    $out['prices_hub'] = [
        'point' => 'HB_BUSAVG',
        'dam'   => ['x' => $damX, 'y' => $damY, 'step' => 1],
        'rtm'   => ['x' => $rtmX, 'y' => $rtmY, 'step' => 0.25],
    ];

    // ── (b) AS MCPCs by type (DAM hourly vs RT 15-minute) ─────────────────────
    $types = ['REGUP', 'REGDN', 'RRS', 'ECRS', 'NSPIN'];
    $series = [];
    foreach ($types as $t) {
        $series[$t] = [
            'dam' => ['x' => [], 'y' => [], 'step' => 1],
            'rtm' => ['x' => [], 'y' => [], 'step' => 0.25],
        ];
    }
    foreach (rows($db,
        "SELECT ancillarytype AS t, deliverydate AS d, hourending AS he, AVG(mcpc) AS val
           FROM np4_188_cd_dam_clearing_prices_for_capacity
          WHERE deliverydate BETWEEN ? AND ?
          GROUP BY ancillarytype, deliverydate, hourending
          ORDER BY ancillarytype, deliverydate, (hourending + 0)", $start, $end) as $r) {
        $k = strtoupper(trim($r['t']));
        if (!isset($series[$k])) continue;
        $x = $xHour($r['d'], $r['he']);
        if ($x === null) continue;
        $series[$k]['dam']['x'][] = $x;
        $series[$k]['dam']['y'][] = r2($r['val']);
    }
    foreach (rows($db,
        "SELECT astype AS t, content_date AS d, deliveryhour AS dh, deliveryinterval AS di,
                AVG(mcpc) AS val
           FROM np6_331_cd_real_time_clearing_prices_for_capacity_b
          WHERE content_date BETWEEN ? AND ?
          GROUP BY astype, content_date, deliveryhour, deliveryinterval
          ORDER BY astype, content_date, (deliveryhour + 0), (deliveryinterval + 0)", $start, $end) as $r) {
        $k = strtoupper(trim($r['t']));
        if (!isset($series[$k])) continue;
        $x = $xIval($r['d'], $r['dh'], $r['di']);
        if ($x === null) continue;
        $series[$k]['rtm']['x'][] = $x;
        $series[$k]['rtm']['y'][] = r2($r['val']);
    }
    $out['as_mcpc'] = ['types' => $types, 'series' => $series];

    // ── (c) system-wide load: day-ahead forecast vs real-time actual ─────────
    // Both come from GEN-55, which carries them side by side for the same hour.
    // That report is posted once a day for the whole previous day, so unlike the
    // sub-hourly feeds it is never partial. Its `actualload` is the system-wide
    // realized load: it reconciles exactly with the sum of the NP6-346 forecast
    // zones on days where both exist, and NP6-346 lags by weeks, so there is no
    // reason to assemble the system total out of zones.
    $forecast = array_fill(0, $hours, null);
    $actual   = array_fill(0, $hours, null);
    foreach (rows($db,
        "SELECT deliverydate AS d, hourending AS he,
                dayaheadforecast AS fcst, actualload AS act
           FROM gen_55_cd_hourly_real_time_load_vs_actual_report
          WHERE deliverydate BETWEEN ? AND ?", $start, $end) as $r) {
        $x = $xHour($r['d'], $r['he']);
        if ($x === null) continue;
        $forecast[(int)$x] = r1($r['fcst']);
        $actual[(int)$x]   = r1($r['act']);
    }
    $out['load'] = [
        'forecast' => $forecast,
        'actual'   => $actual,
    ];

    // ── (d) congestion rents over the window — DAM and SCED, top 20 each ─────
    $topN = function ($rowset) {
        return array_map(function ($r) {
            return ['from' => $r['f'], 'to' => $r['t'], 'rent' => r1($r['rent'])];
        }, $rowset);
    };
    $damC = rows($db,
        "SELECT fromstation AS f, tostation AS t, SUM(shadowprice * constraintvalue) AS rent
           FROM np4_191_cd_dam_shadow_prices
          WHERE deliverydate BETWEEN ? AND ?
            AND fromstation IS NOT NULL AND fromstation <> ''
          GROUP BY fromstation, tostation
          ORDER BY rent DESC LIMIT 20", $start, $end);
    $scedC = rows($db,
        "SELECT fromstation AS f, tostation AS t, SUM(shadowprice * `value`) * (5/60) AS rent
           FROM np6_86_cd_sced_shadow_prices_and_binding_transmiss
          WHERE content_date BETWEEN ? AND ?
            AND fromstation IS NOT NULL AND fromstation <> ''
          GROUP BY fromstation, tostation
          ORDER BY rent DESC LIMIT 20", $start, $end);
    $out['congestion'] = ['dam' => $topN($damC), 'sced' => $topN($scedC)];

    // ── coverage, so the page can say what is thin rather than look broken ───
    $out['coverage'] = [
        'dam_price_hours' => count($damX),
        'rtm_price_ivals' => count($rtmX),
        'rtm_price_max'   => $hours * 4,
        'forecast_hours'  => count(array_filter($forecast, fn($v) => $v !== null)),
        'actual_hours'    => count(array_filter($actual, fn($v) => $v !== null)),
        'load_hours_max'  => $hours,
    ];

    echo json_encode($out);
    $db->close();

} catch (\Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
