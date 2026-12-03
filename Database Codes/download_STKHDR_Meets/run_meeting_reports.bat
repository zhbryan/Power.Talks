@echo off
REM Power.Talks meeting-report routine - wrapper for Windows Task Scheduler.
REM
REM Runs at 7:30 PM, after the day's stakeholder meetings have finished and
REM been recorded. Walks today's and yesterday's recordings and takes each one
REM as far as it still needs to go: transcript, then summary report, then the
REM index the website reads.
REM
REM Separate from "Power.Talks Daily Refresh" (1 AM) because it depends on
REM recordings that do not exist until the evening, and from "Power.Talks
REM GALLERY Charts" (7 PM) because the two spend different resources -- this
REM one holds the GPU for transcription and makes only a handful of AI calls.
REM
REM Exit codes: 0 everything that could be done was, 1 at least one meeting
REM failed (see the per-day log under
REM "Documents Database\ERCOT.STKHDR.MEETS\_report_log\").

setlocal
cd /d "E:\wamp64\www\Power.Talks"
py -3 "Database Codes\download_STKHDR_Meets\run_meeting_reports.py" %*
exit /b %ERRORLEVEL%
