@echo off
cd /d "%~dp0"
if not exist .env (
  echo Run INSTALL.cmd first.
  pause
  exit /b 1
)
docker compose up -d
if errorlevel 1 (
  echo Startup failed.
  pause
  exit /b 1
)
start "" http://127.0.0.1:8080
