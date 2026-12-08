param(
  [ValidatePattern('^([01]\d|2[0-3]):[0-5]\d$')]
  [string]$DailyTime = '03:00',
  [string]$TaskName = 'Afterlight Anikoto Summary Sync'
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeCommand = Get-Command node.exe -ErrorAction Stop
$node = (Resolve-Path $nodeCommand.Source).Path
$script = Join-Path $project 'scripts\sync-anikoto.mjs'
if (-not (Test-Path -LiteralPath $script -PathType Leaf)) { throw "Sync script not found: $script" }

$arguments = "--env-file-if-exists=.env --env-file-if-exists=.env.local --experimental-strip-types `"$script`""
$existing = Get-ScheduledTask -TaskName $TaskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.Count -ne 1 -or $existing.Actions[0].WorkingDirectory -ne $project -or
    $existing.Actions[0].Argument -ne $arguments)) {
  throw "A different scheduled task is already registered as '$TaskName'. Choose a different task name."
}
$action = New-ScheduledTaskAction -Execute $node -Argument $arguments -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::ParseExact($DailyTime, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture))
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 20)
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Refresh Afterlight Anikoto availability summary daily.' -Force | Out-Null
Write-Output "Registered '$TaskName' for $DailyTime daily under the current Windows account."
