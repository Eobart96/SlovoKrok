[CmdletBinding()]
param(
    [ValidateSet("Start", "Stop", "Status", "SelfTest")]
    [string]$Mode = "Start",
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$AppRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\.."))
$FrontendRoot = Join-Path $AppRoot "frontend"
$FrontendServer = Join-Path $FrontendRoot "server.js"
$BackendRoot = Join-Path $AppRoot "backend"
$BackendRunner = Join-Path $AppRoot "scripts\windows\run-backend.py"

function Get-DataRoot {
    if ($env:SLOVOKROK_DATA_DIR) {
        if (-not [System.IO.Path]::IsPathRooted($env:SLOVOKROK_DATA_DIR)) {
            throw "SLOVOKROK_DATA_DIR must be an absolute path."
        }
        return [System.IO.Path]::GetFullPath($env:SLOVOKROK_DATA_DIR)
    }
    if (-not $env:LOCALAPPDATA) {
        throw "LOCALAPPDATA is unavailable; set an absolute SLOVOKROK_DATA_DIR."
    }
    return [System.IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA "SlovoKrok-A1"))
}

$DataRoot = Get-DataRoot
$RuntimeRoot = Join-Path $DataRoot "launcher"
$StatePath = Join-Path $RuntimeRoot "launcher-state.json"
$LogRoot = Join-Path $RuntimeRoot "logs"
$FrontendUrl = "http://127.0.0.1:3000/"
$BackendHealthUrl = "http://127.0.0.1:8000/health"
$env:SLOVOKROK_DATA_DIR = $DataRoot
$env:SLOVOKROK_MODE = "server"
$env:PORT = "3000"
$env:HOSTNAME = "127.0.0.1"

function Write-Step([string]$Message) { Write-Host "[INFO] $Message" }
function Write-Ok([string]$Message) { Write-Host "[OK]   $Message" -ForegroundColor Green }
function Write-Failure([string]$Message) { Write-Host "[ERROR] $Message" -ForegroundColor Red }

function Get-CommandPath([string]$Name) {
    $command = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $command) { return $null }
    return $command.Source
}

function Get-Python([int]$MinimumMajor = 3, [int]$MinimumMinor = 12) {
    $candidate = Join-Path $BackendRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $candidate = Get-CommandPath "python.exe"
    }
    if (-not $candidate) { throw "Python was not found on PATH. Install Python 3.12 or newer." }
    $version = (& $candidate -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Python could not be started." }
    $parts = $version.Split(".")
    if ([int]$parts[0] -lt $MinimumMajor -or ([int]$parts[0] -eq $MinimumMajor -and [int]$parts[1] -lt $MinimumMinor)) {
        throw "Python $version is too old. Install Python $MinimumMajor.$MinimumMinor or newer."
    }
    return $candidate
}

function Get-Node() {
    $candidate = Get-CommandPath "node.exe"
    if (-not $candidate) { throw "Node.js was not found on PATH. Install Node.js 20 LTS or newer." }
    $version = (& $candidate --version 2>$null).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Node.js could not be started." }
    if ([int]($version.TrimStart("v").Split(".")[0]) -lt 20) {
        throw "Node.js $version is too old. Install Node.js 20 LTS or newer."
    }
    return $candidate
}

function Test-PortListening([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $result = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if (-not $result.AsyncWaitHandle.WaitOne(350)) { return $false }
        $client.EndConnect($result)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Test-BackendHealthy {
    try {
        $response = Invoke-RestMethod -Uri $BackendHealthUrl -TimeoutSec 2
        return $response.status -eq "ok"
    } catch {
        return $false
    }
}

function Test-FrontendHealthy {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $FrontendUrl -TimeoutSec 3
        return $response.StatusCode -eq 200 -and $response.Content -match "SlovoKrok"
    } catch {
        return $false
    }
}

function Read-LauncherState {
    if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) { return $null }
    try {
        return Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
    } catch {
        Write-Step "Ignoring unreadable launcher state; no process will be stopped from it."
        return $null
    }
}

function Save-LauncherState($State) {
    New-Item -ItemType Directory -Path $RuntimeRoot -Force | Out-Null
    $State | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $StatePath -Encoding UTF8
}

