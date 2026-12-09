@echo off
REM Power.Talks ERCOT board-level webcast grabber - wrapper for Task Scheduler.
REM
REM ERCOT's Board of Directors and its standing committees (F&A, HR&G, T&S)
REM are webcast by Swagit and are never put on Webex: their calendar pages
REM carry no meeting number and no password, so the Webex recorder reaches
REM them, finds nothing to join, and skips. This takes the archived webcast
REM instead, the same way the PUCT task takes the AdminMonitor VOD.
REM
REM Runs at 6:30 AM. Swagit posts a few hours after a meeting ends (the
REM 2026-12-07 Board meeting was up by 23:07 the same evening), so the morning
REM after is the first run that can succeed -- and it lands the MP3 well before
REM "Power.Talks Meeting Reports" (7:30 PM) walks yesterday looking for one.
REM
REM Board meetings are quarterly, so most runs find nothing. That is expected.
REM
REM Exit codes: 0 nothing failed, 1 at least one download failed (it is
REM retried the next day). Log:
REM "Documents Database\ERCOT.STKHDR.MEETS\_webcast_log\daily_check.log"

setlocal
cd /d "E:\wamp64\www\Power.Talks"
py -3 "Database Codes\download_STKHDR_Meets\daily_ercot_board_webcast_check.py" %*
exit /b %ERRORLEVEL%
