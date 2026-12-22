@echo off
cd /d "%~dp0"
docker compose stop
echo Stopped. Recordings are retained in the named Docker volume.
pause
