@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_USE_ENV_PROXY="
set "NODE_TLS_REJECT_UNAUTHORIZED="
set "NODE_PATH="
set "NODE_COMPILE_CACHE="
set "NODE_V8_COVERAGE="
set "NODE_REDIRECT_WARNINGS="
set "NODE_DEBUG="
set "NODE_DEBUG_NATIVE="
set "NODE_ICU_DATA="
set "NODE_REPL_HISTORY="
set "NODE_INSPECT_RESUME_ON_START="
set "NODE_CHANNEL_FD="
set "NODE_CHANNEL_SERIALIZATION_MODE="
set "native=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "native=%PROCESSOR_ARCHITEW6432%"
set "arch="
if /i "%native%"=="ARM64" set "arch=arm64"
if /i "%native%"=="AMD64" set "arch=x64"
if not defined arch goto unsupported
set "exe=%~dp0runtime\win-%arch%\node.exe"
if not exist "%exe%" goto missing
if not exist "%~dp0service\server.mjs" goto missing
set "mode=--open"
if /i "%~1"=="--no-open" set "mode=--no-open"
"%exe%" --use-system-ca --no-global-search-paths "%~dp0service\server.mjs" --windows-network "%mode%"
set "result=%ERRORLEVEL%"
if not "%result%"=="0" if "%mode%"=="--open" pause
endlocal & exit /b %result%
:unsupported
echo This app requires Windows x64 or ARM64. You can still open MGX-Auto-0.15.1.html offline.
goto failure
:missing
echo Extract the full ZIP including runtime and service to a private folder before starting.
:failure
if /i not "%~1"=="--no-open" pause
endlocal & exit /b 1
