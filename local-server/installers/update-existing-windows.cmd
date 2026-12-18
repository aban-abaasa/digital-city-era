@echo off
setlocal

if not exist "%~dp0update-existing.js" (
  echo The updater files are incomplete. Extract the updater ZIP first, then run this file.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required. Install it, then run this updater again.
  pause
  exit /b 1
)

node "%~dp0update-existing.js"
set "UPDATE_EXIT=%ERRORLEVEL%"
if not "%UPDATE_EXIT%"=="0" (
  echo.
  echo Safe update stopped with exit code %UPDATE_EXIT%.
)
pause
exit /b %UPDATE_EXIT%
