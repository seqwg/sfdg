$ErrorActionPreference = "Stop"

$Root = $PSScriptRoot
$Venv = Join-Path $Root "backend\.venv"
$Py = Join-Path $Venv "Scripts\python.exe"
$Pip = Join-Path $Venv "Scripts\pip.exe"

function Add-ToPath($dir) {
    if (Test-Path $dir) { $env:PATH = "$dir;$env:PATH" }
}

Add-ToPath "$env:ProgramFiles\nodejs"
Add-ToPath "$env:ProgramFiles(x86)\nodejs"
Add-ToPath "$env:LocalAppData\Programs\Python\Python312"
Add-ToPath "$env:LocalAppData\Programs\Python\Python312\Scripts"

Write-Host "[1/5] Checking Python..."
$LinuxPy = Join-Path $Venv "bin\python"
if ((Test-Path $LinuxPy) -and -not (Test-Path $Py)) {
    Write-Host "      Removing Linux venv, recreating for Windows..."
    Remove-Item -Recurse -Force $Venv
}
if (-not (Test-Path $Py)) {
    Write-Host "      Creating venv..."
    if (Get-Command py -ErrorAction SilentlyContinue) { py -3 -m venv $Venv }
    elseif (Get-Command python -ErrorAction SilentlyContinue) { python -m venv $Venv }
    else { throw "Python not found. Install Python 3.10+ from https://python.org" }
}

Write-Host "[2/5] Installing backend dependencies..."
& $Pip install -r (Join-Path $Root "backend\requirements.txt") -q

$NextBin = Join-Path $Root "frontend\node_modules\next\dist\bin\next"
if (-not (Test-Path $NextBin)) {
    Write-Host "[3/5] Installing frontend dependencies..."
    Push-Location (Join-Path $Root "frontend")
    npm install
    Pop-Location
} else {
    Write-Host "[3/5] Frontend dependencies OK"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js not found. Install from https://nodejs.org"
}

if (Get-Command pm2 -ErrorAction SilentlyContinue) {
    Write-Host "[4/5] Stopping old processes..."
    pm2 delete dsh-backend dsh-frontend 2>$null

    Write-Host "[5/5] Starting services via PM2..."
    Set-Location $Root
    pm2 start ecosystem.config.js
    pm2 save

    Write-Host ""
    Write-Host "DSH Userbot started!"
    Write-Host "  Panel:  http://localhost:3000"
    Write-Host "  Logs:   pm2 logs"
    Write-Host "  Stop:   .\stop.ps1"
} else {
    Write-Host "[4/5] PM2 not found, starting in separate windows..."

    $env:PYTHONUTF8 = "1"
    Start-Process cmd.exe -ArgumentList "/k", "`"$Root\run-backend.bat`"" -WindowStyle Normal
    Start-Sleep -Seconds 3
    Start-Process cmd.exe -ArgumentList "/k", "`"$Root\run-frontend.bat`"" -WindowStyle Normal

    Write-Host ""
    Write-Host "DSH Userbot started!"
    Write-Host "  Panel:  http://localhost:3000"
    Write-Host "  Stop:   .\stop.ps1"
}
