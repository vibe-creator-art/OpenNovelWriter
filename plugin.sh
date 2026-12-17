#!/usr/bin/env bash
# Makes plugins: new, dev, save, check. See PLUGINS.md. Starting ONW with plugins is `launcher.sh plugins`.
set -u

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

fail() {
    printf '\nError: %s\n' "$1" >&2
    exit 1
}

command -v node >/dev/null 2>&1 || fail 'Node.js 22.19.0 or newer is required.'
[[ -d "$ROOT_DIR/web/node_modules/typescript" ]] || fail 'The packages of OpenNovelWriter are not installed yet. Run the launcher once first: bash launcher.sh'

exec node "$ROOT_DIR/web/scripts/plugins/author.mjs" "$@"
