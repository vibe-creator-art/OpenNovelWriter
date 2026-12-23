#!/usr/bin/env bash
set -u

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
WEB_DIR="$ROOT_DIR/web"
BUILD_MARKER="$WEB_DIR/.next/.open-novel-writer-build-commit"
DEPENDENCY_MARKER="$WEB_DIR/node_modules/.open-novel-writer-dependency-state"
DATABASE_MARKER="$WEB_DIR/node_modules/.open-novel-writer-database-state"
PORT_VALUE="${PORT:-3000}"
# This file starts without plugins. launcher-plugins.sh starts with them, and calls this file with --with-plugins [list].
USE_PLUGINS=0
PLUGIN_LIST=''

info() {
    printf '\n==> %s\n' "$1"
}

warn() {
    printf '\nWarning: %s\n' "$1" >&2
}

fail() {
    printf '\nError: %s\n' "$1" >&2
    exit 1
}

run_in_web() {
    (
        cd "$WEB_DIR" || exit 1
        "$@"
    )
}

require_node() {
    command -v node >/dev/null 2>&1 || fail 'Node.js 22.19.0 or newer is required. Install Node.js, then run this launcher again.'

    local version major minor patch
    version="$(node -p 'process.versions.node' 2>/dev/null || true)"
    IFS='.' read -r major minor patch <<< "$version"
    [[ "$major" =~ ^[0-9]+$ && "$minor" =~ ^[0-9]+$ && "$patch" =~ ^[0-9]+$ ]] || fail 'Could not determine the installed Node.js version.'
    (( major > 22 || (major == 22 && minor >= 19) )) || fail "Node.js 22.19.0 or newer is required; found Node.js $(node --version)."

    info "Using Node.js $(node --version)"
}

confirm_update() {
    local answer=''
    if [[ ! -t 0 ]]; then
        warn 'No interactive terminal is available, so the update was skipped.'
        return 1
    fi

    read -r -p 'Update now? [y/N] ' answer || true
    case "$answer" in
        y|Y|yes|YES|Yes) return 0 ;;
        *) return 1 ;;
    esac
}

# Sets LOCAL_CHANGES unless the source is exactly CURRENT_COMMIT; HEAD can have moved on since that was read.
# WORKTREE_DIRTY is not enough here: it is about the update, where new files are not in the way, while a build takes
# them in. They are looked for only in web/, as a build reads nothing else, and not among the images users upload
# there: those are not source, and .gitignore covers only the PNG files. A start with plugins goes by the same rule,
# NEW_FILES in web/scripts/plugins/git.mjs.
check_local_changes() {
    if [[ "$(git -C "$ROOT_DIR" rev-parse HEAD)" != "$CURRENT_COMMIT" ]] ||
        [[ -n "$(git -C "$ROOT_DIR" status --porcelain --untracked-files=no)" ]] ||
        [[ -n "$(git -C "$ROOT_DIR" ls-files --others --exclude-standard -- web ':(exclude)web/public/uploads')" ]]; then
        LOCAL_CHANGES=1
    fi
}

