@echo off
setlocal enableextensions
title TraveX
set "TRAVEX_BAT=%~f0"
set "TRAVEX_ROOT=%~dp0"
if "%TRAVEX_ROOT:~-1%"=="\" set "TRAVEX_ROOT=%TRAVEX_ROOT:~0,-1%"
cd /d "%TRAVEX_ROOT%"
where powershell.exe >nul 2>&1
if errorlevel 1 (
  echo TRAVEX
  echo.
  echo TraveX could not start. Windows PowerShell is required.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$code = [System.IO.File]::ReadAllText($env:TRAVEX_BAT); $marker = '<#TRAVEX' + '_PS#>'; $idx = $code.IndexOf($marker); if ($idx -lt 0) { exit 1 }; & ([ScriptBlock]::Create($code.Substring($idx)))"
exit /b %ERRORLEVEL%
<#TRAVEX_PS#>
$ErrorActionPreference = "Stop"

$RootDir = $env:TRAVEX_ROOT
if ([string]::IsNullOrWhiteSpace($RootDir)) {
  $RootDir = (Get-Location).Path
}
$ServerDir = Join-Path $RootDir "backend"
$ClientDir = Join-Path $RootDir "frontend"
$LogsDir = Join-Path $RootDir "logs"
$StartupLog = Join-Path $LogsDir "travex-startup.log"
$BackendOutLog = Join-Path $LogsDir "backend-stdout.log"
$BackendErrLog = Join-Path $LogsDir "backend-stderr.log"
$FrontendOutLog = Join-Path $LogsDir "frontend-stdout.log"
$FrontendErrLog = Join-Path $LogsDir "frontend-stderr.log"
$PidsFile = Join-Path $LogsDir "travex-pids.json"

if (-not (Test-Path -LiteralPath $LogsDir)) {
  New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

function Write-Log {
  param([string]$Message)
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  Add-Content -LiteralPath $StartupLog -Value "[$ts] $Message" -Encoding UTF8
}

function Reset-StartupLog {
  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  Set-Content -LiteralPath $StartupLog -Value "[$ts] === TraveX Startup Session ===" -Encoding UTF8
  Write-Log "Project root: $RootDir"
}

function Pause-IfInteractive {
  try {
    if (-not [Console]::IsInputRedirected) {
      Write-Host ""
      [void](Read-Host "Press Enter to close")
    }
  } catch {
    # Ignore in non-interactive hosts
  }
}

$script:StartupMutex = $null
$script:HasStartupMutex = $false

function Release-StartupMutex {
  if ($script:HasStartupMutex -and $null -ne $script:StartupMutex) {
    try { $script:StartupMutex.ReleaseMutex() } catch { }
    $script:HasStartupMutex = $false
  }
  if ($null -ne $script:StartupMutex) {
    try { $script:StartupMutex.Dispose() } catch { }
    $script:StartupMutex = $null
  }
}

function Fail-Startup {
  param(
    [string]$Headline,
    [string]$Detail = "",
    [bool]$ShowLogPath = $true,
    [object[]]$CleanupProcs = @()
  )
  foreach ($p in $CleanupProcs) {
    if ($null -ne $p) {
      Stop-ProcessTreeSafe -ProcessId $p.Id
    }
  }
  if ($CleanupProcs.Count -gt 0 -and (Test-Path -LiteralPath $PidsFile)) {
    Remove-Item -LiteralPath $PidsFile -Force -ErrorAction SilentlyContinue
  }

  Write-Log "FAILED: $Headline $(if ($Detail) { "| $Detail" })"
  Write-Host ""
  Write-Host $Headline
  if ($Detail) {
    Write-Host $Detail
  }
  if ($ShowLogPath) {
    Write-Host "Startup log: logs\travex-startup.log"
  }
  Release-StartupMutex
  Pause-IfInteractive
  exit 1
}

function Stop-ProcessTreeSafe {
  param([int]$ProcessId)
  if ($ProcessId -le 0) { return }
  try {
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ProcessId" -ErrorAction SilentlyContinue
    foreach ($child in $children) {
      Stop-ProcessTreeSafe -ProcessId ([int]$child.ProcessId)
    }
  } catch {
    # Ignore WMI/CIM errors on already-exited processes
  }
  try {
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($proc) {
      Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
    }
  } catch {
    # Ignore
  }
}

function Parse-DotEnv {
  param([string]$FilePath)
  $vars = @{}
  if (-not (Test-Path -LiteralPath $FilePath)) {
    return $vars
  }
  $lines = Get-Content -LiteralPath $FilePath -Encoding UTF8 -ErrorAction SilentlyContinue
  foreach ($rawLine in $lines) {
    if ($null -eq $rawLine) { continue }
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith("#")) { continue }
    $eqIdx = $line.IndexOf("=")
    if ($eqIdx -lt 1) { continue }
    $key = $line.Substring(0, $eqIdx).Trim()
    $val = $line.Substring($eqIdx + 1).Trim()
    if ($val.Length -ge 2) {
      if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
        $val = $val.Substring(1, $val.Length - 2)
      }
    }
    $vars[$key] = $val
  }
  return $vars
}

