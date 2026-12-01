@echo off

:: Read version from package.json (single source of truth)
for /f "tokens=2 delims=:, " %%a in ('findstr /C:"\"version\"" package.json') do set APP_VER=%%~a
if "%APP_VER%"=="" set APP_VER=unknown
title Get Music From Suno v%APP_VER%

echo.
echo  ==========================================
echo    Get Music From Suno v%APP_VER%
echo  ==========================================
echo.

:: ========== Check Node.js ==========
where node >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Node.js is not installed!
    echo          Download from: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node --version') do set NODE_VER=%%v
echo  [OK] Node.js: %NODE_VER%

:: ========== Check npm ==========
where npm >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] npm is not installed!
    echo          Reinstall Node.js from: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('npm --version') do set NPM_VER=%%v
echo  [OK] npm: v%NPM_VER%

:: ========== Create done/ folder ==========
if not exist "done" (
    mkdir done
    echo  [OK] Created done/ folder
) else (
    echo  [OK] done/ folder exists
)

:: ========== Check .env file ==========
if not exist ".env" (
    echo.
    echo  [WARN] .env file not found! Creating template...
    echo.
    (
        echo SUNO_API_KEY=your_api_key_here
        echo SUNO_API_BASE=https://api.sunoapi.org/api/v1
        echo PORT=3000
    ) > .env
    echo  [OK] Template .env created.
    echo  [!!] Edit .env and set your SUNO_API_KEY before running!
    echo.
    notepad .env
    pause
    exit /b 1
)

:: ========== Validate API Key ==========
findstr /C:"your_api_key_here" .env >nul 2>&1
if %errorlevel% equ 0 (
    echo.
    echo  [ERROR] API key is not configured!
    echo          Edit .env and replace 'your_api_key_here' with your actual key.
    echo          Get your key at: https://sunoapi.org/api-key
    echo.
    notepad .env
    pause
    exit /b 1
)

echo  [OK] .env configured

:: ========== Install dependencies ==========
if not exist "node_modules" (
    echo.
    echo  [..] Installing dependencies...
    call npm install
    if %errorlevel% neq 0 (
        echo  [ERROR] Failed to install dependencies!
        pause
        exit /b 1
    )
    echo  [OK] Dependencies installed
) else (
    call npm ls express --depth=0 >nul 2>&1
    if %errorlevel% neq 0 (
        echo  [..] Missing packages detected, installing...
        call npm install
    )
    echo  [OK] Dependencies verified
)

:: ========== Read PORT from .env (default 3000) ==========
set APP_PORT=3000
for /f "usebackq tokens=1,* delims==" %%a in (".env") do (
    if /i "%%a"=="PORT" set APP_PORT=%%b
)
set APP_PORT=%APP_PORT: =%
if "%APP_PORT%"=="" set APP_PORT=3000

:: ========== Free configured port (only PID listening on it) ==========
echo  [..] Checking port %APP_PORT%...
set PORT_KILLED=0
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /R /C:":%APP_PORT% .*LISTENING"') do (
    if not "%%p"=="0" (
        echo  [!!] Port %APP_PORT% is busy (PID: %%p^), stopping it...
        taskkill /f /pid %%p >nul 2>&1
        set PORT_KILLED=1
    )
)
echo  [OK] Port %APP_PORT% is free

:: ========== Start Server ==========
echo.
echo  [>>] Starting server on http://localhost:%APP_PORT% ...
echo  ------------------------------------------
echo.

:: Open browser after 3 seconds (in background)
start /b cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:%APP_PORT%"

:: Run server (keeps window open)
node server.js

:: If server exits unexpectedly, don't close the window
echo.
echo  [!!] Server stopped.
pause
