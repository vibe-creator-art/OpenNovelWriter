@echo off
setlocal EnableExtensions EnableDelayedExpansion

set "ROOT_DIR=%~dp0"
pushd "%ROOT_DIR%" >nul 2>&1
if errorlevel 1 (
    echo.
    echo Error: Could not open the project directory.
    pause
    exit /b 1
)
set "ROOT_DIR=%CD%"
set "WEB_DIR=%ROOT_DIR%\web"
set "BUILD_MARKER=%WEB_DIR%\.next\.open-novel-writer-build-commit"
set "DEPENDENCY_MARKER=%WEB_DIR%\node_modules\.open-novel-writer-dependency-state"
set "DATABASE_MARKER=%WEB_DIR%\node_modules\.open-novel-writer-database-state"
if not defined PORT set "PORT=3000"

rem This file starts without plugins. launcher-plugins.bat starts with them, and calls this file with --with-plugins [list].
set "USE_PLUGINS=0"
set "PLUGIN_LIST="
if not "%~1"=="" (
    if /I not "%~1"=="--with-plugins" (
        echo.
        echo Error: launcher.bat has no options. To start with plugins, run launcher-plugins.bat.
        goto :fail
    )
    set "USE_PLUGINS=1"
)
if "!USE_PLUGINS!"=="1" set "PLUGIN_LIST=%~2"
if not "%~3"=="" (
    echo.
    echo Error: Put quotes around a plugin list name that contains spaces.
    goto :fail
)

where node >nul 2>nul
if errorlevel 1 (
    echo.
    echo Error: Node.js 22.19.0 or newer is required. Install Node.js, then run this launcher again.
    goto :fail
)
for /f "tokens=1,2 delims=." %%A in ('node -p "process.versions.node" 2^>nul') do (
    set "NODE_MAJOR=%%A"
    set "NODE_MINOR=%%B"
)
if not defined NODE_MAJOR (
    echo.
    echo Error: Could not determine the installed Node.js version.
    goto :fail
)
if not defined NODE_MINOR (
    echo.
    echo Error: Could not determine the installed Node.js version.
    goto :fail
)
if !NODE_MAJOR! LSS 22 (
    echo.
    echo Error: Node.js 22.19.0 or newer is required.
    node --version
    goto :fail
)
if !NODE_MAJOR! EQU 22 if !NODE_MINOR! LSS 19 (
    echo.
    echo Error: Node.js 22.19.0 or newer is required.
    node --version
    goto :fail
)
echo.
echo ==^> Using Node.js
echo    Version: 
node --version

if not exist "%WEB_DIR%\package.json" (
    echo.
    echo Error: Missing package manifest: %WEB_DIR%\package.json
    goto :fail
)

set "PACKAGE_MANAGER=npm"
set "LOCK_FILE=%WEB_DIR%\package-lock.json"
set "INSTALL_COMMAND=npm ci"
set "PRISMA_COMMAND=npx prisma"
set "BUILD_COMMAND=npm run build"
set "START_COMMAND=npm run start"

set "USE_BUN=0"
where bun >nul 2>nul
if not errorlevel 1 if exist "%WEB_DIR%\bun.lock" set "USE_BUN=1"

if "!USE_BUN!"=="1" (
    set "PACKAGE_MANAGER=Bun"
    set "LOCK_FILE=%WEB_DIR%\bun.lock"
    set "INSTALL_COMMAND=bun install --frozen-lockfile"
    set "PRISMA_COMMAND=bunx prisma"
    set "BUILD_COMMAND=bun run build"
    set "START_COMMAND=bun run start"
    echo.
    echo ==^> Using Bun because web\bun.lock is present.
    bun --version
) else (
    where npm >nul 2>nul
    if errorlevel 1 (
        echo.
        echo Error: npm is required when Bun with web\bun.lock is unavailable.
        goto :fail
    )
    if not exist "%WEB_DIR%\package-lock.json" (
        echo.
        echo Error: Missing npm lockfile: %WEB_DIR%\package-lock.json
        goto :fail
    )
    echo.
    echo ==^> Using npm.
)

call :check_powershell

set "GIT_REPOSITORY=0"
set "WORKTREE_DIRTY=0"
set "CURRENT_COMMIT="
where git >nul 2>nul
if not errorlevel 1 (
    git -C "%ROOT_DIR%" rev-parse --is-inside-work-tree >nul 2>nul
    if not errorlevel 1 set "GIT_REPOSITORY=1"
)