function Test-TcpPortListening {
  param([int]$Port)
  try {
    $ipProps = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    $listeners = $ipProps.GetActiveTcpListeners()
    foreach ($ep in $listeners) {
      if ($ep.Port -eq $Port) {
        return $true
      }
    }
    return $false
  } catch {
    return $false
  }
}

function Invoke-HttpProbe {
  param(
    [string]$Url,
    [int]$TimeoutMs = 3000
  )
  $result = [ordered]@{
    Reachable = $false
    StatusCode = 0
    Body = ""
  }
  try {
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = "GET"
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    $req.AllowAutoRedirect = $true
    $resp = [System.Net.HttpWebResponse]$req.GetResponse()
    $result.Reachable = $true
    $result.StatusCode = [int]$resp.StatusCode
    $stream = $resp.GetResponseStream()
    if ($stream) {
      $reader = New-Object System.IO.StreamReader($stream)
      $result.Body = $reader.ReadToEnd()
      $reader.Close()
    }
    $resp.Close()
  } catch [System.Net.WebException] {
    $resp = $_.Exception.Response
    if ($resp -ne $null) {
      $httpResp = [System.Net.HttpWebResponse]$resp
      $result.Reachable = $true
      $result.StatusCode = [int]$httpResp.StatusCode
      $stream = $httpResp.GetResponseStream()
      if ($stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        $result.Body = $reader.ReadToEnd()
        $reader.Close()
      }
      $httpResp.Close()
    }
  } catch {
    # Unreachable
  }
  return [PSCustomObject]$result
}

function Test-TraveXBackendProbe {
  param([int]$Port)
  $probe = Invoke-HttpProbe -Url "http://127.0.0.1:$Port/api/health" -TimeoutMs 2500
  if (-not $probe.Reachable) {
    $probe = Invoke-HttpProbe -Url "http://localhost:$Port/api/health" -TimeoutMs 2500
  }
  if (-not $probe.Reachable) {
    return [PSCustomObject]@{ IsTraveX = $false; Ready = $false; State = "unreachable"; DbMessage = ""; StatusCode = 0 }
  }
  try {
    $json = $probe.Body | ConvertFrom-Json -ErrorAction Stop
    if ($null -ne $json -and $null -ne $json.data -and ($null -ne $json.data.status) -and ($null -ne $json.data.database)) {
      return [PSCustomObject]@{
        IsTraveX = $true
        Ready = ($probe.StatusCode -eq 200 -and $json.success -eq $true -and $json.data.status -eq "ok")
        State = [string]$json.data.status
        DbMessage = [string]$json.data.database
        StatusCode = $probe.StatusCode
      }
    }
  } catch {
    # Not TraveX JSON
  }
  return [PSCustomObject]@{ IsTraveX = $false; Ready = $false; State = "unknown"; DbMessage = ""; StatusCode = $probe.StatusCode }
}

function Get-PortOwnerSummary {
  param([int]$Port)
  try {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    $owners = @()
    foreach ($c in $conns) {
      $procId = [int]$c.OwningProcess
      $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
      $pName = if ($p) { $p.ProcessName } else { "unknown" }
      $owners += "$pName (PID $procId)"
    }
    if ($owners.Count -gt 0) {
      return ($owners | Select-Object -Unique) -join ", "
    }
  } catch {
    # Ignore
  }
  return "unknown process"
}

function Test-TraveXFrontendProbe {
  param([int]$Port)
  $probe = Invoke-HttpProbe -Url "http://localhost:$Port/" -TimeoutMs 2500
  if (-not $probe.Reachable) {
    $probe = Invoke-HttpProbe -Url "http://127.0.0.1:$Port/" -TimeoutMs 2500
  }
  if (-not $probe.Reachable -or $probe.StatusCode -ne 200) {
    return [PSCustomObject]@{ IsTraveX = $false; Ready = $false }
  }
  $isTraveX = ($probe.Body -match "TraveX")
  return [PSCustomObject]@{ IsTraveX = $isTraveX; Ready = $isTraveX }
}

