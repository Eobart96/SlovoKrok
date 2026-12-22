@echo off
setlocal EnableExtensions
cd /d "%~dp0"

if not exist "frontend\server.js" (
  echo Frontend is not built. Run: cd frontend ^&^& npm run build
  pause
  exit /b 1
)
if not exist "backend\.venv\Lib\site-packages" (
  echo Backend dependencies are missing. Run setup-backend.cmd first.
  pause
  exit /b 1
)

set "SLOVOKROK_DATA_DIR=%LOCALAPPDATA%\SlovoKrok-Server-Preview"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\start-production.ps1" -Mode Start
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%