if "!GIT_REPOSITORY!"=="1" (
    for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-parse HEAD 2^>nul') do set "CURRENT_COMMIT=%%A"
    for /f "delims=" %%A in ('git -C "%ROOT_DIR%" status --porcelain --untracked-files^=no') do set "WORKTREE_DIRTY=1"
    for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-parse --abbrev-ref --symbolic-full-name "@{upstream}" 2^>nul') do set "UPSTREAM=%%A"
    if not defined UPSTREAM (
        echo.
        echo Warning: This Git branch has no upstream remote; skipping the update check.
    ) else (
        git -C "%ROOT_DIR%" fetch --quiet
        if errorlevel 1 (
            echo.
            echo Warning: Could not check for updates. The local version will be started.
        ) else (
            if "!WORKTREE_DIRTY!"=="1" (
                echo.
                echo Warning: Tracked local code changes were found; skipping automatic update to avoid conflicts.
            ) else (
                set "BEHIND=0"
                set "AHEAD=0"
                for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-list --count HEAD..!UPSTREAM!') do set "BEHIND=%%A"
                for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-list --count !UPSTREAM!..HEAD') do set "AHEAD=%%A"
                if !BEHIND! GTR 0 (
                    set "LATEST_SUBJECT="
                    for /f "delims=" %%A in ('git -C "%ROOT_DIR%" log -1 --format^=%%s !UPSTREAM!') do set "LATEST_SUBJECT=%%A"
                    echo.
                    echo ==^> Detected !BEHIND! update^(s^). Latest commit: !LATEST_SUBJECT!
                    if !AHEAD! GTR 0 (
                        echo Warning: Local commits and remote commits have diverged; skipping automatic update.
                    ) else (
                        set "ANSWER="
                        set /p "ANSWER=Update now? [y/N] "
                        if /I "!ANSWER!"=="Y" goto :update
                        if /I "!ANSWER!"=="YES" goto :update
                        echo Update skipped.
                    )
                )
            )
        )
    )
) else (
    where git >nul 2>nul
    if errorlevel 1 (
        echo.
        echo Warning: Git was not found; skipping the update check.
    ) else (
        echo.
        echo Warning: This folder is not a Git checkout; skipping the update check.
    )
)
goto :after_update

:update
echo.
echo ==^> Updating project code...
git -C "%ROOT_DIR%" pull --ff-only
if errorlevel 1 (
    echo Warning: Update failed. The local version will be started without changing files.
) else (
    for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-parse HEAD 2^>nul') do set "CURRENT_COMMIT=%%A"
)

:after_update
set "DEPENDENCY_STATE="
for /f "delims=" %%A in ('node -e "const fs=require('fs'), crypto=require('crypto'); const h=crypto.createHash('sha256').update(process.argv[1]); for (const file of process.argv.slice(2)) h.update('\0').update(fs.readFileSync(file)); console.log(h.digest('hex'))" "!PACKAGE_MANAGER!" "%WEB_DIR%\package.json" "!LOCK_FILE!"') do set "DEPENDENCY_STATE=%%A"
if not defined DEPENDENCY_STATE (
    echo.
    echo Error: Could not determine the dependency state.
    goto :fail
)

set "INSTALLED_DEPENDENCY_STATE="
if exist "%DEPENDENCY_MARKER%" set /p "INSTALLED_DEPENDENCY_STATE="<"%DEPENDENCY_MARKER%"

rem Schema and migrations: an update can add a migration without changing dependencies.
set "DATABASE_STATE="
for /f "delims=" %%A in ('node "%WEB_DIR%\scripts\database-state.cjs"') do set "DATABASE_STATE=%%A"
if not defined DATABASE_STATE (
    echo.
    echo Error: Could not determine the database schema state.
    goto :fail
)

set "INSTALLED_DATABASE_STATE="
if exist "%DATABASE_MARKER%" set /p "INSTALLED_DATABASE_STATE="<"%DATABASE_MARKER%"

