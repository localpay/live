@echo off
cd /d "%~dp0"
docker compose ps
docker compose logs --tail 50 engine mediamtx
echo Diagnostics may contain private infrastructure metadata. Do not post publicly.
pause
