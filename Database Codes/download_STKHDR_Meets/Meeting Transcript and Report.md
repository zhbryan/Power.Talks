# Meeting Transcript and Report

How a recorded ERCOT stakeholder meeting becomes a page on the website.

This file is the source of truth for the `ERCOT-Meeting-Transcript-and-Report`
skill. It lives beside the code so the two cannot drift apart.

---

## The pipeline

```
webex_recorder.py          <CMTE>/<DATE>/<date>_<CMTE>_<title>.mp3
        │                   (recorded live, 9:20 AM task per meeting)
        ▼
transcribe_meeting.py      Quick runs/<CMTE>-<DATE> Transcript.txt
        │                  Quick runs/<CMTE>-<DATE> Transcript.json
        ▼
gen_meeting_report.py      Quick runs/<CMTE>-<DATE> Meeting Report.json
        │
        ▼
run_meeting_reports.py     _reports.json          (index for the website)
   (7:30 PM daily)
```

| | |
|---|---|
| Transcriber | `transcribe_meeting.py` |
| Report writer | `gen_meeting_report.py` |
| Nightly driver | `run_meeting_reports.py` |
| Task wrapper | `run_meeting_reports.bat` |
| Scheduling | `register_meeting_report_task.ps1` |
| Task name | `Power.Talks Meeting Reports`, daily 19:30 |
| Logs | `Documents Database/ERCOT.STKHDR.MEETS/_report_log/<date>.log` |
| Index | `Documents Database/ERCOT.STKHDR.MEETS/_reports.json` |
| Front end | `MeetingTracksReportHome` in `html/src/meetingtracks.jsx` |

Every step skips work whose output is already on disk, so the routine is safe
to re-run and a half-finished meeting is picked up the next night without
redoing the transcription that did succeed. `--force` overrides that.

---

## Why everything lands in `Quick runs/`

Transcripts and reports go in the meeting's `Quick runs/` subfolder, never
beside the meeting's documents.

Four scripts build the website's document lists — `gen_stkhdr_manifest.py`,
`gen_stkhdr_timeline.py`, `gen_stkhdr_profiles.py`, `gen_stkhdr_doc_summaries.py`
— and all four list **files** only, so anything in a subfolder is invisible to
them by construction. A `.txt` transcript dropped beside the agenda would have
been counted and shown as a document ERCOT published. That is the same trap
the recording's `.mp3` and `.recording.log` fell into; they are excluded by
`NON_DOC_SUFFIXES` in `gen_stkhdr_profiles.py`, which those four share.

If you add a new artifact to a meeting folder, put it in `Quick runs/` or add
its suffix to `NON_DOC_SUFFIXES`. Do not add a fifth private copy of the list.

---

## Transcription

faster-whisper (CTranslate2), `distil-large-v3` in float16 on the GPU.

**Install.** `pip install faster-whisper "av<16" nvidia-cublas-cu12 "nvidia-cudnn-cu12>=9,<10"`

Three things about this install are load-bearing:

* **`av<16` is required.** PyAV 16 dropped the `metadata_errors` argument that
  faster-whisper 1.2 still passes to `av.open()`. A plain
  `pip install faster-whisper` takes the newest PyAV and fails on the first
  file it opens, with a `TypeError` that says nothing about versions.
* **The CUDA DLLs need `PATH`, not just `add_dll_directory`.** The wheels put
  `cublas64_12.dll` under `site-packages/nvidia/cublas/bin`, which Windows does
  not search. `os.add_dll_directory` only helps loaders that pass
  `LOAD_LIBRARY_SEARCH_*`; CTranslate2 asks by bare name, which reads `PATH`.
  `add_cuda_dlls()` does both.
* **The GPU is tested with a warm-up encode.** CUDA loads lazily, so a missing
  DLL surfaces on the first *encode*, long after `WhisperModel(...)` returned
  happily — i.e. past the fallback, half an hour into a run. The warm-up forces
  that failure to happen while falling back to CPU is still possible.

CPU fallback is `int8` on 16 threads. It works; it is roughly an order of
magnitude slower, and the log says so loudly when it happens.

**Accuracy.** Two settings matter more than the model size:

* `vad_filter=True` — stakeholder calls hold long silences, and Whisper
  hallucinates speech into them ("Thank you." for a minute straight).
* `initial_prompt=VOCAB_PROMPT` — Whisper has never heard "NOGRR" and writes
  "no grr". Seeding the decoder with the real acronyms fixes most of them.

`condition_on_previous_text=False` stops one bad segment from seeding the next.

---

## The report

Two passes, because one call over a three-hour transcript summarises the first
hour and shrugs at the rest.

1. **Map** — the transcript is cut on segment boundaries into ~6,000-word
   chunks (`CHUNK_WORDS`, roughly 45 minutes) and each is read for its own
   topics, speakers, debates, motions and action items.
2. **Reduce** — the chunk notes, the published agenda and the document list go
   back in together and the report comes out as one object.

AI runs through `ai_backend.get_client()` on the **cli** backend — the Claude
subscription, never the metered API. `POWERTALKS_CLI_TIMEOUT` is raised to 900
seconds, because an Opus answer over a long transcript does not come back
inside the 180-second default.

### Speaker attribution has no diarisation behind it

There is no pyannote, no speaker separation. Attribution comes from what the
transcript says: participants introduce themselves ("Bill Barnes, NRG"), the
chair names people before they speak, and the roll call gives the roster. The
prompt (`MAP_RULES`) says so explicitly and tells the model to leave a speaker
`null` rather than infer one from the position taken or a company's known
views.

