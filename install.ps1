# vibe-edit setup. Asks for administrator rights once (for the firewall rule), then:
# Python + ffmpeg + Node.js (winget, only if missing) -> .venv with yt-dlp and faster-whisper -> firewall rule (Tailscale only)
# -> phone page started hidden at every sign-in -> start -> QR code to pair your phone.
# Safe to run again: it skips what exists, repairs, and restarts. With -Uninstall it removes the start task and the firewall rule.
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
Set-Location $repo
$port = 8802
$task = 'VibeEdit'
$rule = 'VibeEdit'
$dataDir = Join-Path $env:USERPROFILE '.vibeedit'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Uninstall) { $argv += '-Uninstall' }
  Start-Process powershell -Verb RunAs -ArgumentList $argv -Wait
  exit
}

function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Have($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
function Python-Works {
  # The Microsoft Store "python" shortcut exists on every Windows but is not a real Python.
  try { return ((& python -c "import sys; print(sys.version_info[0])" 2>$null) -eq '3') } catch { return $false }
}
function Node-Ok {
  if (-not (Have 'node')) { return $false }
  try { return ([version](& node -p "process.versions.node" 2>$null) -ge [version]'22.19.0') } catch { return $false }
}
function Stop-Edit {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like '*phone\bin\edit.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Winget-Install($id) {
  if (-not (Have 'winget')) { throw 'winget is missing. Update "App Installer" in the Microsoft Store, then run Install.cmd again.' }
  winget install -e --id $id --silent --accept-package-agreements --accept-source-agreements
  Refresh-Path
}

try {
  if ($Uninstall) {
    Write-Host '== vibe-edit: removing the phone page ==' -ForegroundColor Cyan
    Stop-Edit
    Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
    netsh advfirewall firewall delete rule name=$rule | Out-Null
    Write-Host "Removed the start task and the firewall rule. Settings and paired phones stay in $dataDir (delete that folder to forget them). The video tools and reports are untouched."
    return
  }

  Write-Host '== vibe-edit setup ==' -ForegroundColor Cyan
  if (-not (Python-Works)) { Write-Host 'Installing Python ...'; Winget-Install 'Python.Python.3.12'; if (-not (Python-Works)) { throw 'Python was installed but this window cannot see it yet. Close this window and run Install.cmd again.' } }
  if (-not (Have 'ffmpeg')) { Write-Host 'Installing ffmpeg ...'; Winget-Install 'Gyan.FFmpeg' }
  # Node.js 22.19+ (the motion graphics tool, HyperFrames, needs it; the phone page needs 20+).
  if (-not (Node-Ok)) { Write-Host 'Installing Node.js 22 or newer ...'; Winget-Install 'OpenJS.NodeJS.LTS' }
  if (-not (Have 'node')) { throw 'Node.js was installed but this window cannot see it yet. Close this window and run Install.cmd again.' }
  if (-not (Node-Ok)) { Write-Host 'WARNING: Node.js is older than 22.19, so the motion graphics tool will not work yet. Install the newest Node.js LTS from nodejs.org, then run Install.cmd again.' -ForegroundColor Yellow }
  $node = (Get-Command node).Source

  Write-Host 'Installing yt-dlp and Whisper (the first run downloads a few hundred MB) ...'
  if (-not (Test-Path '.venv\Scripts\python.exe')) { & python -m venv .venv }
  & .\.venv\Scripts\python.exe -m pip install --upgrade pip
  & .\.venv\Scripts\python.exe -m pip install -r requirements.txt
  Write-Host ''
  Write-Host '== check ==' -ForegroundColor Cyan
  & .\.venv\Scripts\python.exe vibe.py doctor

  $tailscale = @("$env:ProgramFiles\Tailscale\tailscale.exe", "${env:ProgramFiles(x86)}\Tailscale\tailscale.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $tailscale) { Write-Host 'WARNING: Tailscale was not found. Install it and sign in (same account as your phone), or the phone cannot reach this laptop.' -ForegroundColor Yellow }

  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  Stop-Edit

  # Only Tailscale addresses may reach the port.
  netsh advfirewall firewall delete rule name=$rule | Out-Null
  netsh advfirewall firewall add rule name=$rule dir=in action=allow protocol=TCP localport=$port remoteip=100.64.0.0/10 profile=any | Out-Null

  # The launcher starts edit.mjs again after a crash (exit 0 = stop: another copy already runs).
  $launcher = Join-Path $dataDir 'start.ps1'
  @"
`$ErrorActionPreference = 'SilentlyContinue'
`$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
while (`$true) {
  & '$node' '$repo\phone\bin\edit.mjs'
  if (`$LASTEXITCODE -eq 0) { break }
  Start-Sleep 5
}
"@ | Set-Content -Path $launcher -Encoding UTF8

  $me = "$env:USERDOMAIN\$env:USERNAME"
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launcher`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
  $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName $task

  Write-Host 'Starting ...'
  $up = $false
  for ($i = 0; $i -lt 20 -and -not $up; $i++) {
    Start-Sleep -Milliseconds 750
    try { $up = (Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/health" -TimeoutSec 2).StatusCode -eq 200 } catch { }
  }
  if (-not $up) { throw "The Vibe Edit phone page did not start. Look at $dataDir\edit.log" }
  Write-Host 'The Vibe Edit phone page is running and starts by itself at every sign-in.' -ForegroundColor Green
  Write-Host ''
  & $node (Join-Path $repo 'phone\bin\pair.mjs') 'My phone'
}
catch { Write-Host ''; Write-Host "Problem: $($_.Exception.Message)" -ForegroundColor Red }
finally { Write-Host ''; Read-Host 'Press Enter to close' | Out-Null }
