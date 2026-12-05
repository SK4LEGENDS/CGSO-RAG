@echo off
rem ============================================================
rem  CGSO-RAG 2.0 - stop everything start.bat launched
rem
rem  Kills whatever listens on 8000 / 3000 and any leftover
rem  Node process for this frontend (next dev keeps children).
rem ============================================================
setlocal EnableExtensions EnableDelayedExpansion
title CGSO-RAG 2.0 - stop

echo.
echo   Stopping CGSO-RAG...
echo.

set "FOUND="
call :kill_port 8000
call :kill_port 3000
call :kill_frontend

if not defined FOUND (
  echo   nothing was listening on 8000 or 3000
) else (
  echo.
  echo   Stopped.
)
echo.
timeout /t 3 >nul
exit /b 0

rem ---------------------------------------------------------- helpers
:kill_port
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /C:"LISTENING" ^| findstr /C:":%~1 "') do (
  echo   port %~1  stopping PID %%P
  taskkill /PID %%P /T /F >nul 2>nul
  set "FOUND=1"
)
exit /b 0

:kill_frontend
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*\Dev\frontend*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul
exit /b 0
