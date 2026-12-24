@echo off
rem Starts Tripper. Double-click this file, or run it from a terminal. Press Ctrl+C to stop.
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & pause & exit /b 1)
node "%~dp0..\shared\run.mjs" 01-tripper %*
if errorlevel 2 pause
