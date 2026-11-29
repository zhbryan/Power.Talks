#!/usr/bin/env bash
# Resume the historical repair windows, one at a time, newest gap first.
#
# Replaces the one-off run_phase1.sh. Three things it does differently, after
# the 2026-11-27 night:
#
#  * It stops the whole sequence when a step reports a deadline stop (exit 5).
#    The old script ran each step in turn regardless, so when the September
#    window stopped at 01:03 the August window started one second later -- and
#    parse_deadline("00:30") resolved to the NEXT 00:30, giving it a 23-hour
#    runway straight through the nightly routine.
#  * It reads the python exit code through PIPESTATUS, not the exit code of the
#    `tail` it pipes into.
#  * It waits for any backfill already in flight before starting, because the
#    lock is now honoured: starting on top of one would make every window
#    yield and the script would "finish" having done nothing.
#
# September is resumed first: it stopped 60% through (item 40 of 68), so 28
# reports in that window have never been loaded at all, while August has not
# started in earnest.
set -u
cd "E:/wamp64/www/Power.Talks/Database Codes/ercot_api" || exit 1
BF="backfill_all_reports.py"
D="--deadline 00:30"
LOGDIR="E:/wamp64/www/Power.Talks/Database Codes/logs"
mkdir -p "$LOGDIR"

# --- wait out any backfill already holding the lock -------------------------
for i in $(seq 1 120); do
  if python -c "import sys; import backfill_all_reports as B; sys.exit(1 if B.foreign_lock() else 0)"; then
    break
  fi
  [ "$i" = 1 ] && echo "a backfill holds the lock; waiting for it to finish ..."
  sleep 30
done

step () {                       # step "<label>" <args...>
  local label="$1"; shift
  local rc
  echo ""
  echo "######## $label  ($(date '+%H:%M:%S'))"
  # Full output to a log, not down a pipe into `tail`: a pipeline buffers until
  # the step ends, so a 13-hour window showed nothing at all while it ran.
  local log="$LOGDIR/$(date '+%Y%m%d_%H%M%S')_$(echo "$label" | tr -c 'a-zA-Z0-9' '_').log"
  echo "         log: $log"
  python -u "$BF" "$@" $D >"$log" 2>&1
  rc=$?
  tail -n 60 "$log"
  echo "######## $label done rc=$rc ($(date '+%H:%M:%S'))"
  case "$rc" in
    0) : ;;
    5) echo ""
       echo "!! $label stopped at its deadline with work left."
       echo "!! Stopping the sequence here rather than starting the next window,"
       echo "!! whose own --deadline would resolve to tomorrow. Re-run to resume."
       exit 5 ;;
    *) echo "!! $label exited $rc -- stopping the sequence."
       exit "$rc" ;;
  esac
}

step "september 2026-09-14..10-14 (resume)"  --one-per-day --since 2026-09-14 --until 2026-10-14
step "august 2026-08-01..08-28 (resume)"     --one-per-day --since 2026-08-01 --until 2026-08-28
step "heal pass"                             --auto --max-days 10

echo ""
echo "ALL WINDOWS COMPLETE  ($(date '+%H:%M:%S'))"
