@echo off
rem Double-click this file. It saves the old program's data so it can be brought into the new program.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0export-old-data.ps1"
echo.
pause
