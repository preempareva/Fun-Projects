@echo off
rem Opens the home page with every app. Each app folder also has its own run.cmd.
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & pause & exit /b 1)
node "%~dp0shared\run.mjs" %*
if errorlevel 2 pause
