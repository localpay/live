@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop must be installed and running.
  pause
  exit /b 1
)
if not exist .env (
  powershell -NoProfile -File scripts\init-windows.ps1
  if errorlevel 1 exit /b 1
)
docker compose up -d --build
if errorlevel 1 (
  echo Installation failed. Run docker compose logs for diagnostics.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:8080 and read ADMIN_PASSWORD or VIEWER_PASSWORD from .env.
start "" http://127.0.0.1:8080
pause
