@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\@tesseract.js-data\eng\package.json" (
  call npm ci
  if errorlevel 1 goto failed
)
call npm run build
if errorlevel 1 goto failed
echo Buka http://127.0.0.1:3000 di browser setelah server siap.
echo Tekan Ctrl+C untuk menutup server lokal.
call npm start
if not errorlevel 1 exit /b 0
:failed
echo Periksa pesan di atas. Pastikan Node.js 24 terpasang dan port 3000 bebas.
pause
exit /b 1
