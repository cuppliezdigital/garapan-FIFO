@echo off
title Monitoring FIFO - Server ^& Cloudflare Tunnel
color 0A
cls
cd /d "%~dp0"
echo ==============================================================
echo        MONITORING FIFO (J^&T CARGO) - CLOUDFLARE RUNNER
echo ==============================================================
echo.
echo [*] Memeriksa dependensi sistem...
if not exist "node_modules\" (
    echo [*] Folder node_modules tidak ditemukan, menginstal otomatis...
    call npm install
)

echo [*] Memeriksa koneksi database lokal...
echo [*] Memulai Backend Server di background (Port 3000)...

taskkill /F /IM node.exe >nul 2>&1
timeout /t 1 /nobreak >nul

start "FIFO Backend" /min node backend/server.js
timeout /t 3 /nobreak >nul

if exist "..\feishu-bq-webapp\server.js" (
    echo [*] Memulai Alat Cari Data Raw ^(Port 4321^)...
    pushd "..\feishu-bq-webapp"
    if not exist "node_modules\" (
        call npm install
    )
    start "Feishu BQ WebApp" /min node server.js
    popd
    timeout /t 2 /nobreak >nul
)

echo [*] Backend aktif!
echo [*] Mengaktifkan Link Permanen Tailscale Funnel...
if exist "C:\Program Files\Tailscale\tailscale.exe" (
    "C:\Program Files\Tailscale\tailscale.exe" funnel --bg 3000 >nul 2>&1
    "C:\Program Files\Tailscale\tailscale.exe" funnel --bg --set-path=/cari 4321 >nul 2>&1
)

echo.
echo ==============================================================
echo   LINK PERMANEN RESMI (TETAP SELAMANYA):
echo   👉 https://chedu2.tailad5890.ts.net
echo   👉 https://chedu2.tailad5890.ts.net/cari/
  https://chedu2.tailad5890.ts.net/cari-3-sheet
  https://chedu2.tailad5890.ts.net/cari-resi
echo ==============================================================
echo.
echo [*] Menjalankan Cloudflare Tunnel cadangan...
echo.

.\cloudflared.exe tunnel --url http://localhost:3000

pause

