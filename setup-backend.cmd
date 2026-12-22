@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo This creates backend\.venv and installs the locked backend dependencies.
echo Internet access is required. The shipped site-packages can also be used as-is.
echo.

where python.exe >nul 2>nul
if errorlevel 1 (
  echo Python was not found on PATH. Install Python 3.12 or newer first.
  pause
  exit /b 1
)

if not exist "backend\.venv\Scripts\python.exe" (
  python -m venv "backend\.venv"
  if errorlevel 1 (
    echo Could not create backend\.venv.
    pause
    exit /b 1
  )
)

"backend\.venv\Scripts\python.exe" -m pip install --require-hashes -r "backend\requirements.lock.txt"
if errorlevel 1 (
  echo Backend dependency installation failed.
  pause
  exit /b 1
)

"backend\.venv\Scripts\python.exe" -c "import fastapi, pydantic_settings, sqlalchemy, uvicorn; print('BACKEND_DEPENDENCIES_OK')"
if errorlevel 1 (
  echo Backend dependencies are inconsistent.
  pause
  exit /b 1
)

echo.
echo Backend environment is ready. Run start.cmd.
pause
