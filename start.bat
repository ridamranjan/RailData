@echo off
setlocal
pushd "%~dp0RailData" || exit /b 1
where node.exe >nul 2>&1 || goto :missing
where npm.cmd >nul 2>&1 || goto :missing

rem Always launch this checkout. RailData replaces its own previous listener.
call npm.cmd ls --depth=0 --omit=dev >nul 2>&1
if errorlevel 1 (
    call npm.cmd ci --ignore-scripts
    if errorlevel 1 goto :failed
)
call npm.cmd start -- --open --replace-port
if errorlevel 1 goto :failed
popd
exit /b 0

:missing
echo Install Node.js 22.13 or newer with npm to run RailData.
:failed
popd
pause
exit /b 1