function Get-MissingPackages {
  param(
    [string]$ProjectDir,
    [bool]$IncludeDev
  )
  $pkgPath = Join-Path $ProjectDir "package.json"
  $nmDir = Join-Path $ProjectDir "node_modules"
  $missing = New-Object System.Collections.Generic.List[string]
  if (-not (Test-Path -LiteralPath $nmDir)) {
    $missing.Add("node_modules")
    return $missing
  }
  $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($pkg.dependencies) {
    foreach ($prop in $pkg.dependencies.PSObject.Properties) {
      $depPath = Join-Path $nmDir ($prop.Name -replace "/", "\")
      if (-not (Test-Path -LiteralPath (Join-Path $depPath "package.json"))) {
        $missing.Add($prop.Name)
      }
    }
  }
  if ($IncludeDev -and $pkg.devDependencies) {
    foreach ($prop in $pkg.devDependencies.PSObject.Properties) {
      $depPath = Join-Path $nmDir ($prop.Name -replace "/", "\")
      if (-not (Test-Path -LiteralPath (Join-Path $depPath "package.json"))) {
        $missing.Add($prop.Name)
      }
    }
  }
  return $missing
}

function Install-ProjectDependencies {
  param(
    [string]$Label,
    [string]$ProjectDir,
    [string]$NpmCmd,
    [bool]$IncludeDev
  )
  $lockFile = Join-Path $ProjectDir "package-lock.json"
  $useCi = Test-Path -LiteralPath $lockFile
  $args = New-Object System.Collections.Generic.List[string]
  if ($useCi) {
    $args.Add("ci")
  } else {
    $args.Add("install")
  }
  if ($IncludeDev) {
    $args.Add("--include=dev")
  } elseif (-not $IncludeDev) {
    $args.Add("--omit=dev")
  }
  $args.Add("--no-audit")
  $args.Add("--no-fund")

  Write-Log "Installing $Label dependencies in '$ProjectDir' using: npm $($args -join ' ')"
  $tempOut = Join-Path $LogsDir ("install-$Label-stdout.log")
  $tempErr = Join-Path $LogsDir ("install-$Label-stderr.log")
  if (Test-Path -LiteralPath $tempOut) { Remove-Item -LiteralPath $tempOut -Force -ErrorAction SilentlyContinue }
  if (Test-Path -LiteralPath $tempErr) { Remove-Item -LiteralPath $tempErr -Force -ErrorAction SilentlyContinue }

  $proc = Start-Process -FilePath $NpmCmd `
    -ArgumentList $args.ToArray() `
    -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $tempOut `
    -RedirectStandardError $tempErr `
    -Wait `
    -PassThru

  if (Test-Path -LiteralPath $tempOut) {
    $outText = Get-Content -LiteralPath $tempOut -Raw -ErrorAction SilentlyContinue
    if ($outText) { Add-Content -LiteralPath $StartupLog -Value "--- $Label npm stdout ---`r`n$outText" -Encoding UTF8 }
    Remove-Item -LiteralPath $tempOut -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $tempErr) {
    $errText = Get-Content -LiteralPath $tempErr -Raw -ErrorAction SilentlyContinue
    if ($errText) { Add-Content -LiteralPath $StartupLog -Value "--- $Label npm stderr ---`r`n$errText" -Encoding UTF8 }
    Remove-Item -LiteralPath $tempErr -Force -ErrorAction SilentlyContinue
  }

  if ($proc.ExitCode -ne 0) {
    return $false
  }
  $stillMissing = Get-MissingPackages -ProjectDir $ProjectDir -IncludeDev $IncludeDev
  if ($stillMissing.Count -gt 0) {
    Write-Log "Dependencies still missing after install in ${Label}: $($stillMissing -join ', ')"
    return $false
  }
  return $true
}

function Start-HiddenDetachedProcess {
  param(
    [string]$NodeExe,
    [string]$NodeArgs,
    [string]$WorkingDirectory,
    [string]$StdoutLog,
    [string]$StderrLog,
    [string]$EnvPrefix = ""
  )
  $innerCmd = if ($EnvPrefix) {
    "$EnvPrefix && `"$NodeExe`" $NodeArgs > `"$StdoutLog`" 2> `"$StderrLog`" < nul"
  } else {
    "`"$NodeExe`" $NodeArgs > `"$StdoutLog`" 2> `"$StderrLog`" < nul"
  }
  $cmdLine = "cmd.exe /d /s /c `"$innerCmd`""

  try {
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
      CommandLine = $cmdLine
      CurrentDirectory = $WorkingDirectory
      ProcessStartupInformation = $startup
    }
    if ($res.ReturnValue -eq 0 -and $res.ProcessId) {
      $wrapperPid = [int]$res.ProcessId
      for ($i = 0; $i -lt 30; $i++) {
        $child = Get-CimInstance Win32_Process -Filter "ParentProcessId = $wrapperPid AND Name = 'node.exe'" -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($child) {
          $nodePid = [int]$child.ProcessId
          $p = Get-Process -Id $nodePid -ErrorAction SilentlyContinue
          if ($p) { return $p }
        }
        $wp = Get-Process -Id $wrapperPid -ErrorAction SilentlyContinue
        if (-not $wp) { break }
        Start-Sleep -Milliseconds 50
      }
      return $null
    }
  } catch {
    Write-Log "Detached WMI launch unavailable ($($_.Exception.Message)); falling back to Start-Process."
  }

  $argArray = $NodeArgs -split '\s+'
  return Start-Process -FilePath $NodeExe `
    -ArgumentList $argArray `
    -WorkingDirectory $WorkingDirectory `
    -WindowStyle Hidden `
    -RedirectStandardOutput $StdoutLog `
    -RedirectStandardError $StderrLog `
    -PassThru
}

function Append-TailToStartupLog {
  param(
    [string]$Label,
    [string]$FilePath,
    [int]$Lines = 40
  )
  if (-not (Test-Path -LiteralPath $FilePath)) { return }
  $tail = Get-Content -LiteralPath $FilePath -Tail $Lines -ErrorAction SilentlyContinue
  if ($tail) {
    Add-Content -LiteralPath $StartupLog -Value "--- $Label tail ---" -Encoding UTF8
    Add-Content -LiteralPath $StartupLog -Value ($tail -join "`r`n") -Encoding UTF8
  }
}

function Open-TraveXBrowser {
  param([string]$Url)
  try {
    Start-Process $Url | Out-Null
    Write-Log "Opened browser at $Url"
    return $true
  } catch {
    Write-Log "Browser launch failed: $($_.Exception.Message)"
    return $false
  }
}

# --- Main Startup Flow ---
# Serialize concurrent double-clicks so two launcher instances never race on Vite/backend startup.
try {
  $script:StartupMutex = New-Object System.Threading.Mutex($false, "Local\TraveXOneClickLauncher")
  try {
    $script:HasStartupMutex = $script:StartupMutex.WaitOne(120000)
  } catch [System.Threading.AbandonedMutexException] {
    $script:HasStartupMutex = $true
  }
} catch {
  $script:HasStartupMutex = $false
}

Reset-StartupLog

Write-Host "TRAVEX"
Write-Host ""
Write-Host "Starting your travel experience..."

# 1. Verify Node.js and npm
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $nodeCmd) { $nodeCmd = Get-Command node -ErrorAction SilentlyContinue }
if (-not $nodeCmd) {
  Fail-Startup -Headline "TraveX could not start. Node.js is not installed." -Detail "Please install Node.js 20.19 or higher from https://nodejs.org and try again."
}
$nodeExe = $nodeCmd.Source
$nodeVerRaw = (& $nodeExe -v 2>$null).Trim()
Write-Log "Detected Node.js: $nodeVerRaw ($nodeExe)"
if ($nodeVerRaw -match '^v?(\d+)\.(\d+)\.(\d+)') {
  $major = [int]$Matches[1]
  $minor = [int]$Matches[2]
  if ($major -lt 20 -or ($major -eq 20 -and $minor -lt 19)) {
    Fail-Startup -Headline "TraveX could not start. Node.js $nodeVerRaw is too old." -Detail "Node.js 20.19 or higher is required. Please update Node.js and try again."
  }
}

