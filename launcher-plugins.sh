#!/usr/bin/env bash
# Starts OpenNovelWriter with plugins: opens the plugin page first, or starts the saved list whose name is given.
# The update, the packages and the database are the same as without plugins, so launcher.sh does the work.
exec bash "$(dirname -- "${BASH_SOURCE[0]}")/launcher.sh" --with-plugins "$@"