set "NEEDS_INSTALL=0"
if not exist "%WEB_DIR%\.env" (
    if not exist "%WEB_DIR%\.env.example" (
        echo.
        echo Error: Missing environment template: %WEB_DIR%\.env.example
        goto :fail
    )
    copy /Y "%WEB_DIR%\.env.example" "%WEB_DIR%\.env" >nul
    if errorlevel 1 (
        echo.
        echo Error: Could not create web\.env.
        goto :fail
    )
    echo.
    echo ==^> Created web\.env from web\.env.example.
    set "NEEDS_INSTALL=1"
)
if not exist "%WEB_DIR%\node_modules" set "NEEDS_INSTALL=1"
if not "!INSTALLED_DEPENDENCY_STATE!"=="!DEPENDENCY_STATE!" set "NEEDS_INSTALL=1"

rem A fresh install also needs a fresh Prisma client, so it always runs the database step.
set "NEEDS_DATABASE=!NEEDS_INSTALL!"
if not "!INSTALLED_DATABASE_STATE!"=="!DATABASE_STATE!" set "NEEDS_DATABASE=1"

cd /d "%WEB_DIR%" || goto :fail
if "!NEEDS_INSTALL!"=="1" (
    echo.
    echo ==^> Installing dependencies with !PACKAGE_MANAGER!...
    call !INSTALL_COMMAND!
    if errorlevel 1 (
        echo Error: Dependency installation failed.
        goto :fail
    )
)

rem better-sqlite3 is built for one major version of Node.js. When that has changed, the install above has no reason to
rem run, and Bun leaves the package as it is even then. A require does not load the module yet, opening a database does.
node -e "new (require('better-sqlite3'))(':memory:')" >nul 2>nul
if errorlevel 1 (
    echo.
    echo ==^> The database module does not work with this version of Node.js. Installing it again...
    call npm rebuild better-sqlite3
    if errorlevel 1 (
        echo Error: The database module could not be installed. Stop OpenNovelWriter if it is running, check the network, then run this launcher again.
        goto :fail
    )
)

if "!NEEDS_DATABASE!"=="1" (
    rem Migrations that move or remove user data, Codex to agent, the connection merge, notes to Markdown, the
    rem removal of AI chat, the removal of scenes, the new prompt template syntax and categories for Story State
    rem facts, back up the database, agent data and skills first; prints the backup folder when it makes one.
    rem Before the AI chat tables are dropped, every chat is also exported as Markdown, with its images, into that
    rem backup; before the Story State facts get categories, every fact is exported as Markdown with the predicate
    rem it had.
    rem One-time migrations for updates from older versions: after March 2027, remove this step, the finish step
    rem below, web\scripts\data-migration.cjs with the scripts it runs, export-ai-chats.cjs and
    rem export-story-fact-predicates.cjs included, and their tests.
    node scripts\data-migration.cjs backup
    if errorlevel 1 (
        echo Error: Could not back up the database before migrating. Nothing was changed.
        goto :fail
    )

    echo.
    echo ==^> Applying database migrations...
    call !PRISMA_COMMAND! migrate deploy
    if errorlevel 1 (
        echo Error: Database migration failed. A backup made before migrating is in backup\.
        goto :fail
    )

    echo.
    echo ==^> Generating Prisma client...
    call !PRISMA_COMMAND! generate
    if errorlevel 1 (
        echo Error: Prisma client generation failed.
        goto :fail
    )

    >"%DATABASE_MARKER%" echo !DATABASE_STATE!
    if errorlevel 1 (
        echo Error: Could not record the database schema state.
        goto :fail
    )
)

rem Recorded last, so a failed migration installs and migrates again on the next start.
if "!NEEDS_INSTALL!"=="1" (
    >"%DEPENDENCY_MARKER%" echo !DEPENDENCY_STATE!
    if errorlevel 1 (
        echo Error: Could not record the installed dependency state.
        goto :fail
    )
)

rem Moves backups an older version left in web\backup\ to backup\, then finishes the data migrations the SQL cannot
rem do alone (Codex to agent, the connection merge, notes to Markdown, skill folders named after their skills, the
rem removal of scenes, the new form of the default chapter titles, stored prompt templates converted to the new
rem template syntax, installed copies of the Story State repair preset given its new name, then the Agent's term
rem files that still have the full id cleared); does nothing once done. One-time, like the backup step above: remove
rem after March 2027.
node scripts\data-migration.cjs finish
if errorlevel 1 (
    echo Error: The data migration failed. A backup made before migrating is in backup\.
    goto :fail
)

