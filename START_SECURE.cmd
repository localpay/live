@echo off
setlocal
cd /d "%~dp0"
if not exist .env (
 echo Initialize .env first using INSTALL.cmd or scripts\init-windows.ps1 (do not expose PoC).
 pause
 exit /b 1
)
if not exist certs\web.crt exit /b 1
if not exist certs\web.key exit /b 1
if not exist certs\rtmps.crt exit /b 1
if not exist certs\rtmps.key exit /b 1
docker compose -f compose.yaml -f compose.secure.yaml up -d --build
if errorlevel 1 (
 echo Secure startup failed. Check Compose v2.24.4+ and certificate permissions.
 pause
 exit /b 1
)
echo Secure endpoint default is https://127.0.0.1:8443 (use approved certificate hostname).
pause
