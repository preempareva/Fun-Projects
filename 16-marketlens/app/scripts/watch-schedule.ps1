# Schedules the market watcher on this computer: weekdays at 23:00 (11 PM) India time, and as soon as the
# computer is next on if it was off or asleep then. It runs only while you are signed in.
# Remove it with: powershell -File scripts\watch-schedule.ps1 -Remove
param([switch]$Remove)
$name = "MarketLens market watch"
if ($Remove) { Unregister-ScheduledTask -TaskName $name -Confirm:$false; "Removed '$name'."; return }
$cmd = Join-Path $PSScriptRoot "watch-daily.cmd"
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$cmd`""
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At "23:00"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Description "MarketLens: watch the Nifty 200 after the close and grade the model's calls. Never trades." -Force | Out-Null
"Scheduled '$name': weekdays 11 PM, or when the computer is next on."
