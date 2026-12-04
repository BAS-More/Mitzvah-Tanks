# Registers the daily Fieldbook backup for the signed-in Windows user. Run it once, after `backup.py init`, and again after the tool changes.
# The tool is copied out of the checkout first, so switching branches cannot stop it. A second task checks that a recent copy exists.
$ErrorActionPreference = 'Stop'
$pythonw = (Get-Command pythonw.exe).Source
$state = Join-Path $env:LOCALAPPDATA 'MitzvahTankBackup'
if (-not (Test-Path (Join-Path $state 'config.json'))) { throw 'Run backup.py init first.' }
$tool = Join-Path $state 'backup.py'
Copy-Item (Join-Path $PSScriptRoot 'backup.py') $tool
$user = "$env:USERDOMAIN\$env:USERNAME"
# run stops itself after about 100 minutes; Windows stops it at 3 hours, without an alert
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 3)
$run = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$tool`" run --if-due"
$runTimes = @((New-ScheduledTaskTrigger -Daily -At 3am), (New-ScheduledTaskTrigger -Daily -At 1pm), (New-ScheduledTaskTrigger -AtLogOn -User $user))
Register-ScheduledTask -TaskName 'Mitzvah Tank Fieldbook backup' -Action $run -Trigger $runTimes -Settings $settings -Force
$check = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$tool`" check"
Register-ScheduledTask -TaskName 'Mitzvah Tank Fieldbook backup check' -Action $check -Trigger (New-ScheduledTaskTrigger -Daily -At 6pm) -Settings $settings -Force