$npmCmdObj = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCmdObj) { $npmCmdObj = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npmCmdObj) {
  Fail-Startup -Headline "TraveX could not start. npm is unavailable." -Detail "Please reinstall Node.js (which includes npm) and try again."
}
$npmExe = $npmCmdObj.Source
Write-Log "Detected npm: $npmExe"

# 2. Check required project files
$requiredFiles = @(
  (Join-Path $RootDir "package.json"),
  (Join-Path $RootDir "scripts\bootstrap-env.mjs"),
  (Join-Path $ServerDir "package.json"),
  (Join-Path $ServerDir "src\server.js"),
  (Join-Path $ClientDir "package.json"),
  (Join-Path $ClientDir "vite.config.js"),
  (Join-Path $ClientDir "index.html")
)
foreach ($reqFile in $requiredFiles) {
  if (-not (Test-Path -LiteralPath $reqFile)) {
    Fail-Startup -Headline "TraveX could not start. Required project files are missing." -Detail "Missing file: $reqFile"
  }
}

Write-Host "Initializing application..."

# 3. Install missing dependencies only when needed (includes backend devDeps such as mongodb-memory-server for embedded DB mode)
$serverMissing = Get-MissingPackages -ProjectDir $ServerDir -IncludeDev $true
if ($serverMissing.Count -gt 0) {
  Write-Log "Missing backend packages: $($serverMissing -join ', ')"
  if (-not (Install-ProjectDependencies -Label "backend" -ProjectDir $ServerDir -NpmCmd $npmExe -IncludeDev $true)) {
    Fail-Startup -Headline "Required dependencies are missing. Please check the startup log." -Detail "Failed to install backend dependencies."
  }
}

