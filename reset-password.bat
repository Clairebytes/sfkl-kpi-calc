@echo off
rem Reset a forgotten KPI system password, on this computer only. See reset-password.js.
cd /d "%~dp0"
"C:\Program Files\nodejs\node.exe" reset-password.js
echo.
pause
