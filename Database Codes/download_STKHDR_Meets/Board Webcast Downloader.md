# ERCOT Board Webcast Downloader

Audio for ERCOT's **board-level** meetings — Board of Directors, Finance &
Audit, HR & Governance, Technology & Security — comes from the Swagit webcast
archive, not from Webex. This is the one family of ERCOT meetings the Webex
recorder can never capture, and it needs its own route.

## Why this exists

ERCOT runs two kinds of meeting and publishes them two different ways.

| | Stakeholder meetings (WMS, ROS, PRS, working groups) | Board-level meetings |
|---|---|---|
| Carried on | Webex, guest join | Swagit webcast |
| Calendar page posts | meeting number + password | neither, ever |
| Captured by | `webex_recorder.py`, per-meeting `PowerTalks_Rec_*` tasks | this, task `Power.Talks Board Webcasts` |

On **2026-12-07** all four of that day's board-level meetings logged

```
Status  : Active   Webex number: not posted   password: not posted
WARNING SKIPPED: no Webex meeting number/password posted
```

while their webcasts sat archived and downloadable the same evening. Nothing
was broken: the recorder fired on time, woke the machine, re-scraped the page
and exited 0. There was simply no meeting to join. The Dec 7 Board page says
so plainly — "The live webcast of the General Session of the meeting may be
viewed on the ERCOT website" — and names Swagit as the webcast provider.

This is the same shape of problem as the PUCT open meetings, and takes the same
answer as `download_puct_openmeeting.py`: **stop trying to attend the meeting,
take the archive.**

## How it works

```
archive index  ->  video id  ->  player page  ->  HLS playlist  ->  ffmpeg  ->  MP3
```

1. `https://ercot.new.swagit.com/views/95/` — the iframe ERCOT embeds on
   `/committees/board`. One table row per archived meeting: title, date,
   duration, numeric video id. 257 meetings back to 2015.
2. The video id is **meeting-specific and not derivable from the date**, so the
   index must be scraped. Same property as AdminMonitor's PUCT stream ids.
3. `/videos/<id>` carries the playlist URL in the player's inline script.
4. ffmpeg transcodes to MP3.

Swagit posts a few hours after a meeting ends — the 2026-12-07 Board meeting
was up by 23:07 the same evening — so the morning after is the first run that
can succeed.

## Files

| | |
|---|---|
| Downloader | `download_ercot_board_webcast.py` |
| Daily driver | `daily_ercot_board_webcast_check.py` |
| Task wrapper | `run_board_webcast.bat` |
| Scheduling | `register_board_webcast_task.ps1` |
| Task | `Power.Talks Board Webcasts`, daily 06:30, wakes the machine, 3h limit |
| Log | `Documents Database/ERCOT.STKHDR.MEETS/_webcast_log/daily_check.log` |
| Output | `<CMTE>/<YYYY-MM-DD>/<YYYY-MM-DD>_<CMTE>_<slug>.mp3` |

## Commands

```bash
py -3 download_ercot_board_webcast.py --list              # what is archived, * = have it
py -3 download_ercot_board_webcast.py 2026-12-07          # every board body that day
py -3 download_ercot_board_webcast.py 2026-12-07 --committee BOARD
py -3 download_ercot_board_webcast.py 2026-12-07 --video   # also the full MP4
py -3 daily_ercot_board_webcast_check.py --dry-run         # what the task would do
py -3 daily_ercot_board_webcast_check.py --backfill        # the whole archive
```

## Five things to keep in mind before changing anything

* **Output goes where the recorder would have put it.** Same folder, same
  filename rule, same `slugify`. That is the whole reason this needs no other
  wiring: `run_meeting_reports.py` (7:30 PM) walks today and yesterday looking
  for `*.mp3` under `<CMTE>/<DATE>/`, so a webcast grabbed at 6:30 AM becomes a
  transcript and a summary report that same evening. Change the path and you
  silently unhook the report pipeline.

* **Bodies are matched on the meeting TITLE, never the calendar's `group`.**
  `BOARD_BODIES` in the downloader is the single source of truth, and
  `schedule_meeting_recordings.py` imports `board_committee()` from it to
  decide what to leave alone. The calendar's `group` field files the *Annual
  Meeting of ERCOT Members* under "Board of Directors", but that one is not
  webcast and is not in this archive — matching the title keeps the claim
  honest. ERCOT's own spelling is inconsistent ("HR & Governance" vs "Human
  Resources and Governance", and "Finance & Audit **Commitee**"), so `&` is
  normalised to `and` and the phrases are prefixes rather than whole titles.

* **ffmpeg must introduce itself as a browser.** `archive-stream.granicus.com`
  answers **403 Forbidden** to ffmpeg's own `Lavf/` user-agent while the very
  same URL is fine in curl. `-user_agent` and a `Referer` header are not
  optional; dropping them fails every pull.

* **Swagit replaces an entry after first posting it, and the video id does not
  change.** The 2026-12-07 Board meeting was published as **58m 36s** and was
  **02h 20m** about two hours later, behind a new stream UUID — the first cut
  was partial. That session recessed and reconvened the next morning, which is
  probably why. A normal run keeps whatever audio is already on disk, because
  the alternative is re-pulling the whole window every morning; so a short cut
  that was grabbed early stays short until somebody notices. `--list` prints
  the archive's duration next to a `*` for what is already downloaded, which
  is where a mismatch shows up, and `--force` re-takes it.

* **Resolve the stream at the moment of use.** Following from the above, the
  playlist URL embeds a UUID that changes when the recording is replaced, and
  the `/videos/<id>/download` fallback is a presigned S3 URL that expires in
  an hour. Never cache either one.

* **The playlist lives in the player's JavaScript**, as
  `var source = {type: "application/x-mpegURL", src: "…m3u8"}` — *not* in an
  HTML `<source>` tag the way AdminMonitor does it for PUCT. Copying the PUCT
  regex verbatim is what broke the first run of this script. An `<source>`
  pattern and a bare-URL pattern are tried after it, and `rtmp://` appears on
  the same page and must never be picked, which is why every pattern insists
  on `http(s)`.

## What this does not cover

* **The Annual Meeting of ERCOT Members.** Not on Webex, not webcast, not in
  the archive. It is still scheduled on the Webex path, where it skips
  cleanly — which is accurate, because no recording of it exists anywhere.
* **TAC and ERCOT workshops.** These *are* in the Swagit archive and the
  downloader can take them with `--all-bodies`, but they are left on the Webex
  path because they do post Webex details. If the Webex path keeps failing on
  them, adding `"TAC"` to `BOARD_BODIES` and letting this task have them is a
  two-line change — but then remove them from the Webex scheduler in the same
  commit, or both tasks will chase the same meeting.
* **Board-level meetings before the archive's reach.** The index starts in
  2015.
