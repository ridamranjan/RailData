@echo off
setlocal
pushd "%~dp0RailData" || exit /b 1
set "PLAYGROUND=http://127.0.0.1:3000/playground"

where node.exe >nul 2>&1 || goto :missing
where npm.cmd >nul 2>&1 || goto :missing

rem Reuse an existing RailData server, including older versions without restart support.
node -e "fetch(process.env.PLAYGROUND,{signal:AbortSignal.timeout(2000),redirect:'error'}).then(async r=>{if(!r.ok || !(await r.text()).includes('API Playground '+String.fromCharCode(183)+' RailData')) process.exitCode=1;}).catch(()=>process.exitCode=1)"
if not errorlevel 1 (
    start "" "%PLAYGROUND%"
    popd
    exit /b 0
)

if not exist "node_modules\cheerio\package.json" (
    call npm.cmd ci --ignore-scripts
    if errorlevel 1 goto :failed
)
call npm.cmd start -- --open
if errorlevel 1 goto :failed
popd
exit /b 0

:missing
echo Install Node.js 22.13 or newer with npm to run RailData.
:failed
popd
pause
exit /b 1