$clientMissing = Get-MissingPackages -ProjectDir $ClientDir -IncludeDev $true
$viteBin = Join-Path $ClientDir "node_modules\vite\bin\vite.js"
if ($clientMissing.Count -gt 0 -or -not (Test-Path -LiteralPath $viteBin)) {
  Write-Log "Missing frontend packages: $($clientMissing -join ', ')"
  if (-not (Install-ProjectDependencies -Label "frontend" -ProjectDir $ClientDir -NpmCmd $npmExe -IncludeDev $true)) {
    Fail-Startup -Headline "Required dependencies are missing. Please check the startup log." -Detail "Failed to install frontend dependencies."
  }
}
if (-not (Test-Path -LiteralPath $viteBin)) {
  Fail-Startup -Headline "Required dependencies are missing. Please check the startup log." -Detail "Vite binary was not found after dependency check."
}

# 4. Run idempotent zero-manual-credential environment bootstrap (logs non-secret summary only)
try {
  $bootstrapScript = Join-Path $RootDir "scripts\bootstrap-env.mjs"
  $bootstrapOut = & $nodeExe $bootstrapScript 2>&1
  foreach ($line in $bootstrapOut) {
    Write-Log "$line"
  }
  if ($LASTEXITCODE -ne 0) {
    Fail-Startup -Headline "TraveX could not initialize environment configuration." -Detail "Please check logs\travex-startup.log for details."
  }
} catch {
  Fail-Startup -Headline "TraveX could not initialize environment configuration." -Detail $_.Exception.Message
}

# 5. Read environment configuration safely (never expose or log secrets)
$serverEnvPath = Join-Path $ServerDir ".env"
$clientEnvPath = Join-Path $ClientDir ".env"
$serverEnv = Parse-DotEnv -FilePath $serverEnvPath
$clientEnv = Parse-DotEnv -FilePath $clientEnvPath

$nodeEnv = if ($serverEnv.ContainsKey("NODE_ENV") -and $serverEnv["NODE_ENV"]) { $serverEnv["NODE_ENV"] } else { "development" }
$backendPort = 5050
if ($serverEnv.ContainsKey("PORT") -and $serverEnv["PORT"]) {
  $parsedPort = 0
  if ([int]::TryParse($serverEnv["PORT"], [ref]$parsedPort) -and $parsedPort -ge 1 -and $parsedPort -le 65535) {
    $backendPort = $parsedPort
  } else {
    Fail-Startup -Headline "TraveX could not start. Please check your configuration." -Detail "PORT in backend\.env must be a valid port number."
  }
}

$frontendPort = 5173
$frontendUrl = "http://localhost:$frontendPort"
if ($serverEnv.ContainsKey("FRONTEND_URL") -and $serverEnv["FRONTEND_URL"]) {
  $rawFrontend = $serverEnv["FRONTEND_URL"].Split(",")[0].Trim()
  if ($rawFrontend -match '^https?://(localhost|127\.0\.0\.1):(\d+)') {
    $frontendPort = [int]$Matches[2]
    $frontendUrl = "http://localhost:$frontendPort"
  }
}

$hasMongoUri = $serverEnv.ContainsKey("MONGODB_URI") -and -not [string]::IsNullOrWhiteSpace($serverEnv["MONGODB_URI"])
$allowEmbedded = ($serverEnv.ContainsKey("ALLOW_EMBEDDED_DB") -and $serverEnv["ALLOW_EMBEDDED_DB"] -eq "true")

