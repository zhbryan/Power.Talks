@echo off
REM Power.Talks Meeting Tracks hierarchy - weekly check. Task Scheduler wrapper.
REM
REM The hierarchy on the Meeting Tracks landing page is GENERATED from
REM _committees.json, so a new committee gets a node without anyone editing
REM code. What generation cannot decide is where a new committee hangs: that
REM comes from COMMITTEE_PARENT in html\src\meetingtracks.jsx, by hand. A
REM committee missing from that map still appears, under "Unfiled" - visible,
REM but waiting on a decision. This is what notices it is waiting.
REM
REM The page itself does not need a weekly rebuild: "Power.Talks Daily
REM Refresh" already re-syncs the ledger and rebuilds the standalone bundle
REM every night (steps 7d and 9), so content is at most a day old. The weekly
REM job is the review that nothing has quietly gone unfiled - which is the part
REM that did not exist, and is how the old hand-written tree came to be missing
REM 17 committees without anyone noticing.
REM
REM Exit codes: 0 every committee has a place, 1 something needs filing (read
REM the log and add it to COMMITTEE_PARENT), 2 the ledger or the .jsx could not
REM be read.
REM
REM Log: "Documents Database\ERCOT.STKHDR.MEETS\_hierarchy_log\weekly_check.log"

setlocal
cd /d "E:\wamp64\www\Power.Talks"

set "LOGDIR=Documents Database\ERCOT.STKHDR.MEETS\_hierarchy_log"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
set "LOG=%LOGDIR%\weekly_check.log"

echo.>> "%LOG%"
echo ======================= %DATE% %TIME% =======================>> "%LOG%"

REM Refresh the ledger first so the check reads current counts even if the
REM nightly routine was skipped or failed.
py -3 "Database Codes\download_STKHDR_Meets\committee_registry.py" --create --quiet>> "%LOG%" 2>&1

py -3 "Database Codes\download_STKHDR_Meets\check_meeting_hierarchy.py" --strict>> "%LOG%" 2>&1
set "RC=%ERRORLEVEL%"

REM The space before >> is required: "%RC%>>" would make cmd read the digit as
REM a stream handle (1>>) and swallow the value.
echo exit=%RC% >> "%LOG%"
exit /b %RC%