function New-ProcessRecord([System.Diagnostics.Process]$Process, [string]$Role) {
    return [pscustomobject]@{
        pid = $Process.Id
        role = $Role
        startedAtUtc = $Process.StartTime.ToUniversalTime().ToString("o")
    }
}

function Test-ProcessRecord($Record) {
    if ($null -eq $Record -or -not $Record.pid -or -not $Record.startedAtUtc) { return $false }
    try {
        $process = Get-Process -Id ([int]$Record.pid) -ErrorAction Stop
        $recorded = [datetime]::Parse($Record.startedAtUtc).ToUniversalTime()
        $actual = $process.StartTime.ToUniversalTime()
        return [math]::Abs(($actual - $recorded).TotalSeconds) -lt 2
    } catch {
        return $false
    }
}

function Stop-ProcessRecord($Record) {
    if (-not (Test-ProcessRecord $Record)) { return $false }
    Write-Step "Stopping $($Record.role) process tree (PID $($Record.pid))..."
    & taskkill.exe /PID ([int]$Record.pid) /T /F 2>$null | Out-Null
    return $LASTEXITCODE -eq 0
}

function Wait-Until([scriptblock]$Probe, [int]$TimeoutSeconds, [string]$Name) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (& $Probe) { Write-Ok "$Name is ready."; return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Show-LogTail([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return }
    Write-Step "Last lines of $Path"
    Get-Content -LiteralPath $Path -Tail 25 | ForEach-Object { Write-Host $_ }
}

function Invoke-Start {
    if (-not (Test-Path -LiteralPath $FrontendServer -PathType Leaf)) { throw "frontend\server.js is missing. The production build is incomplete." }
    if (-not (Test-Path -LiteralPath $BackendRunner -PathType Leaf)) { throw "scripts\windows\run-backend.py is missing." }
    if (-not (Test-Path -LiteralPath (Join-Path $BackendRoot ".venv\Lib\site-packages") -PathType Container)) {
        throw "Backend dependencies are missing. Run setup-backend.cmd first."
    }

    $python = Get-Python
    $node = Get-Node

    $state = Read-LauncherState
    $backendOwned = $null -ne $state -and (Test-ProcessRecord $state.backend)
    $frontendOwned = $null -ne $state -and (Test-ProcessRecord $state.frontend)
    $backendHealthy = Test-BackendHealthy
    $frontendHealthy = Test-FrontendHealthy
    if ($backendHealthy -and -not $backendOwned) {
        throw "Port 8000 belongs to a backend not started by this launcher. Stop it first to avoid mixing data folders."
    }
    if ($frontendHealthy -and -not $frontendOwned) {
        throw "Port 3000 belongs to a frontend not started by this launcher. Stop it first to avoid opening the wrong version."
    }
    if ($backendHealthy -and $frontendHealthy) {
        Write-Ok "SlovoKrok A1 is already running at $FrontendUrl"
        if (-not $NoBrowser) { Start-Process $FrontendUrl }
        return
    }
    if ((Test-PortListening 8000) -and -not $backendHealthy) {
        throw "Port 8000 is occupied by a service that is not this backend. It was not stopped."
    }
    if ((Test-PortListening 3000) -and -not $frontendHealthy) {
        throw "Port 3000 is occupied by a service that is not this frontend. It was not stopped."
    }

    New-Item -ItemType Directory -Path $LogRoot -Force | Out-Null
    if ($null -eq $state) { $state = [pscustomobject]@{ backend = $null; frontend = $null } }
    $startedBackend = $null
    $startedFrontend = $null
    try {
        if (-not $backendHealthy) {
            Write-Step "Starting backend on 127.0.0.1:8000 (data: $DataRoot)..."
            $quotedBackendRunner = '"' + $BackendRunner + '"'
            $startedBackend = Start-Process -FilePath $python `
                -ArgumentList @($quotedBackendRunner, "app.main:app", "--host", "127.0.0.1", "--port", "8000") `
                -WorkingDirectory $AppRoot -WindowStyle Hidden -PassThru `
                -RedirectStandardOutput (Join-Path $LogRoot "backend.out.log") `
                -RedirectStandardError (Join-Path $LogRoot "backend.err.log")
            $state.backend = New-ProcessRecord $startedBackend "backend"
            Save-LauncherState $state
            if (-not (Wait-Until ${function:Test-BackendHealthy} 60 "Backend")) {
                Show-LogTail (Join-Path $LogRoot "backend.err.log")
                throw "Backend did not become healthy."
            }
        }
        if (-not $frontendHealthy) {
            Write-Step "Starting frontend on 127.0.0.1:3000..."
            $startedFrontend = Start-Process -FilePath $node `
                -ArgumentList @("server.js") `
                -WorkingDirectory $FrontendRoot -WindowStyle Hidden -PassThru `
                -RedirectStandardOutput (Join-Path $LogRoot "frontend.out.log") `
                -RedirectStandardError (Join-Path $LogRoot "frontend.err.log")
            $state.frontend = New-ProcessRecord $startedFrontend "frontend"
            Save-LauncherState $state
            if (-not (Wait-Until ${function:Test-FrontendHealthy} 60 "Frontend")) {
                Show-LogTail (Join-Path $LogRoot "frontend.err.log")
                throw "Frontend did not become ready."
            }
        }
    } catch {
        if ($startedFrontend) { Stop-ProcessRecord (New-ProcessRecord $startedFrontend "frontend") | Out-Null }
        if ($startedBackend) { Stop-ProcessRecord (New-ProcessRecord $startedBackend "backend") | Out-Null }
        throw
    }

    Write-Ok "SlovoKrok A1 is ready at $FrontendUrl"
    Write-Step "Data folder: $DataRoot"
    Write-Step "Use stop.cmd to stop only processes started by this launcher."
    if (-not $NoBrowser) { Start-Process $FrontendUrl }
}

function Invoke-Stop {
    $state = Read-LauncherState
    if ($null -eq $state) {
        Write-Step "No launcher-owned processes were recorded. Nothing was stopped."
        return
    }
    $stopped = $false
    if (Stop-ProcessRecord $state.frontend) { $stopped = $true }
    if (Stop-ProcessRecord $state.backend) { $stopped = $true }
    if (Test-Path -LiteralPath $StatePath) { Remove-Item -LiteralPath $StatePath -Force }
    if ($stopped) { Write-Ok "Launcher-owned processes stopped." }
    else { Write-Step "Recorded processes were already stopped; no process was killed." }
}

function Invoke-Status {
    Write-Host "SlovoKrok A1 production build"
    Write-Host "App:  $AppRoot"
    Write-Host "Data: $DataRoot"
    if (Test-BackendHealthy) { Write-Ok "Backend is healthy." } else { Write-Step "Backend is not running." }
    if (Test-FrontendHealthy) { Write-Ok "Frontend is healthy at $FrontendUrl" } else { Write-Step "Frontend is not running." }
    $state = Read-LauncherState
    if ($state) {
        if ($state.backend) { Write-Host "Backend PID: $($state.backend.pid)" }
        if ($state.frontend) { Write-Host "Frontend PID: $($state.frontend.pid)" }
    }
}

function Invoke-SelfTest {
    if (-not (Test-Path -LiteralPath (Join-Path $BackendRoot "app\main.py") -PathType Leaf)) { throw "Self-test failed: backend app is missing." }
    if (-not (Test-Path -LiteralPath (Join-Path $FrontendRoot "public\task-packs\slovokrok-a1-basic-v1.json") -PathType Leaf)) { throw "Self-test failed: A1 task pack is missing." }
    if (Test-Path -LiteralPath (Join-Path $FrontendRoot "public\task-packs\slovokrok-a2-modules-1-8-v1.json")) { throw "Self-test failed: A2 task pack must not be shipped." }
    Write-Ok "Self-test passed: A1-only production layout is present."
}

try {
    switch ($Mode) {
        "Start" { Invoke-Start }
        "Stop" { Invoke-Stop }
        "Status" { Invoke-Status }
        "SelfTest" { Invoke-SelfTest }
    }
} catch {
    Write-Failure $_.Exception.Message
    exit 1
}