if ($nodeEnv -eq "production") {
  if (-not $hasMongoUri -and -not $allowEmbedded) {
    Fail-Startup -Headline "TraveX could not start. Please check your configuration." -Detail "Missing required variable in backend\.env: MONGODB_URI (required when NODE_ENV=production)."
  }
  $jwtSecret = if ($serverEnv.ContainsKey("JWT_SECRET")) { $serverEnv["JWT_SECRET"] } else { "" }
  if (-not $jwtSecret -or $jwtSecret -eq "change-me-to-a-long-random-string" -or $jwtSecret.Length -lt 32) {
    Fail-Startup -Headline "TraveX could not start. Please check your configuration." -Detail "Missing or weak variable in backend\.env: JWT_SECRET (must be at least 32 characters in production)."
  }
}

if ($hasMongoUri) {
  $mongoUriVal = $serverEnv["MONGODB_URI"].Trim()
  if ($mongoUriVal -notmatch '^mongodb(\+srv)?://' -or $mongoUriVal -match '<password>|<username>|your_mongodb_uri') {
    Fail-Startup -Headline "Database connection failed. Please verify your MongoDB connection." -Detail "MONGODB_URI in backend\.env appears incomplete or malformed."
  }
  Write-Log "Config: NODE_ENV=$nodeEnv, backendPort=$backendPort, frontendPort=$frontendPort, dbMode=external"
} else {
  Write-Log "Config: NODE_ENV=$nodeEnv, backendPort=$backendPort, frontendPort=$frontendPort, dbMode=embedded"
}

if ($clientEnv.ContainsKey("VITE_API_BASE_URL") -and -not [string]::IsNullOrWhiteSpace($clientEnv["VITE_API_BASE_URL"])) {
  Write-Log "Client config: VITE_API_BASE_URL configured"
}

# 6. Check existing instances & port occupancy
$backendPortOpen = Test-TcpPortListening -Port $backendPort
$frontendPortOpen = Test-TcpPortListening -Port $frontendPort

$reuseBackend = $false
$reuseFrontend = $false

$existingTrackingBefore = $null
if (Test-Path -LiteralPath $PidsFile) {
  try {
    $existingTrackingBefore = Get-Content -LiteralPath $PidsFile -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    $existingTrackingBefore = $null
  }
}

if ($backendPortOpen) {
  $beProbe = Test-TraveXBackendProbe -Port $backendPort
  if ($beProbe.IsTraveX) {
    $envStale = $false
    try {
      $envPath = Join-Path $ServerDir ".env"
      if ($existingTrackingBefore -and $existingTrackingBefore.backendStartTimeUtc -and (Test-Path -LiteralPath $envPath)) {
        $startedUtc = [DateTime]::Parse($existingTrackingBefore.backendStartTimeUtc).ToUniversalTime()
        $envUpdatedUtc = (Get-Item -LiteralPath $envPath).LastWriteTimeUtc
        if ($envUpdatedUtc -gt $startedUtc) { $envStale = $true }
      }
    } catch {
      $envStale = $false
    }

    if ($envStale -and $existingTrackingBefore.backendPid) {
      Write-Log "backend\.env changed since backend PID $($existingTrackingBefore.backendPid) started; restarting backend to reload environment."
      Stop-ProcessTreeSafe -ProcessId ([int]$existingTrackingBefore.backendPid)
      for ($w = 0; $w -lt 20; $w++) {
        if (-not (Test-TcpPortListening -Port $backendPort)) { break }
        Start-Sleep -Milliseconds 250
      }
      $backendPortOpen = Test-TcpPortListening -Port $backendPort
      $reuseBackend = $backendPortOpen
    } else {
      $reuseBackend = $true
      Write-Log "Detected existing TraveX backend on port $backendPort (state=$($beProbe.State)). Reusing."
    }
  } else {
    $owner = Get-PortOwnerSummary -Port $backendPort
    Write-Log "Port $backendPort occupied by $owner (probe state=$($beProbe.State), http=$($beProbe.StatusCode))."
    Fail-Startup -Headline "TraveX could not start. Port $backendPort is already occupied by another application." -Detail "Close the other application or configure a different PORT in backend\.env."
  }
}

if ($frontendPortOpen) {
  $feProbe = Test-TraveXFrontendProbe -Port $frontendPort
  if ($feProbe.IsTraveX) {
    $reuseFrontend = $true
    Write-Log "Detected existing TraveX frontend on port $frontendPort. Reusing."
  } else {
    $owner = Get-PortOwnerSummary -Port $frontendPort
    Write-Log "Port $frontendPort occupied by $owner."
    Fail-Startup -Headline "TraveX could not start. Port $frontendPort is already occupied by another application." -Detail "Close the other application using port $frontendPort and try again."
  }
}

