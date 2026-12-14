<#
  register_hierarchy_task.ps1 -- the weekly "Power.Talks Hierarchy Check" task.

  WHY THIS EXISTS

  The Meeting Tracks hierarchy is generated from _committees.json, so a new
  committee gets a node on its own. Where it hangs still comes from
  COMMITTEE_PARENT in html\src\meetingtracks.jsx, by hand, and a committee
  missing from that map lands under "Unfiled" -- visible, but waiting on a
  decision nobody is prompted to make. Before 2026-12-13 the tree was written
  by hand end to end and had drifted to 17 committees with meetings and no node
  at all, silently, for months. This is the weekly review that catches it.

  WHY WEEKLY AND NOT NIGHTLY

  The page content is already refreshed every night: "Power.Talks Daily
  Refresh" re-syncs the ledger (step 7d) and rebuilds the standalone bundle
  (step 9). So the data behind the hierarchy is never more than a day old and
  needs no weekly job. What was missing is the review -- and ERCOT stands up a
  working group every few months, not every night, so weekly is the cadence
  that matches how fast the answer can change.

  Sunday 07:00 sits in a quiet slot: after "Power.Talks Board Webcasts"
  (06:30) and before "Power.Talks Backfills" (08:00). The check itself takes
  about a second; the hour limit is there only so a wedge cannot sit forever.

  EXIT CODE IS THE SIGNAL

  rc=0 every committee has a place. rc=1 something needs filing -- read the log
  and add it to COMMITTEE_PARENT. rc=2 the ledger or the .jsx could not be
  read. A task sitting at rc=1 week after week means a real decision is still
  outstanding, so do not ignore it the way "Daily Refresh" rc=1 has been
  ignored.

  USAGE
      .\register_hierarchy_task.ps1                  # register / re-register
      .\register_hierarchy_task.ps1 -Day Monday -Time "09:00"
      .\register_hierarchy_task.ps1 -Unregister
#>

param(
  [string] $Day  = "Sunday",
  [string] $Time = "07:00",
  [switch] $Unregister
)

$ErrorActionPreference = "Stop"

$TaskName = "Power.Talks Hierarchy Check"
$Bat      = "E:\wamp64\www\Power.Talks\Database Codes\download_STKHDR_Meets\run_hierarchy_check.bat"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  "Unregistered '$TaskName'."
  exit 0
}

if (-not (Test-Path $Bat)) { throw "Wrapper not found: $Bat" }

# The .bat path contains spaces, so it must stay quoted inside /c. An unquoted
# path with a space has already cost this project one task that silently never
# ran. The -f binds to the whole parenthesised string for the same reason the
# backfill registration does: 'a{0}' + 'b' -f $x formats only the second
# literal and leaves {0} sitting in the command line.
$arguments = ('/c "{0}"' -f $Bat)

$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $arguments

$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $Day -At $Time

# WakeToRun is mandatory: a machine asleep at the trigger skips the task
# outright rather than running late. StartWhenAvailable catches the week the
# machine was off entirely.
$settings = New-ScheduledTaskSettingsSet `
              -StartWhenAvailable `
              -WakeToRun `
              -DontStopOnIdleEnd `
              -MultipleInstances IgnoreNew `
              -ExecutionTimeLimit (New-TimeSpan -Hours 1)

$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME `
               -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
  -Settings $settings -Principal $principal -Force | Out-Null

"Registered '$TaskName' -- $Day at $Time, wakes the machine, 1 h limit."
"  rc=1 means a committee needs a parent in COMMITTEE_PARENT; read"
"  Documents Database\ERCOT.STKHDR.MEETS\_hierarchy_log\weekly_check.log"