rem The copy with the plugins was .plugin-build itself until December 2026, now it is .plugin-build\source. One-time:
rem remove after March 2027, with the script.
if exist "%ROOT_DIR%\.plugin-build\web" node scripts\plugins\remove-old-copy.mjs

rem With plugins, a copy of the source is built and started instead of web\.
if "!USE_PLUGINS!"=="1" (
    node scripts\plugins\launch.mjs "!PACKAGE_MANAGER!" "!PLUGIN_LIST!"
    set "EXIT_CODE=!ERRORLEVEL!"
    goto :server_stopped
)

set "LOCAL_CHANGES=0"
if "!GIT_REPOSITORY!"=="1" call :check_local_changes

set "NEEDS_BUILD=0"
if "!NEEDS_INSTALL!"=="1" set "NEEDS_BUILD=1"
if "!NEEDS_DATABASE!"=="1" set "NEEDS_BUILD=1"
if "!LOCAL_CHANGES!"=="1" set "NEEDS_BUILD=1"
if not exist "%WEB_DIR%\.next\BUILD_ID" set "NEEDS_BUILD=1"
if "!GIT_REPOSITORY!"=="1" (
    set "BUILT_COMMIT="
    if exist "%BUILD_MARKER%" set /p "BUILT_COMMIT="<"%BUILD_MARKER%"
    if not "!BUILT_COMMIT!"=="!CURRENT_COMMIT!" set "NEEDS_BUILD=1"
)

if "!NEEDS_BUILD!"=="1" (
    echo.
    echo ==^> Building OpenNovelWriter with !PACKAGE_MANAGER!...
    call !BUILD_COMMAND!
    if errorlevel 1 (
        echo Error: Build failed.
        goto :fail
    )

    if "!GIT_REPOSITORY!"=="1" (
        rem Once more, for changes that arrived while the build was reading the files.
        call :check_local_changes
        set "BUILT_COMMIT=!CURRENT_COMMIT!"
        rem The commit alone would match again once the changes are undone, and the build with them would go on running.
        if "!LOCAL_CHANGES!"=="1" set "BUILT_COMMIT=!CURRENT_COMMIT! with local changes"
        if not exist "%WEB_DIR%\.next" mkdir "%WEB_DIR%\.next"
        >"%BUILD_MARKER%" echo !BUILT_COMMIT!
    )
)

echo.
echo ==^> Starting OpenNovelWriter at http://localhost:!PORT!
echo Press Ctrl+C to stop the server.
call !START_COMMAND!
set "EXIT_CODE=!ERRORLEVEL!"

:server_stopped
if not "!EXIT_CODE!"=="0" (
    echo.
    echo Error: Server exited with code !EXIT_CODE!.
    goto :fail
)
popd >nul 2>&1
endlocal & exit /b %EXIT_CODE%

:check_powershell
rem Agent sessions run commands with PowerShell on Windows; warn only, like other optional features.
where pwsh.exe >nul 2>nul
if not errorlevel 1 exit /b 0
if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" exit /b 0
where powershell.exe >nul 2>nul
if not errorlevel 1 exit /b 0
if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" exit /b 0
echo.
echo Warning: PowerShell was not found. The editor can start, but Agent sessions cannot run commands.
exit /b 0

:check_local_changes
rem Sets LOCAL_CHANGES unless the source is exactly CURRENT_COMMIT; HEAD can have moved on since that was read.
rem WORKTREE_DIRTY is not enough here: it is about the update, where new files are not in the way, while a build takes
rem them in. They are looked for only in web\, as a build reads nothing else, and not among the images users upload
rem there: those are not source, and .gitignore covers only the PNG files. A start with plugins goes by the same rule,
rem NEW_FILES in web\scripts\plugins\git.mjs.
for /f "delims=" %%A in ('git -C "%ROOT_DIR%" rev-parse HEAD 2^>nul') do if not "%%A"=="!CURRENT_COMMIT!" set "LOCAL_CHANGES=1"
for /f "delims=" %%A in ('git -C "%ROOT_DIR%" status --porcelain --untracked-files^=no') do set "LOCAL_CHANGES=1"
for /f "delims=" %%A in ('git -C "%ROOT_DIR%" ls-files --others --exclude-standard -- web ":(exclude)web/public/uploads"') do set "LOCAL_CHANGES=1"
exit /b 0

:fail
echo.
echo Launcher stopped.
popd >nul 2>&1
pause
endlocal & exit /b 1
