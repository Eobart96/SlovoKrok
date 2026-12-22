@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "SLOVOKROK_DATA_DIR=%LOCALAPPDATA%\SlovoKrok-Server-Preview"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\start-production.ps1" -Mode Stop
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%
