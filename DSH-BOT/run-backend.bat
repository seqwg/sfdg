@echo off
setlocal

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"

set "PYTHONUTF8=1"
cd /d "%ROOT%\backend"
"%ROOT%\backend\.venv\Scripts\python.exe" -m uvicorn main:app --host 127.0.0.1 --port 8000
