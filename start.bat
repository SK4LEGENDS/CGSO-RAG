@echo off
rem ============================================================
rem  CGSO-RAG 2.0 - start the API and the web app
rem
rem  Usage:  start.bat                  start, then open the app
rem          start.bat --no-browser     start without opening a tab
rem          start.bat --no-pause       never pause (for scripts/CI)
rem
rem  Both services run in their own console windows.
rem  Stop them with stop.bat.
rem ============================================================
setlocal EnableExtensions EnableDelayedExpansion
title CGSO-RAG 2.0 - start
cd /d "%~dp0"

set "ROOT=%~dp0"
set "BACKEND=%ROOT%backend"
set "FRONTEND=%ROOT%frontend"
set "NOBROWSER="
set "NOPAUSE="
set "FAILED="

for %%A in (%*) do (
  if /i "%%~A"=="--no-browser" set "NOBROWSER=1"
  if /i "%%~A"=="--no-pause" set "NOPAUSE=1"
)

echo.
echo   CGSO-RAG 2.0
echo   ============
echo.

rem ---------------------------------------------------------- prerequisites
if not exist "%BACKEND%\.venv\Scripts\python.exe" (
  echo   [x] backend\.venv is missing. Set it up once:
  echo.
  echo       cd backend
  echo       python -m venv .venv
  echo       .venv\Scripts\python -m pip install -r requirements.txt
  echo.
  set "FAILED=1"
  goto :done
)

if not exist "%FRONTEND%\node_modules" (
  echo   [x] frontend\node_modules is missing. Run once:
  echo.
  echo       cd frontend
  echo       npm install
  echo.
  set "FAILED=1"
  goto :done
)

if not exist "%BACKEND%\.env" (
  if exist "%BACKEND%\.env.example" (
    copy /y "%BACKEND%\.env.example" "%BACKEND%\.env" >nul
    echo   [i] created backend\.env from .env.example
  )
)

if not exist "%FRONTEND%\.env.local" (
  if exist "%FRONTEND%\.env.local.example" (
    copy /y "%FRONTEND%\.env.local.example" "%FRONTEND%\.env.local" >nul
    echo   [i] created frontend\.env.local - the UI will call the API on :8000
  )
)

rem ---------------------------------------------------------- ports
call :port_in_use 8000
if not errorlevel 1 (
  echo   [x] port 8000 is already in use. Run stop.bat, then try again.
  set "FAILED=1"
)
call :port_in_use 3000
if not errorlevel 1 (
  echo   [x] port 3000 is already in use. Run stop.bat, then try again.
  set "FAILED=1"
)
if defined FAILED goto :done

rem ---------------------------------------------------------- launch
echo   [1/3] API      http://127.0.0.1:8000
start "CGSO-RAG API" /D "%BACKEND%" cmd /k ".venv\Scripts\python.exe -m uvicorn cgso_rag.api.app:app --host 127.0.0.1 --port 8000"

echo   [2/3] web app  http://localhost:3000
start "CGSO-RAG Web" /D "%FRONTEND%" cmd /k "npm run dev"

echo   [3/3] waiting for both to answer...
call :wait_for "http://127.0.0.1:8000/health" "API" 90
if errorlevel 1 set "FAILED=1"
call :wait_for "http://localhost:3000/login" "web app" 90
if errorlevel 1 set "FAILED=1"

:done
echo.
if defined FAILED (
  echo   Startup failed - check the API / Web console windows for the error.
) else (
  echo   Ready.
  echo     app   http://localhost:3000
  echo     api   http://127.0.0.1:8000/docs
  echo     stop  stop.bat
  if not defined NOBROWSER start "" "http://localhost:3000"
)
echo.

if defined FAILED if not defined NOPAUSE pause
if not defined NOPAUSE if not defined FAILED timeout /t 4 >nul
if defined FAILED exit /b 1
exit /b 0

rem ---------------------------------------------------------- helpers
:port_in_use
netstat -ano | findstr /R /C:"LISTENING" | findstr /C:":%~1 " >nul
exit /b %errorlevel%

:wait_for
where curl >nul 2>nul
if errorlevel 1 (
  rem No curl: give the services a fixed head start instead of polling.
  timeout /t 8 /nobreak >nul
  exit /b 0
)
set /a tries=0
:wait_loop
curl -s -o nul -w "%%{http_code}" %~1 2>nul | findstr /C:"200" >nul
if not errorlevel 1 (
  echo         %~2 is up
  exit /b 0
)
set /a tries+=1
if !tries! GEQ %~3 (
  echo         %~2 did not answer in time
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto :wait_loop
