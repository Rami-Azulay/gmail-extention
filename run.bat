@echo off
REM ---------------------------------------------------------------------------
REM  Orcanos Gmail Extension - local test launcher (Windows)
REM
REM  1. Kills any Chrome that was started by this script (test profile only -
REM     your normal Chrome windows are left alone).
REM  2. Starts Chrome with a dedicated, persistent test profile and the
REM     unpacked extension from .\extension loaded.
REM  3. Opens Gmail + chrome://extensions.
REM
REM  First run: sign in to your Gmail in the window that opens. The profile is
REM  kept in %LOCALAPPDATA%\OrcanosGmailTest, so you stay signed in next time.
REM ---------------------------------------------------------------------------
setlocal

set "EXT_DIR=%~dp0extension"
set "PROFILE_DIR=%LOCALAPPDATA%\OrcanosGmailTest"

REM --- locate chrome.exe ------------------------------------------------------
set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not defined CHROME (
    echo [ERROR] chrome.exe not found. Install Google Chrome or edit CHROME in run.bat.
    pause
    exit /b 1
)

if not exist "%EXT_DIR%\manifest.json" (
    echo [ERROR] Extension not found at "%EXT_DIR%".
    pause
    exit /b 1
)

REM --- kill previous test-profile Chrome processes ----------------------------
echo Stopping previous Orcanos test Chrome instances...
powershell -NoProfile -Command ^
  "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*OrcanosGmailTest*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
timeout /t 2 /nobreak >nul

REM Remove a stale profile lock left by a crashed/killed instance
if exist "%PROFILE_DIR%\SingletonLock" del /f /q "%PROFILE_DIR%\SingletonLock" >nul 2>&1

REM --- launch -----------------------------------------------------------------
for /f "tokens=2 delims=:, " %%v in ('findstr /c:"\"version\"" "%EXT_DIR%\manifest.json"') do set "EXT_VER=%%~v"
echo Launching Chrome with Orcanos extension v%EXT_VER%
echo   Extension: %EXT_DIR%
echo   Profile:   %PROFILE_DIR%

start "" "%CHROME%" ^
  --user-data-dir="%PROFILE_DIR%" ^
  --disable-features=DisableLoadExtensionCommandLineSwitch ^
  --load-extension="%EXT_DIR%" ^
  --no-first-run ^
  --no-default-browser-check ^
  --remote-debugging-port=9222 ^
  "https://mail.google.com/" ^
  "chrome://extensions/"

echo.
echo Chrome started.
echo  - Sign in to Gmail in that window (first run only).
echo  - In the chrome://extensions tab, confirm "Orcanos" is listed and enabled.
echo    If it is NOT listed (newer Chrome blocks --load-extension):
echo      turn on Developer mode ^> Load unpacked ^> select:
echo      %EXT_DIR%
echo    (one time only - it stays loaded in this test profile)
echo  - After code changes: click Reload on the extension, then Ctrl+Shift+R in Gmail,
echo    or just run this script again.
echo  - VS Code "Attach to Chrome" works on port 9222.
echo.
endlocal
