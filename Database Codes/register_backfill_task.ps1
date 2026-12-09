<#
  register_backfill_task.ps1 -- the 08:00 "Power.Talks Backfills" task.

  WHY THIS EXISTS

  The archive catch-up passes used to ride along inside the 01:00 nightly
  routine. Measured on 2026-12-08 they were 2.67 h of a 4.89 h night:

      BACKFILL meeting documents, archive (haiku, 2000)   114.4 min
      BACKFILL per-document reports (paced)                39.3 min
      BACKFILL meeting documents, current year (opus)       6.5 min

  The subscription allows a usage window roughly every five hours, and until
  2026-12-09 the project only ever used one of them: a window opened at 01:00
  and closed at 06:00 against a routine that finished at 05:55. Five minutes of
  slack, which is why a late-night interactive session starved the routine on
  2026-11-21, and why neither budget could be raised.

  Nothing else runs AI between 06:00 and 18:30. This task takes that window.
  The nightly routine drops to ~2.2 h (ending ~03:15) and gets its slack back;
  the backfills get five hours to themselves instead of competing for the tail
  of the night.

      01:00  Power.Talks Daily Refresh   --skip-backfill   incremental only
      08:00  Power.Talks Backfills       --only backfill   archive catch-up

  Both call the same run_routine.bat. The two selections partition the step
  list: verified at registration time that no BACKFILL step is left in the
  01:00 run and none is duplicated, the only shared steps being the ~60 s
  study-index and standalone-page rebuilds, which publish what each run wrote.

  BUDGETS ARE IN THE ARGUMENTS BELOW, NOT IN THE CODE

  They are passed explicitly, at the same values the code defaults to, so the
  knob is visible and tunable in Task Scheduler without a commit -- the same
  convention the GALLERY Charts task uses for its nightly 250. A five-hour
  window holds roughly 5,000 Haiku calls at the measured 3.5 s/call, so
  -MeetingDocBudget can go to about 4000. It is deliberately NOT raised here:
  tripling daily AI throughput moves the binding constraint from the five-hour
  window to the weekly cap, which has never been measured on this account.
  Raise it a step at a time and watch /usage.

  USAGE
      .\register_backfill_task.ps1                 # register / re-register
      .\register_backfill_task.ps1 -Time "09:30"
      .\register_backfill_task.ps1 -MeetingDocBudget 4000
      .\register_backfill_task.ps1 -Unregister
#>

param(
  [string] $Time                 = "08:00",
  [int]    $MeetingDocBudget     = 2000,   # Haiku, meetings before this year
  [int]    $MeetingDocLiveBudget = 100,    # Opus, this year's meetings
  [int]    $BackfillBudget       = 250,    # Opus, per-document market reports
  [switch] $Unregister
)

$ErrorActionPreference = "Stop"

$TaskName = "Power.Talks Backfills"
$Bat      = "E:\wamp64\www\Power.Talks\Database Codes\run_routine.bat"
$Refresh  = "Power.Talks Daily Refresh"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  "Unregistered '$TaskName'."
  "NOTE: '$Refresh' still carries --skip-backfill. Clear its Arguments to put"
  "      the backfills back into the 01:00 night."
  exit 0
}

if (-not (Test-Path $Bat)) { throw "Wrapper not found: $Bat" }

# The .bat path contains a space, so it must stay quoted inside /c. An
# unquoted path with a space has already cost this project one task that
# silently never ran.
# The -f must bind to the WHOLE concatenated string, hence the parentheses:
# 'a{0}' + 'b{1}' -f $x,$y formats only the second literal and leaves {0}
# sitting in the command line, which is exactly what happened on the first
# registration -- the task ran cmd /c "{0}" and would have failed at 08:00.
$arguments = ('/c "{0}" --only backfill --meeting-doc-budget {1} ' +
              '--meeting-doc-live-budget {2} --backfill-budget {3}') -f `
             $Bat, $MeetingDocBudget, $MeetingDocLiveBudget, $BackfillBudget

$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $arguments

$trigger = New-ScheduledTaskTrigger -Daily -At $Time

# WakeToRun is mandatory: a machine asleep at the trigger skips the task
# outright rather than running late, which is how the board-meeting recordings
# were lost before. ExecutionTimeLimit is 5 h -- one window's worth; a run that
# overruns that has stopped being a backfill and should be looked at.
$settings = New-ScheduledTaskSettingsSet `
              -StartWhenAvailable `
              -WakeToRun `
              -DontStopOnIdleEnd `
              -MultipleInstances IgnoreNew `
              -ExecutionTimeLimit (New-TimeSpan -Hours 5)

$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME `
               -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal -Force | Out-Null

"Registered '$TaskName' -- daily at $Time, wakes the machine, 5 h limit."
"  budgets: meeting-doc $MeetingDocBudget (haiku) / $MeetingDocLiveBudget (opus) / backfill $BackfillBudget (opus)"

# The split only works if the 01:00 run stops doing this work too. Setting it
# here, rather than leaving it as a manual step, is what keeps the two tasks
# from both spending the same calls.
$r = Get-ScheduledTask -TaskName $Refresh -ErrorAction SilentlyContinue
if ($r) {
  $cur = $r.Actions[0].Arguments
  if ($cur -notmatch '--skip-backfill') {
    $r.Actions[0].Arguments = ($cur + " --skip-backfill").Trim()
    Set-ScheduledTask -TaskName $Refresh -Action $r.Actions | Out-Null
    "Added --skip-backfill to '$Refresh'."
  } else {
    "'$Refresh' already carries --skip-backfill."
  }
} else {
  "WARNING: '$Refresh' not found -- add --skip-backfill to it by hand, or the"
  "         backfills will run twice a day."
}
