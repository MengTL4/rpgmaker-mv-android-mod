@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0check.ps1"
pause
