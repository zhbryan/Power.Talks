---
name: ERCOT-Board-Webcast-Downloader
description: Download audio of ERCOT's board-level meetings (Board of Directors, Finance & Audit, HR & Governance, Technology & Security) from the Swagit webcast archive into Documents Database/ERCOT.STKHDR.MEETS/<CMTE>/<DATE>/, where the transcript and meeting-report pipeline picks them up. These meetings are never held on Webex, so the PowerTalks_Rec_* recorder tasks cannot capture them — this is their only route.
trigger: When the user asks why a Board of Directors, F&A, HR&G or T&S meeting has no recording; asks to download, backfill or re-run board meeting audio or webcasts; mentions Swagit or the ERCOT board webcast archive; or wants to schedule, re-time or debug the "Power.Talks Board Webcasts" task. Also when changing which meetings the Webex recorder is allowed to schedule.
---

# ERCOT Board Webcast Downloader

The routine's code and its full documentation live with the rest of its files,
so the two never drift apart:

**Read `Database Codes/download_STKHDR_Meets/Board Webcast Downloader.md` and
follow it.** That file is the source of truth for this skill.

Quick orientation while it loads:

| | |
|---|---|
| Downloader | `Database Codes/download_STKHDR_Meets/download_ercot_board_webcast.py` |
| Daily driver | `Database Codes/download_STKHDR_Meets/daily_ercot_board_webcast_check.py` |
| Scheduling | `Database Codes/download_STKHDR_Meets/register_board_webcast_task.ps1` |
| Task | `Power.Talks Board Webcasts`, daily 06:30, wakes the machine |
| Archive | `https://ercot.new.swagit.com/views/95/` (the iframe on `/committees/board`) |
| Output | `<CMTE>/<YYYY-MM-DD>/<YYYY-MM-DD>_<CMTE>_<slug>.mp3` |
| Log | `Documents Database/ERCOT.STKHDR.MEETS/_webcast_log/daily_check.log` |

Three things to keep in mind before changing anything:

* **ERCOT publishes two kinds of meeting two different ways.** Stakeholder
  meetings go on Webex with a number and password; board-level meetings are
  webcast by Swagit and *never* post Webex details. This task owns the second
  kind, and `schedule_meeting_recordings.py` imports `board_committee()` from
  the downloader so the two can never both chase the same meeting. Keep that
  one list the single source of truth.
* **Output must stay in the recorder's own layout.** `run_meeting_reports.py`
  (7:30 PM) finds recordings by globbing `*.mp3` under `<CMTE>/<DATE>/`, so
  matching the path is what gets board meetings transcripts and reports for
  free. Change it and the report pipeline silently stops seeing them.
* **This routine is separate from `run_routine.py`** (the 1 AM daily refresh)
  on purpose — 1 AM is too early, because a webcast of yesterday afternoon may
  still be transcoding at Swagit. Do not fold it in.
