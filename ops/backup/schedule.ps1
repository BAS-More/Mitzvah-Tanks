# Registers the daily Fieldbook backup for the signed-in Windows user. Run it once, after `backup.py init`.
# It checks twice a day and at sign-in; `run --if-due` skips when the newest copy is under 20 hours old.
$ErrorActionPreference = 'Stop'
$python = (Get-Command pythonw.exe).Source
$tool = Join-Path $PSScriptRoot 'backup.py'
$action = New-ScheduledTaskAction -Execute $python -Argument "`"$tool`" run --if-due"
$triggers = @(
  (New-ScheduledTaskTrigger -Daily -At 3am)
  (New-ScheduledTaskTrigger -Daily -At 1pm)
  (New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME")
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15)
Register-ScheduledTask -TaskName 'Mitzvah Tank Fieldbook backup' -Action $action -Trigger $triggers -Settings $settings
