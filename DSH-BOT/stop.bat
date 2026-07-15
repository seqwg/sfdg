@echo off
where pm2 >nul 2>&1
if not errorlevel 1 (
    pm2 stop dsh-backend dsh-frontend 2>nul
    echo DSH Userbot stopped (PM2).
    goto END
)

echo Stopping DSH processes...
taskkill /FI "WINDOWTITLE eq DSH Backend*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq DSH Frontend*" /F >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8000" ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>&1
echo DSH Userbot stopped.

:END
