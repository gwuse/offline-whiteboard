@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel%==0 (
  echo Starting offline-whiteboard studio on http://127.0.0.1:8080/ ...
  node "%~dp0bin\whiteboard.mjs" serve --port 8080 --open
) else (
  echo Node.js not found, opening index.html directly...
  start "" "%~dp0index.html"
)
