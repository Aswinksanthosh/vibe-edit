# vibe-edit installer: Python + ffmpeg through winget, then a private .venv with yt-dlp and faster-whisper.
# Safe to run again: it skips what is already there.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Have($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }
function Python-Works {
  # The Microsoft Store "python" shortcut exists on every Windows but is not a real Python.
  try { return ((& python -c "import sys; print(sys.version_info[0])" 2>$null) -eq '3') } catch { return $false }
}

Write-Host '== vibe-edit setup ==' -ForegroundColor Cyan
if (-not (Have 'winget')) { throw 'winget is missing. Update "App Installer" in the Microsoft Store, then run Install.cmd again.' }

if (-not (Python-Works)) {
  Write-Host 'Installing Python ...'
  winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements
  Refresh-Path
  if (-not (Python-Works)) { throw 'Python was installed but this window cannot see it yet. Close this window and run Install.cmd again.' }
}
if (-not (Have 'ffmpeg')) {
  Write-Host 'Installing ffmpeg ...'
  winget install -e --id Gyan.FFmpeg --silent --accept-package-agreements --accept-source-agreements
  Refresh-Path
}

Write-Host 'Installing yt-dlp and Whisper (the first run downloads a few hundred MB) ...'
if (-not (Test-Path '.venv\Scripts\python.exe')) { & python -m venv .venv }
& .\.venv\Scripts\python.exe -m pip install --upgrade pip
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt

Write-Host ''
Write-Host '== check ==' -ForegroundColor Cyan
& .\.venv\Scripts\python.exe vibe.py doctor
Write-Host ''
Write-Host 'Done. Try:  vibe analyze <video link>' -ForegroundColor Green
