---
name: ERCOT-Meeting-Transcript-and-Report
description: Turn a recorded ERCOT stakeholder meeting into a transcript and a summary report, and show it on the website — faster-whisper on the GPU writes the transcript, Claude writes a report with main takeaways, agenda, debates and who said what, voting outcomes, document download links and a transcript link, and the nightly 7:30 PM task does it for every meeting recorded today or yesterday.
trigger: When the user asks to transcribe a meeting recording, generate or regenerate a meeting summary report, debug why a meeting has no report or an empty section, change what the report page shows, re-schedule or re-run the 7:30 PM meeting-report routine, or work on the Meeting Timeline links and the report page in the Meeting Tracks section.
---

# ERCOT Meeting Transcript and Report

The routine's code and its full documentation live with the rest of its files,
so the two never drift apart:

**Read `Database Codes/download_STKHDR_Meets/Meeting Transcript and Report.md`
and follow it.** That file is the source of truth for this skill.

Quick orientation while it loads:

| | |
|---|---|
| Transcriber | `Database Codes/download_STKHDR_Meets/transcribe_meeting.py` |
| Report writer | `Database Codes/download_STKHDR_Meets/gen_meeting_report.py` |
| Nightly driver | `Database Codes/download_STKHDR_Meets/run_meeting_reports.py` |
| Scheduling | `Database Codes/download_STKHDR_Meets/register_meeting_report_task.ps1` |
| Task | `Power.Talks Meeting Reports`, daily 19:30, wakes the machine |
| Output | `<CMTE>/<DATE>/Quick runs/<CMTE>-<DATE> Transcript.txt` and `… Meeting Report.json` |
| Index | `Documents Database/ERCOT.STKHDR.MEETS/_reports.json` |
| Page | `MeetingTracksReportHome` in `html/src/meetingtracks.jsx` |

Four things to keep in mind before changing anything:

* **Transcripts and reports belong in `Quick runs/`, not beside the meeting's
  documents.** The four scripts that build the website's document lists take
  files only, so a subfolder is invisible to them by construction. A `.txt`
  beside the agenda would be listed as a document ERCOT published.
* **There is no diarisation.** Speakers are attributed only where the
  transcript names them, and the prompt says to leave a speaker `null` rather
  than infer one from the position taken. Do not loosen that without adding
  real speaker separation first.
* **Pin `av<16`.** PyAV 16 dropped an argument faster-whisper still passes, and
  a fresh install fails on the first file it opens with an error that says
  nothing about versions.
* **AI runs on the subscription (`ai_backend` cli backend), never the metered
  API**, and this routine shares the evening with "Power.Talks GALLERY Charts".

After editing any `.jsx`, run `python html/rebuild_standalone.py` — otherwise
the change never reaches `Power.Talks home page.html`.
