@echo off
rem Starts NotchPrompter. Double-click this file, or run it from a terminal. Press Ctrl+C to stop.
rem From a terminal: run.cmd desktop  starts the desktop overlay instead.
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & pause & exit /b 1)
node "%~dp0..\shared\run.mjs" 03-notch-prompter %*
if errorlevel 2 pause
