@echo off
rem Starts Project Planner. Double-click this file, or run it from a terminal. Press Ctrl+C to stop.
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & pause & exit /b 1)
node "%~dp0..\shared\run.mjs" 09-project-planner %*
if errorlevel 2 pause
