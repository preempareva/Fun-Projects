@echo off
rem Starts OpsPilot. Double-click this file, or run it from a terminal. Press Ctrl+C to stop.
rem Asks: 1 = quick demo in the browser, 2 = full app (database, API, web).
rem From a terminal: run.cmd demo  or  run.cmd app
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & pause & exit /b 1)
node "%~dp0..\shared\run.mjs" 15-opspilot %*
if errorlevel 2 pause
