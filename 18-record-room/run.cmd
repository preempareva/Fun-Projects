@echo off
title Record Room
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
echo Starting Record Room. It shows what Spotify or Apple Music is playing, with the lyrics.
echo Keep this window open (you can minimise it). Close it to stop Record Room.
node bridge.mjs --open