if ($reuseBackend -and $reuseFrontend) {
  $beCheck = Test-TraveXBackendProbe -Port $backendPort
  $proxyCheck = Invoke-HttpProbe -Url "http://localhost:$frontendPort/api/health" -TimeoutMs 3000
  if ($beCheck.Ready -and $proxyCheck.Reachable -and $proxyCheck.StatusCode -eq 200) {
    Write-Log "Existing TraveX instance is healthy. Skipping process launch."
    Write-Host "Opening TraveX..."
    $opened = Open-TraveXBrowser -Url $frontendUrl
    if (-not $opened) {
      Fail-Startup -Headline "TraveX is running, but the browser could not be launched." -Detail "Please open: $frontendUrl" -ShowLogPath $false
    }
    Release-StartupMutex
    Start-Sleep -Milliseconds 1200
    exit 0
  }
}

# 6. Start backend if not already running
$startedProcs = New-Object System.Collections.Generic.List[object]
$newBackendPid = $null
$newBackendStart = $null
$newFrontendPid = $null
$newFrontendStart = $null

if (-not $reuseBackend) {
  Write-Log "Starting TraveX backend on port $backendPort..."
  $backendProc = Start-HiddenDetachedProcess `
    -NodeExe $nodeExe `
    -NodeArgs "src\server.js" `
    -WorkingDirectory $ServerDir `
    -StdoutLog $BackendOutLog `
    -StderrLog $BackendErrLog
  if (-not $backendProc) {
    Append-TailToStartupLog -Label "backend-stdout" -FilePath $BackendOutLog
    Append-TailToStartupLog -Label "backend-stderr" -FilePath $BackendErrLog
    $errContent = (Get-Content -LiteralPath $BackendErrLog -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content -LiteralPath $BackendOutLog -Raw -ErrorAction SilentlyContinue)
    if ($errContent -match 'Mongo|MONGODB_URI|DBPathInUse|Authentication failed|ECONNREFUSED|querySrv') {
      Fail-Startup -Headline "Database connection failed. Please verify your MongoDB connection."
    }
    Fail-Startup -Headline "TraveX could not start. Backend service failed to start."
  }
  $startedProcs.Add($backendProc)
  $newBackendPid = $backendProc.Id
  try { $newBackendStart = $backendProc.StartTime.ToUniversalTime().ToString("o") } catch { $newBackendStart = "" }
  Write-Log "Backend process launched (PID: $newBackendPid)"
}

# Wait for backend + database readiness before launching frontend
$backendDeadline = (Get-Date).AddSeconds(90)
$backendReady = $false
while ((Get-Date) -lt $backendDeadline) {
  if (-not $reuseBackend) {
    $backendProc.Refresh()
    if ($backendProc.HasExited) {
      Append-TailToStartupLog -Label "backend-stdout" -FilePath $BackendOutLog
      Append-TailToStartupLog -Label "backend-stderr" -FilePath $BackendErrLog
      $errContent = (Get-Content -LiteralPath $BackendErrLog -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content -LiteralPath $BackendOutLog -Raw -ErrorAction SilentlyContinue)
      if ($errContent -match 'Mongo|MONGODB_URI|DBPathInUse|Authentication failed|ECONNREFUSED|querySrv') {
        Fail-Startup -Headline "Database connection failed. Please verify your MongoDB connection." -CleanupProcs $startedProcs.ToArray()
      }
      Fail-Startup -Headline "TraveX could not start. Backend service failed to start." -CleanupProcs $startedProcs.ToArray()
    }
  }

  $beProbe = Test-TraveXBackendProbe -Port $backendPort
  if ($beProbe.IsTraveX -and $beProbe.Ready) {
    $backendReady = $true
    Write-Log "Backend and database are ready (http://localhost:$backendPort/api/health)."
    break
  }
  if ($beProbe.IsTraveX -and $beProbe.State -eq "error") {
    Write-Log "Backend reported database error: $($beProbe.DbMessage)"
    Append-TailToStartupLog -Label "backend-stderr" -FilePath $BackendErrLog
    Fail-Startup -Headline "Database connection failed. Please verify your MongoDB connection." -CleanupProcs $startedProcs.ToArray()
  }
  Start-Sleep -Milliseconds 500
}

if (-not $backendReady) {
  Append-TailToStartupLog -Label "backend-stdout" -FilePath $BackendOutLog
  Append-TailToStartupLog -Label "backend-stderr" -FilePath $BackendErrLog
  Fail-Startup -Headline "TraveX could not start. Health checks timed out waiting for the backend." -CleanupProcs $startedProcs.ToArray()
}

# 7. Start frontend if not already running
if (-not $reuseFrontend) {
  Write-Log "Starting TraveX frontend on port $frontendPort..."
  $frontendProc = Start-HiddenDetachedProcess `
    -NodeExe $nodeExe `
    -NodeArgs "node_modules\vite\bin\vite.js --port $frontendPort --strictPort" `
    -WorkingDirectory $ClientDir `
    -StdoutLog $FrontendOutLog `
    -StderrLog $FrontendErrLog `
    -EnvPrefix "set VITE_PROXY_TARGET=http://127.0.0.1:$backendPort"
  if (-not $frontendProc) {
    Append-TailToStartupLog -Label "frontend-stdout" -FilePath $FrontendOutLog
    Append-TailToStartupLog -Label "frontend-stderr" -FilePath $FrontendErrLog
    Fail-Startup -Headline "TraveX could not start. Frontend service failed to start." -CleanupProcs $startedProcs.ToArray()
  }
  $startedProcs.Add($frontendProc)
  $newFrontendPid = $frontendProc.Id
  try { $newFrontendStart = $frontendProc.StartTime.ToUniversalTime().ToString("o") } catch { $newFrontendStart = "" }
  Write-Log "Frontend process launched (PID: $newFrontendPid)"
}

# Wait for frontend + API proxy readiness
$frontendDeadline = (Get-Date).AddSeconds(60)
$frontendReady = $false
while ((Get-Date) -lt $frontendDeadline) {
  if (-not $reuseFrontend) {
    $frontendProc.Refresh()
    if ($frontendProc.HasExited) {
      Append-TailToStartupLog -Label "frontend-stdout" -FilePath $FrontendOutLog
      Append-TailToStartupLog -Label "frontend-stderr" -FilePath $FrontendErrLog
      Fail-Startup -Headline "TraveX could not start. Frontend service failed to start." -CleanupProcs $startedProcs.ToArray()
    }
  }

  $feProbe = Test-TraveXFrontendProbe -Port $frontendPort
  if ($feProbe.Ready) {
    $proxyProbe = Invoke-HttpProbe -Url "http://localhost:$frontendPort/api/health" -TimeoutMs 3000
    if ($proxyProbe.Reachable -and $proxyProbe.StatusCode -eq 200) {
      $frontendReady = $true
      Write-Log "Frontend and API proxy are ready ($frontendUrl)."
      break
    }
  }
  Start-Sleep -Milliseconds 500
}

if (-not $frontendReady) {
  Append-TailToStartupLog -Label "frontend-stdout" -FilePath $FrontendOutLog
  Append-TailToStartupLog -Label "frontend-stderr" -FilePath $FrontendErrLog
  Fail-Startup -Headline "TraveX could not start. Health checks timed out waiting for the frontend." -CleanupProcs $startedProcs.ToArray()
}

# 8. Persist PID tracking for stop.bat (preserving any reused PIDs if already tracked)
$existingTracking = $null
if (Test-Path -LiteralPath $PidsFile) {
  try {
    $existingTracking = Get-Content -LiteralPath $PidsFile -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    $existingTracking = $null
  }
}

$tracking = [ordered]@{
  root = $RootDir
  backendPid = if ($null -ne $newBackendPid) { $newBackendPid } elseif ($existingTracking -and $reuseBackend) { $existingTracking.backendPid } else { $null }
  backendStartTimeUtc = if ($null -ne $newBackendStart) { $newBackendStart } elseif ($existingTracking -and $reuseBackend) { $existingTracking.backendStartTimeUtc } else { "" }
  backendPort = $backendPort
  frontendPid = if ($null -ne $newFrontendPid) { $newFrontendPid } elseif ($existingTracking -and $reuseFrontend) { $existingTracking.frontendPid } else { $null }
  frontendStartTimeUtc = if ($null -ne $newFrontendStart) { $newFrontendStart } elseif ($existingTracking -and $reuseFrontend) { $existingTracking.frontendStartTimeUtc } else { "" }
  frontendPort = $frontendPort
  startedAt = (Get-Date).ToUniversalTime().ToString("o")
}
$tracking | ConvertTo-Json | Set-Content -LiteralPath $PidsFile -Encoding UTF8

# 9. Open TraveX in the default browser
Write-Host "Opening TraveX..."
$browserOk = Open-TraveXBrowser -Url $frontendUrl
if (-not $browserOk) {
  Fail-Startup -Headline "TraveX is running, but the browser could not be launched." -Detail "Please open: $frontendUrl" -ShowLogPath $false
}

Release-StartupMutex
Start-Sleep -Milliseconds 1200
exit 0
