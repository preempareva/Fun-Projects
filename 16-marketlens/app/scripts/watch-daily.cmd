@echo off
rem The market watcher, once a day after the close. It never trades. Logs: api\.watch-logs\watch.log
rem Scheduled by: powershell -File scripts\watch-schedule.ps1   (remove with: -Remove)
setlocal
set "APP=%~dp0.."
set "UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%UV%" set "UV=uv"
set "LOG=%APP%\api\.watch-logs"
if not exist "%LOG%" mkdir "%LOG%"
echo ==== %DATE% %TIME% >> "%LOG%\watch.log"
cd /d "%APP%"
"%UV%" run --project api python scripts\devdb.py start >> "%LOG%\watch.log" 2>&1
cd /d "%APP%\api"
set "PYTHONPATH=%APP%\api"
"%UV%" run python -m marketlens.watcher >> "%LOG%\watch.log" 2>&1
