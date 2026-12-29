@echo off
title Record Room
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
if /i "%~1"=="window" goto window
rem Default: the room becomes your desktop wallpaper (no window). Controls are in the tray icon.
start "" wscript.exe "%~dp0wallpaper.vbs"
echo Record Room is now your desktop wallpaper. Show the desktop (Win+D) to see it.
echo Use the record icon in the tray (by the clock) to control it or to quit.
timeout /t 6 >nul
exit /b 0
:window
echo Starting Record Room in a window. Keep this window open (you can minimise it). Close it to stop.
node bridge.mjs --open
