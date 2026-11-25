@echo off
title Problem Foto Viewer - Standalone (Port 3033)
cd /d "%~dp0"

netstat -ano | findstr ":3033 " | findstr "LISTENING" >nul 2>&1
if %errorlevel% neq 0 (
    echo [*] Menyalakan Problem Foto Viewer di port 3033...
    start "Problem Foto Viewer Server" /min cmd /c "node server.js"
    timeout /t 2 /nobreak >nul
) else (
    echo [*] Problem Foto Viewer sudah aktif di port 3033.
)

start "" "http://localhost:3033"
