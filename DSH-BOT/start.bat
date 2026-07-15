@echo off
setlocal

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "VENV=%ROOT%\backend\.venv"
set "PY=%VENV%\Scripts\python.exe"
set "PIP=%VENV%\Scripts\pip.exe"

if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"
if exist "%LocalAppData%\Programs\Python\Python312\python.exe" set "PATH=%LocalAppData%\Programs\Python\Python312;%LocalAppData%\Programs\Python\Python312\Scripts;%PATH%"
if exist "%LocalAppData%\Programs\Python\Python311\python.exe" set "PATH=%LocalAppData%\Programs\Python\Python311;%LocalAppData%\Programs\Python\Python311\Scripts;%PATH%"

if exist "%ProgramFiles%\nodejs\npm.cmd" (
    set "NPM=%ProgramFiles%\nodejs\npm.cmd"
) else if exist "%ProgramFiles(x86)%\nodejs\npm.cmd" (
    set "NPM=%ProgramFiles(x86)%\nodejs\npm.cmd"
) else (
    set "NPM=npm"
)

echo [1/5] Checking Python...

if exist "%VENV%\bin\python" if not exist "%PY%" (
    echo       Removing Linux venv, recreating for Windows...
    rmdir /s /q "%VENV%"
)

if not exist "%PY%" (
    echo       Creating venv...
    py -3 -m venv "%VENV%" 2>nul
    if not exist "%PY%" python -m venv "%VENV%" 2>nul
    if not exist "%PY%" (
        echo ERROR: Python not found. Install Python 3.10+ from https://python.org
        pause
        exit /b 1
    )
)

echo [2/5] Installing backend dependencies...
"%PIP%" install -r "%ROOT%\backend\requirements.txt" -q
if errorlevel 1 (
    echo ERROR: pip install failed
    pause
    exit /b 1
)

if not exist "%ROOT%\frontend\node_modules\next\dist\bin\next" (
    echo [3/5] Installing frontend dependencies...
    goto INSTALL_FRONTEND
) else if not exist "%ROOT%\frontend\node_modules\lightningcss\lightningcss.win32-x64-msvc.node" (
    echo [3/5] Reinstalling frontend for Windows...
    if exist "%ROOT%\frontend\node_modules" rmdir /s /q "%ROOT%\frontend\node_modules"
    if exist "%ROOT%\frontend\.next" rmdir /s /q "%ROOT%\frontend\.next"
    goto INSTALL_FRONTEND
) else (
    echo [3/5] Frontend dependencies OK
    goto FRONTEND_DONE
)

:INSTALL_FRONTEND
pushd "%ROOT%\frontend"
call "%NPM%" install
if errorlevel 1 (
    popd
    echo ERROR: npm install failed. Install Node.js from https://nodejs.org
    pause
    exit /b 1
)
popd

:FRONTEND_DONE

where node >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js not found. Install from https://nodejs.org
    pause
    exit /b 1
)

where pm2 >nul 2>&1
if errorlevel 1 goto NO_PM2

echo [4/5] Stopping old processes...
pm2 delete dsh-backend dsh-frontend 2>nul

echo [5/5] Starting services via PM2...
cd /d "%ROOT%"
pm2 start ecosystem.config.js
pm2 save

echo.
echo DSH Userbot started!
echo   Panel:  http://localhost:3000
echo   Logs:   pm2 logs
echo   Stop:   stop.bat
echo.
goto END

:NO_PM2
echo [4/5] PM2 not found, starting in separate windows...
echo       Tip: npm install -g pm2  (for background mode)

start "DSH Backend" cmd /k "%ROOT%\run-backend.bat"
timeout /t 3 /nobreak >nul
start "DSH Frontend" cmd /k "%ROOT%\run-frontend.bat"

echo.
echo DSH Userbot started!
echo   Panel:  http://localhost:3000
echo   Stop:   stop.bat  or close both windows
echo.

:END
