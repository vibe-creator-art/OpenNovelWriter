@echo off
rem Starts OpenNovelWriter with plugins: opens the plugin page first, or starts the saved list whose name is given.
rem The update, the packages and the database are the same as without plugins, so launcher.bat does the work.
rem exit stays on the line of call: an update can replace this file meanwhile, and cmd would go on reading the new one.
call "%~dp0launcher.bat" --with-plugins %* & exit /b