That rule is the difference between a report and a plausible fiction. Nothing
on the page says so any more: the provenance line under the meta row, which
named the engine and the model and called the report a reading aid rather than
the minutes, was removed at the user's request, as was the "Where the
transcript was unclear" box. The caveat now lives only in `MAP_RULES` and in
the JSON. If diarisation is added later, relax the rule — do not relax it
before.

---

## Report shape

`Quick runs/<CMTE>-<DATE> Meeting Report.json`:

```
committee, committee_full_name, meeting_date, meeting_time, chair,
vice_chair, calendar_url, generated, model
source      { audio_file, audio_duration, audio_duration_seconds,
              word_count, engine, chunks }
transcript  { file, url }
documents   [ { file, title, doc_type, agenda_item, ext, download_url } ]
main_takeaways    [ string ]
agenda            [ { item, title, presenter, summary } ]
debates           [ { topic, summary, positions:[{speaker,affiliation,position}], outcome } ]
voting_outcomes   [ { item, motion, result, tally, notes } ]
action_items      [ { what, who, when } ]
next_meeting      string | null
confidence_notes  [ string ]   # kept in the JSON, not shown on the page
```

`documents` is taken from the committee `_manifest.json`, which is already the
authority on what counts as a document, with titles from the profile's
`document_reports` where the summariser has reached them.

---

## The website

`MeetingTracksReportHome` (`html/src/meetingtracks.jsx`) renders the report.
Two ways in, and the page stands on its own from either:

* **A meeting date on a group homepage.** The whole row is the link, end to
  end — date, badge and document count alike. A `report` badge marks the dates
  that have one.

  The row used to expand a list of that meeting's documents; it no longer
  does, and the chevron went with it. **The documents of a meeting with no
  report are therefore unreachable from the hierarchy** — 2,394 meetings and
  33,458 documents, against the handful that have a report. A meeting *with* a
  report still lists every document, with download links, in the report's own
  Documents section. If that proves too narrow, the fix is to have
  `MeetingTracksReportHome` fall back to the committee `_manifest.json` and
  render the Documents section even when the report JSON is a 404 — the
  section is already written and already reads from the manifest.
* **Any meeting in the right panel's Meeting Timeline.** Entries with a report
  open it in the content window; entries without keep their ercot.com link, so
  no entry becomes a dead end.

The timeline's colour carries one meaning and only one: a meeting already held
is dark grey (`--ink-2`), a meeting still to come is terracotta (`--accent-2`).
The report button is therefore styled in the same rules as the plain link
(`.mtl-name a, .mtl-name .mtl-rep`) and never on its own — give it a colour of
its own and a past meeting lights up merely because it was summarised, which
says nothing a reader wants to know. The small `•` after the name is what marks
a report; the colour stays out of it.

The Meeting Timeline tab now stays up across the whole Meeting Tracks section.
It used to exist only on the tree landing and vanish on the first click — which
threw away the list the reader was working down, exactly when they wanted it.

The panel's tabs in Meeting Tracks are **Meeting Timeline and Artifacts, and
nothing else**: "For the talk" is gone from the section. It used to appear on a
group or a document and carry `MeetingProfileCard` / `MeetingDocProfileCard`;
the document homepage already shows that same `document_reports` entry in the
content window, and a recorded meeting now has a report page. Both components
are still in `rightpanel.jsx` and the branches that render them are still
written, but nothing in Meeting Tracks can reach them — that is the shape to
restore if the tab ever comes back, not a live path. Two effects keep the panel
off an empty tab: entering the section sends `runs` to `timeline`, and leaving
it sends `timeline` to `artifacts`.

After editing any `.jsx`, run `python html/rebuild_standalone.py` or the change
will not reach `Power.Talks home page.html`.

---

## Running it

```
# the nightly job, by hand
python "Database Codes/download_STKHDR_Meets/run_meeting_reports.py"

# one meeting, start to finish
python "Database Codes/download_STKHDR_Meets/transcribe_meeting.py" --committee WMS --date 2026-12-02
python "Database Codes/download_STKHDR_Meets/gen_meeting_report.py"  --committee WMS --date 2026-12-02

# a wider catch-up window
python "Database Codes/download_STKHDR_Meets/run_meeting_reports.py" --days 7

# rebuild only the index the website reads
python "Database Codes/download_STKHDR_Meets/run_meeting_reports.py" --index-only
```

Useful flags: `--force` redoes work already on disk, `--skip-transcribe`
reports on meetings already transcribed, `--ai-model sonnet` trades quality for
quota, `--device cpu` forces the slow path.

---

## Things worth knowing before changing this

* **7:30 PM overlaps "Power.Talks GALLERY Charts" (7 PM).** Deliberate, and so
  far harmless: they spend different resources — this one holds the GPU and
  makes a handful of AI calls per meeting, GALLERY reads PDFs and makes
  hundreds. If the subscription window starts running out in the evening, move
  this one later rather than reaching for a cheaper model.
* **`--days 2` is not padding.** A meeting that runs past 7:30 PM, or a
  recording still converting when the routine walks the list, would otherwise
  never be seen again.
* **Most meetings have no recording, and that is not a failure.** Only meetings
  with a scheduled recording task produce audio; the driver skips the rest
  silently and the exit code stays 0.
* **Reports are never committed.** `Documents Database/` is gitignored in full.
  The code here is in git; the transcripts, the audio and the reports are not.
