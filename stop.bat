@echo off
setlocal enableextensions
title Stop TraveX
set "TRAVEX_BAT=%~f0"
set "TRAVEX_ROOT=%~dp0"
if "%TRAVEX_ROOT:~-1%"=="\" set "TRAVEX_ROOT=%TRAVEX_ROOT:~0,-1%"
cd /d "%TRAVEX_ROOT%"
where powershell.exe >nul 2>&1
if errorlevel 1 (
  echo TraveX could not be stopped. Windows PowerShell is required.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$code = [System.IO.File]::ReadAllText($env:TRAVEX_BAT); $marker = '<#TRAVEX' + '_STOP_PS#>'; $idx = $code.IndexOf($marker); if ($idx -lt 0) { exit 1 }; & ([ScriptBlock]::Create($code.Substring($idx)))"
exit /b %ERRORLEVEL%
<#TRAVEX_STOP_PS#>
$ErrorActionPreference = "Stop"

$RootDir = $env:TRAVEX_ROOT
if ([string]::IsNullOrWhiteSpace($RootDir)) {
  $RootDir = (Get-Location).Path
}
$LogsDir = Join-Path $RootDir "logs"
$StartupLog = Join-Path $LogsDir "travex-startup.log"
$PidsFile = Join-Path $LogsDir "travex-pids.json"

function Write-StopLog {
  param([string]$Message)
  if (Test-Path -LiteralPath $LogsDir) {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Add-Content -LiteralPath $StartupLog -Value "[$ts] $Message" -Encoding UTF8
  }
}

function Test-TrackedTraveXProcess {
  param(
    [int]$ProcessId,
    [string]$ExpectedStartTimeUtc,
    [string]$RoleKeyword
  )
  if ($ProcessId -le 0) { return $false }
  $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $proc) { return $false }
  if ($proc.ProcessName -ne "node") { return $false }

  if (-not [string]::IsNullOrWhiteSpace($ExpectedStartTimeUtc)) {
    try {
      $expected = [DateTime]::Parse($ExpectedStartTimeUtc).ToUniversalTime()
      $actual = $proc.StartTime.ToUniversalTime()
      $diffSeconds = [Math]::Abs(($actual - $expected).TotalSeconds)
      if ($diffSeconds -gt 5) {
        return $false
      }
    } catch {
      # Fallback to command line verification below
    }
  }

  try {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    if ($cim -and $cim.CommandLine) {
      if ($cim.CommandLine -match [Regex]::Escape($RoleKeyword)) {
        return $true
      }
      return $false
    }
  } catch {
    # If CIM is unavailable, start time matched above
  }
  return $true
}

function Stop-ProcessTreeVerified {
  param([int]$ProcessId)
  if ($ProcessId -le 0) { return }
  try {
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue
    foreach ($child in $children) {
      Stop-ProcessTreeVerified -ProcessId ([int]$child.ProcessId)
    }
  } catch {
    # Ignore
  }
  try {
    Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
  } catch {
    # Ignore
  }
}

if (-not (Test-Path -LiteralPath $PidsFile)) {
  Write-Host "TraveX is not currently running."
  exit 0
}

$tracking = $null
try {
  $tracking = Get-Content -LiteralPath $PidsFile -Raw -Encoding UTF8 | ConvertFrom-Json
} catch {
  Remove-Item -LiteralPath $PidsFile -Force -ErrorAction SilentlyContinue
  Write-Host "TraveX stopped successfully."
  exit 0
}

$stoppedAny = $false

if ($tracking.frontendPid) {
  $fePid = [int]$tracking.frontendPid
  $feStart = [string]$tracking.frontendStartTimeUtc
  if (Test-TrackedTraveXProcess -ProcessId $fePid -ExpectedStartTimeUtc $feStart -RoleKeyword "vite.js") {
    Write-StopLog "Stopping TraveX frontend process tree (PID: $fePid)"
    Stop-ProcessTreeVerified -ProcessId $fePid
    $stoppedAny = $true
  }
}

if ($tracking.backendPid) {
  $bePid = [int]$tracking.backendPid
  $beStart = [string]$tracking.backendStartTimeUtc
  if (Test-TrackedTraveXProcess -ProcessId $bePid -ExpectedStartTimeUtc $beStart -RoleKeyword "server.js") {
    Write-StopLog "Stopping TraveX backend process tree (PID: $bePid)"
    Stop-ProcessTreeVerified -ProcessId $bePid
    $stoppedAny = $true
  }
}

Remove-Item -LiteralPath $PidsFile -Force -ErrorAction SilentlyContinue

if ($stoppedAny) {
  Write-StopLog "TraveX stopped successfully."
  Write-Host "TraveX stopped successfully."
} else {
  Write-StopLog "No active TraveX launcher processes found; cleaned tracking file."
  Write-Host "TraveX is not currently running."
}

Start-Sleep -Milliseconds 600
exit 0