case "${1:-}" in
    '') ;;
    --with-plugins)
        USE_PLUGINS=1
        PLUGIN_LIST="${2:-}"
        (( $# <= 2 )) || fail 'Put quotes around a plugin list name that contains spaces.'
        ;;
    *) fail 'launcher.sh has no options. To start with plugins, run launcher-plugins.sh.' ;;
esac

require_node
[[ -d "$WEB_DIR" ]] || fail "Missing web directory: $WEB_DIR"
[[ -f "$WEB_DIR/package.json" ]] || fail "Missing package manifest: $WEB_DIR/package.json"

if command -v bun >/dev/null 2>&1 && [[ -f "$WEB_DIR/bun.lock" ]]; then
    PACKAGE_MANAGER='Bun'
    LOCK_FILE="$WEB_DIR/bun.lock"
    INSTALL_COMMAND=(bun install --frozen-lockfile)
    PRISMA_COMMAND=(bunx prisma)
    BUILD_COMMAND=(bun run build)
    START_COMMAND=(bun run start)
    info "Using Bun $(bun --version) because web/bun.lock is present."
else
    command -v npm >/dev/null 2>&1 || fail 'npm is required when Bun with web/bun.lock is unavailable.'
    [[ -f "$WEB_DIR/package-lock.json" ]] || fail "Missing npm lockfile: $WEB_DIR/package-lock.json"
    PACKAGE_MANAGER='npm'
    LOCK_FILE="$WEB_DIR/package-lock.json"
    INSTALL_COMMAND=(npm ci)
    PRISMA_COMMAND=(npx prisma)
    BUILD_COMMAND=(npm run build)
    START_COMMAND=(npm run start)
    info 'Using npm.'
fi

GIT_REPOSITORY=0
WORKTREE_DIRTY=0
CURRENT_COMMIT=''
if command -v git >/dev/null 2>&1 && git -C "$ROOT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    GIT_REPOSITORY=1
    CURRENT_COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD)"
    if [[ -n "$(git -C "$ROOT_DIR" status --porcelain --untracked-files=no)" ]]; then
        WORKTREE_DIRTY=1
    fi
    UPSTREAM="$(git -C "$ROOT_DIR" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || true)"

    if [[ -z "$UPSTREAM" ]]; then
        warn 'This Git branch has no upstream remote; skipping the update check.'
    elif ! git -C "$ROOT_DIR" fetch --quiet; then
        warn 'Could not check for updates. The local version will be started.'
    elif (( WORKTREE_DIRTY )); then
        warn 'Tracked local code changes were found; skipping automatic update to avoid conflicts.'
    else
        BEHIND="$(git -C "$ROOT_DIR" rev-list --count "HEAD..$UPSTREAM")"
        AHEAD="$(git -C "$ROOT_DIR" rev-list --count "$UPSTREAM..HEAD")"
        if [[ "$BEHIND" =~ ^[0-9]+$ ]] && (( BEHIND > 0 )); then
            LATEST_SUBJECT="$(git -C "$ROOT_DIR" log -1 --format=%s "$UPSTREAM")"
            info "Detected $BEHIND update(s). Latest commit: $LATEST_SUBJECT"
            if [[ "$AHEAD" =~ ^[0-9]+$ ]] && (( AHEAD > 0 )); then
                warn 'Local commits and remote commits have diverged; skipping automatic update.'
            elif confirm_update; then
                info 'Updating project code...'
                if ! git -C "$ROOT_DIR" pull --ff-only; then
                    warn 'Update failed. The local version will be started without changing files.'
                else
                    CURRENT_COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD)"
                fi
            else
                info 'Update skipped.'
            fi
        fi
    fi
elif ! command -v git >/dev/null 2>&1; then
    warn 'Git was not found; skipping the update check.'
else
    warn 'This folder is not a Git checkout; skipping the update check.'
fi

DEPENDENCY_STATE="$(node - "$PACKAGE_MANAGER" "$WEB_DIR/package.json" "$LOCK_FILE" <<'NODE'
const crypto = require('crypto')
const fs = require('fs')

const [packageManager, ...files] = process.argv.slice(2)
const hash = crypto.createHash('sha256').update(packageManager)
for (const file of files) {
  hash.update('\0').update(fs.readFileSync(file))
}
process.stdout.write(hash.digest('hex'))
NODE
)" || fail 'Could not determine the dependency state.'

INSTALLED_DEPENDENCY_STATE=''
if [[ -f "$DEPENDENCY_MARKER" ]]; then
    INSTALLED_DEPENDENCY_STATE="$(<"$DEPENDENCY_MARKER")"
fi

# Schema and migrations: an update can add a migration without changing dependencies.
DATABASE_STATE="$(node "$WEB_DIR/scripts/database-state.cjs")" || fail 'Could not determine the database schema state.'
INSTALLED_DATABASE_STATE=''
if [[ -f "$DATABASE_MARKER" ]]; then
    INSTALLED_DATABASE_STATE="$(<"$DATABASE_MARKER")"
fi

NEEDS_INSTALL=0
if [[ ! -f "$WEB_DIR/.env" ]]; then
    [[ -f "$WEB_DIR/.env.example" ]] || fail "Missing environment template: $WEB_DIR/.env.example"
    cp "$WEB_DIR/.env.example" "$WEB_DIR/.env"
    info 'Created web/.env from web/.env.example.'
    NEEDS_INSTALL=1
fi

if [[ ! -d "$WEB_DIR/node_modules" ]] || [[ "$INSTALLED_DEPENDENCY_STATE" != "$DEPENDENCY_STATE" ]]; then
    NEEDS_INSTALL=1
fi

# A fresh install also needs a fresh Prisma client, so it always runs the database step.
NEEDS_DATABASE=$NEEDS_INSTALL
if [[ "$INSTALLED_DATABASE_STATE" != "$DATABASE_STATE" ]]; then
    NEEDS_DATABASE=1
fi

if (( NEEDS_INSTALL )); then
    info "Installing dependencies with $PACKAGE_MANAGER..."
    run_in_web "${INSTALL_COMMAND[@]}" || fail 'Dependency installation failed.'
fi

# better-sqlite3 is built for one major version of Node.js. When that has changed, the install above has no reason to
# run, and Bun leaves the package as it is even then. A require does not load the module yet, opening a database does.
if ! run_in_web node -e "new (require('better-sqlite3'))(':memory:')" >/dev/null 2>&1; then
    info "The database module does not work with Node.js $(node --version). Installing it again..."
    run_in_web npm rebuild better-sqlite3 ||
        fail 'The database module could not be installed. Stop OpenNovelWriter if it is running, check the network, then run this launcher again.'
