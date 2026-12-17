@echo off
rem Makes plugins: new, dev, save, check. See PLUGINS.md. Starting ONW with plugins is "launcher.bat plugins".
setlocal EnableExtensions

where node >nul 2>nul
if errorlevel 1 (
    echo Error: Node.js 22.19.0 or newer is required. 1>&2
    exit /b 1
)
if not exist "%~dp0web\node_modules\typescript" (
    echo Error: The packages of OpenNovelWriter are not installed yet. Run launcher.bat once first. 1>&2
    exit /b 1
)

node "%~dp0web\scripts\plugins\author.mjs" %*
exit /b %ERRORLEVEL%
