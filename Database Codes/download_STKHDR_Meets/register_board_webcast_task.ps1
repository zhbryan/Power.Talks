<#
.SYNOPSIS
    Register "Power.Talks Board Webcasts" as its own Windows scheduled task.

.DESCRIPTION
    Creates (or updates) a daily task that runs run_board_webcast.bat: read
    ERCOT's Swagit webcast archive and download the audio of any board-level
    meeting in the recent window whose MP3 is not already on disk.

    This exists because ERCOT's Board and its standing committees are the one
    family of meetings the Webex recorder can never capture. They are webcast
    by Swagit, and their calendar pages carry no Webex meeting number and no
    password -- so on 2026-12-07 all four of that day's board-level meetings
    logged "SKIPPED: no Webex meeting number/password posted" while their
    webcasts were archived and downloadable the same night.

    It is modelled on PUCT_OpenMeeting_Daily_Download, which solved the same
    problem the same way: stop trying to attend the meeting, take the archive.

    Deliberately NOT folded into an existing task:

      * "Power.Talks Daily Refresh" (1 AM) is too early -- a webcast of
        yesterday afternoon may still be transcoding at Swagit.
      * The per-meeting PowerTalks_Rec_* tasks are the Webex path, which has
        nothing to join here. schedule_meeting_recordings.py now skips these
        meetings outright and names this task as the reason.

    The audio lands in the recorder's own layout, so "Power.Talks Meeting
    Reports" (7:30 PM, today and yesterday) turns it into a transcript and a
    summary report the same evening with no further wiring.

.PARAMETER Time
    Daily start time, 24h HH:mm. Default 06:30 -- after the overnight
    transcode, and a full day ahead of the 7:30 PM report run.

.PARAMETER Days
    Look-back window in days. Default 21, which covers a VOD that posts late
    and a few missed nights.

.PARAMETER Unregister
    Remove the task instead of creating it.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\register_board_webcast_task.ps1

.EXAMPLE
    # check what it would do, without registering anything
    py -3 .\daily_ercot_board_webcast_check.py --dry-run

.NOTES
    Run from an elevated PowerShell. Verify afterwards with:
        Get-ScheduledTask -TaskName "Power.Talks Board Webcasts" | Get-ScheduledTaskInfo
    Run it once by hand with:
        Start-ScheduledTask -TaskName "Power.Talks Board Webcasts"
#>
[CmdletBinding()]
param(
    [string] $Time = "06:30",
    [int]    $Days = 21,
    [switch] $Unregister
)

$ErrorActionPreference = "Stop"

$TaskName = "Power.Talks Board Webcasts"
$Bat = Join-Path $PSScriptRoot "run_board_webcast.bat"
$WorkDir = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # project root

if ($Unregister) {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "Removed scheduled task '$TaskName'."
    } else {
        Write-Host "No scheduled task named '$TaskName'."
    }
    return
}

if (-not (Test-Path $Bat)) { throw "Not found: $Bat" }

# cmd.exe /c "<quoted bat>" <args> -- the quotes around the .bat path are the
# point: this project has already lost a scheduled task to an unquoted path
# with a space in it.
$action = New-ScheduledTaskAction -Execute "cmd.exe" `
    -Argument "/c `"$Bat`" --days $Days" `
    -WorkingDirectory $WorkDir

$trigger = New-ScheduledTaskTrigger -Daily -At $Time

# WakeToRun is not optional here. On 2026-12-02 a recording task was found to
# have never run at all, because AC standby was 30 minutes and the machine was
# simply asleep when the trigger came due. A 6:30 AM task is the most exposed
# of all to that.
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -WakeToRun `
    -DontStopOnIdleEnd `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Hours 3)

$principal = New-ScheduledTaskPrincipal `
    -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive `
    -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal `
    -Description ("Power.Talks: download the archived Swagit webcast audio of " +
                  "ERCOT's board-level meetings (Board of Directors, F&A, " +
                  "HR&G, T&S) into Documents Database\ERCOT.STKHDR.MEETS\" +
                  "<CMTE>\<DATE>\. These meetings are never on Webex, so the " +
                  "PowerTalks_Rec_* tasks cannot capture them.") `
    -Force | Out-Null

Write-Host "Registered '$TaskName'"
Write-Host "  runs daily at $Time (waking the machine if it is asleep)"
Write-Host "  command: cmd.exe /c `"$Bat`" --days $Days"
Write-Host "  logs:    Documents Database\ERCOT.STKHDR.MEETS\_webcast_log\daily_check.log"
Write-Host ""
Write-Host "Run it once now with:"
Write-Host "  Start-ScheduledTask -TaskName `"$TaskName`""
