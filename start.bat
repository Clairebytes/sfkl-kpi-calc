@echo off
rem Starts SFKL KPI Weights and Calculation and opens it in the browser. Close the "SFKL KPI Weights" window to stop it.
cd /d "%~dp0"
start "SFKL KPI Weights" /min "C:\Program Files\nodejs\node.exe" server.js
timeout /t 2 /nobreak >nul
start "" http://localhost:3090