fi

if (( NEEDS_DATABASE )); then
    # Migrations that move or remove user data (Codex -> agent, connection merge, notes to Markdown, the removal
    # of AI chat, the removal of scenes, the new prompt template syntax, categories for Story State facts) back up
    # the database, agent data and skills first; prints the backup folder when it makes one. Before the AI chat
    # tables are dropped, every chat is also exported as Markdown, with its images, into that backup; before the
    # Story State facts get categories, every fact is exported as Markdown with the predicate it had.
    # One-time migrations for updates from older versions: after March 2027, remove this step, the finish step
    # below, web/scripts/data-migration.cjs with the scripts it runs (export-ai-chats.cjs and
    # export-story-fact-predicates.cjs included) and their tests.
    run_in_web node scripts/data-migration.cjs backup || fail 'Could not back up the database before migrating. Nothing was changed.'

    info 'Applying database migrations...'
    run_in_web "${PRISMA_COMMAND[@]}" migrate deploy || fail 'Database migration failed. A backup made before migrating is in backup/.'

    info 'Generating Prisma client...'
    run_in_web "${PRISMA_COMMAND[@]}" generate || fail 'Prisma client generation failed.'

    printf '%s\n' "$DATABASE_STATE" > "$DATABASE_MARKER" || fail 'Could not record the database schema state.'
fi

# Recorded last, so a failed migration installs and migrates again on the next start.
if (( NEEDS_INSTALL )); then
    printf '%s\n' "$DEPENDENCY_STATE" > "$DEPENDENCY_MARKER" || fail 'Could not record the installed dependency state.'
fi

# Moves backups an older version left in web/backup/ to backup/, then finishes the data migrations the SQL cannot
# do alone (Codex -> agent, the connection merge, notes to Markdown, skill folders named after their skills, the
# removal of scenes, the new form of the default chapter titles, stored prompt templates converted to the new
# template syntax, listing the ones left for their owners, installed copies of the Story State repair preset given
# its new name, then the Agent's term files that still have the full id cleared); does nothing once done. One-time,
# like the backup step above: remove after March 2027.
run_in_web node scripts/data-migration.cjs finish || fail 'The data migration failed. A backup made before migrating is in backup/.'

# The copy with the plugins was .plugin-build itself until December 2026, now it is .plugin-build/source. One-time:
# remove after March 2027, with the script.
if [[ -d "$ROOT_DIR/.plugin-build/web" ]]; then
    run_in_web node scripts/plugins/remove-old-copy.mjs
fi

# With plugins, a copy of the source is built and started instead of web/.
if (( USE_PLUGINS )); then
    cd "$WEB_DIR" || exit 1
    exec node scripts/plugins/launch.mjs "$PACKAGE_MANAGER" "$PLUGIN_LIST"
fi

LOCAL_CHANGES=0
if (( GIT_REPOSITORY )); then
    check_local_changes
fi

NEEDS_BUILD=0
if (( NEEDS_INSTALL || NEEDS_DATABASE || LOCAL_CHANGES )) || [[ ! -f "$WEB_DIR/.next/BUILD_ID" ]]; then
    NEEDS_BUILD=1
elif (( GIT_REPOSITORY )); then
    BUILT_COMMIT=''
    if [[ -f "$BUILD_MARKER" ]]; then
        BUILT_COMMIT="$(<"$BUILD_MARKER")"
    fi
    if [[ "$BUILT_COMMIT" != "$CURRENT_COMMIT" ]]; then
        NEEDS_BUILD=1
    fi
fi

if (( NEEDS_BUILD )); then
    info "Building OpenNovelWriter with $PACKAGE_MANAGER..."
    run_in_web "${BUILD_COMMAND[@]}" || fail 'Build failed.'

    if (( GIT_REPOSITORY )); then
        # Once more, for changes that arrived while the build was reading the files.
        check_local_changes
        BUILT_COMMIT="$CURRENT_COMMIT"
        # The commit alone would match again once the changes are undone, and the build with them would go on running.
        if (( LOCAL_CHANGES )); then
            BUILT_COMMIT+=' with local changes'
        fi
        mkdir -p "$WEB_DIR/.next"
        printf '%s\n' "$BUILT_COMMIT" > "$BUILD_MARKER"
    fi
fi

info "Starting OpenNovelWriter at http://localhost:$PORT_VALUE"
info 'Press Ctrl+C to stop the server.'
cd "$WEB_DIR" || exit 1
exec "${START_COMMAND[@]}"
