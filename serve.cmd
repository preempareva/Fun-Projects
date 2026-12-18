@echo off
rem Serves this folder at http://localhost:8080 (Python, or Node as a fallback).
cd /d "%~dp0"
where python >nul 2>nul && (start "" http://localhost:8080 & python -m http.server 8080 & goto :eof)
where npx >nul 2>nul && (start "" http://localhost:8080 & npx --yes http-server -p 8080 -c-1 & goto :eof)
echo Install Python or Node.js first.
pause
