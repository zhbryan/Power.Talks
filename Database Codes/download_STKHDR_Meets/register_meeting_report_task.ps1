<#
.SYNOPSIS
    Register "Power.Talks Meeting Reports" as its own Windows scheduled task.

.DESCRIPTION
    Creates (or updates) a daily task that runs run_meeting_reports.bat: for
    every stakeholder meeting of today or yesterday that the Webex recorder
    captured, write the transcript, then the summary report, then rebuild the
    index the website reads.

    Kept separate from the other two Power.Talks tasks:

      * "Power.Talks Daily Refresh" (1 AM) downloads documents and summarises
        them. It cannot do this work -- the recordings it would need are made
        later the same day.
      * "Power.Talks GALLERY Charts" (7 PM) reads thousands of PDFs on its own
        AI budget. This task overlaps it in the clock but not in what it uses:
        transcription is GPU work, and the report costs a handful of calls per
        meeting rather than hundreds.

    Every argument is quoted, including the path to the .bat. An unquoted path
    containing spaces is what silently broke an earlier recording task in this
    project.

.PARAMETER Time
    Daily start time, 24h HH:mm. Default 19:30 -- after the day's meetings have
    ended and their recordings have been converted.

.PARAMETER Days
    How many days back to look, counting today. Default 2 (today and
    yesterday), which is what keeps a meeting that ran past 7:30 PM from being
    missed for good.

.PARAMETER AiModel
    haiku | sonnet | opus for the summary. Default opus -- pulling votes and
    attributions out of a three-hour transcript is the whole job.

.PARAMETER Unregister
    Remove the task instead of creating it.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\register_meeting_report_task.ps1

.EXAMPLE
    # a wider catch-up window after a few nights missed
    powershell -ExecutionPolicy Bypass -File .\register_meeting_report_task.ps1 -Days 7

.NOTES
    Run from an elevated PowerShell. Verify afterwards with:
        Get-ScheduledTask -TaskName "Power.Talks Meeting Reports" | Get-ScheduledTaskInfo
    Run it once by hand with:
        Start-ScheduledTask -TaskName "Power.Talks Meeting Reports"
#>
[CmdletBinding()]
param(
    [string] $Time    = "19:30",
    [int]    $Days    = 2,
    [string] $AiModel = "opus",
    [switch] $Unregister
)

$ErrorActionPreference = "Stop"

$TaskName = "Power.Talks Meeting Reports"
$Bat = Join-Path $PSScriptRoot "run_meeting_reports.bat"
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

$argString = "--days $Days --ai-model $AiModel"

# cmd.exe /c "<quoted bat>" <args> -- the quotes around the .bat path are the
# point: this project has already lost a scheduled task to an unquoted path
# with a space in it.
$action = New-ScheduledTaskAction -Execute "cmd.exe" `
    -Argument "/c `"$Bat`" $argString" `
    -WorkingDirectory $WorkDir

$trigger = New-ScheduledTaskTrigger -Daily -At $Time

# WakeToRun is not optional here. On 2026-12-02 a recording task was found to
# have never run at all, because AC standby was 30 minutes and the machine was
# simply asleep when the trigger came due. An evening task is at least as
# exposed as a morning one.
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -WakeToRun `
    -DontStopOnIdleEnd `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Hours 6)

# Interactive logon token: the AI backend bills the logged-in Claude
# subscription, and a task registered to run "whether user is logged on or
# not" has no session to find it in.
$principal = New-ScheduledTaskPrincipal `
    -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive `
    -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal `
    -Description ("Power.Talks: transcribe each day's recorded ERCOT " +
                  "stakeholder meetings and write their summary reports into " +
                  "Documents Database\ERCOT.STKHDR.MEETS\<CMTE>\<DATE>\Quick runs\. " +
                  "Separate from the 1 AM daily refresh.") `
    -Force | Out-Null

Write-Host "Registered '$TaskName'"
Write-Host "  runs daily at $Time (waking the machine if it is asleep)"
Write-Host "  command: cmd.exe /c `"$Bat`" $argString"
Write-Host "  logs:    Documents Database\ERCOT.STKHDR.MEETS\_report_log\"
Write-Host ""
Write-Host "Run it once now with:"
Write-Host "  Start-ScheduledTask -TaskName `"$TaskName`""
