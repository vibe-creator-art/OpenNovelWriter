#!/usr/bin/env node
/**
 * `plugin.sh`: makes plugins by editing ONW's source in a copy, .plugin-dev/<id>, instead of writing patches.
 *
 *   new <id>     an empty plugin in plugins/<id> and its copy of the source
 *   dev <id>     the development server of that copy; makes or renews the copy first
 *   save <id>    the changes in the copy, written to plugins/<id> as changes.patch and files/
 *   check <id>   puts the plugin on the current source and builds it, without starting
 *
 * A copy runs on a database, data folder and uploads of its own in .plugin-dev/.data/<id>, never on the user's.
 * plugin-examples/<name> in place of an id works on a bundled example.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { analyzePlugin, createAnalyzer, mergeVersions, parsePatch, splitHunks, applySection } from './analyze.mjs'
import { prepareCopy, RECORD_FILE, removeCopy, writeFiles } from './copy.mjs'
import { checkPluginDependencies, installDependencies, mergeDependencies, readCorePackages } from './dependencies.mjs'
import { git, listSnapshotFiles, PluginError, readBlob, readSnapshotFile, requireGitRepository, takeSnapshot, toRepoPath, tryGit } from './git.mjs'
import { createPlanner } from './plan.mjs'
import { describeProblem } from './problems.mjs'
import { findFreePort, spawnTool } from './processes.mjs'
import { buildCopy, BuildError } from './runner.mjs'
import { EXAMPLES_DIR, FILES_DIR, forbiddenPathReason, isPluginId, MANIFEST_FILE, PATCH_FILE, readPlugin, repoPaths, ROOT_DIR } from './store.mjs'

const TOOL = process.platform === 'win32' ? 'plugin.bat' : 'bash plugin.sh'
const USAGE = `Usage:
  ${TOOL} new <id>     make a plugin and a copy of the source to write it in
  ${TOOL} dev <id>     run that copy with a database of its own
  ${TOOL} save <id>    save the changes in the copy as the plugin
  ${TOOL} check <id>   build the plugin on the current version, without starting

An id has lower-case letters, digits and hyphens. PLUGINS.md explains how plugins work.`

const FIRST_DEV_PORT = 3200
/** Not part of a plugin: what the copy holds besides the source. */
const NOT_SOURCE = [':(exclude)node_modules', ':(exclude)web/node_modules', ':(exclude)deps', `:(exclude)${RECORD_FILE}`, ':(exclude,glob)web/.env*']

const paths = repoPaths(ROOT_DIR)
const info = (message) => console.log(`\n==> ${message}`)
const warn = (message) => console.error(`\nWarning: ${message}`)
const shown = (file) => toRepoPath(path.relative(ROOT_DIR, file))

/** Where a plugin and its working files are. */
function locatePlugin(argument) {
    const value = toRepoPath(argument ?? '').replace(/\/$/, '')
    const example = value.startsWith(`${EXAMPLES_DIR}/`)
    const id = example ? value.slice(EXAMPLES_DIR.length + 1) : value.replace(/^plugins\//, '')
    if (!isPluginId(id)) throw new PluginError(`${argument ? `"${argument}" is not a plugin id.` : 'Which plugin?'}\n\n${USAGE}`)
    const data = path.join(paths.devCopies, '.data', id)
    return {
        id,
        example,
        argument: example ? value : id,
        dir: path.join(example ? paths.examples : paths.plugins, id),
        copyDir: path.join(paths.devCopies, id),
        data,
        stateFile: path.join(data, 'copy.json'),
    }
}

function requirePlugin(place) {
    if (fs.existsSync(path.join(place.dir, MANIFEST_FILE))) return
    if (!place.example && fs.existsSync(path.join(paths.examples, place.id))) {
        throw new PluginError(`${place.id} is a bundled example. Copy ${EXAMPLES_DIR}/${place.id} to plugins/ and work on the copy.`)
    }
    throw new PluginError(`There is no plugin at ${shown(place.dir)}. Make one with: ${TOOL} new ${place.id}`)
}

function packageManager() {
    if (!fs.existsSync(path.join(paths.web, 'bun.lock'))) return 'npm'
    const folders = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)
    return folders.some((folder) => ['bun', 'bun.exe', 'bun.cmd'].some((name) => fs.existsSync(path.join(folder, name)))) ? 'Bun' : 'npm'
}

// ---- the copy ----

const readState = (place) => (fs.existsSync(place.stateFile) && fs.existsSync(place.copyDir) ? JSON.parse(fs.readFileSync(place.stateFile, 'utf8')) : null)

/** The changes in the copy since it was made, committed there or not: { edited, added } as repository paths. */
async function listChanges(place, state) {
    const list = (text) => text.split('\0').filter(Boolean)
    const tracked = list(await git(place.copyDir, ['diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', state.commit, '--', '.', ...NOT_SOURCE]))
    const edited = []
    const added = []
    for (let index = 0; index < tracked.length; index += 2) (tracked[index] === 'A' ? added : edited).push(tracked[index + 1])
    added.push(...list(await git(place.copyDir, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.', ...NOT_SOURCE])))
    return { edited, added: [...new Set(added)].sort() }
}

const isText = (content) => !content.subarray(0, 8000).includes(0)
const readAdded = (place, file) => {
    const content = fs.readFileSync(path.join(place.copyDir, file))
    return isText(content) && content.includes('\r\n') ? Buffer.from(content.toString('utf8').replaceAll('\r\n', '\n')) : content
}

async function collectPlugin(place, state) {
    const { edited, added } = await listChanges(place, state)
    const patch = edited.length === 0 ? Buffer.alloc(0)
        : (await tryGit(place.copyDir, ['diff', '--binary', '--full-index', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', state.commit, '--', ...edited])).stdout
    return { edited, added: new Map(added.map((file) => [file, readAdded(place, file)])), patch }
}

/** A mark for "this is what was saved", so a copy with unsaved work is never replaced. */
function fingerprint({ patch, added }) {
    const hash = crypto.createHash('sha256').update(patch)
    for (const [file, content] of [...added].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update('\0').update(file).update('\0').update(content)
    return hash.digest('hex')
}

/**
 * The plugin laid on the snapshot for further work. Where both changed, the file gets conflict markers; a part of
 * the patch that has no place at all goes into <file>.rej. Returns the files to look at.
 */
async function layPlugin(place, snapshot, tracked) {
    const plugin = readPlugin(place.dir)
    const files = new Map()
    const conflicts = []
    for (const section of parsePatch(plugin.patch)) {
        const { file } = section
        const current = tracked.has(file) ? await readSnapshotFile(ROOT_DIR, snapshot, file) : null
        const old = section.oldId ? await readBlob(ROOT_DIR, section.oldId) : null
        const theirs = old && await applySection(section, old)
        const rejected = []
        if (theirs?.ok && current?.equals(old)) {
            files.set(file, { content: theirs.content })
        } else if (theirs?.ok && theirs.content && current && isText(current) && isText(theirs.content)) {
            const merged = await mergeVersions(current, old, theirs.content, ['current version', 'version the plugin was made from', 'plugin'])
            files.set(file, { content: Buffer.from(merged.text) })
            if (!merged.clean) conflicts.push(file)
        } else {
            let content = current
            for (const hunk of section.mode === 'edit' ? splitHunks(section) : [section]) {
                const applied = await applySection(hunk, content)
                if (applied.ok) content = applied.content
                else rejected.push(Buffer.from(hunk.text, 'latin1'))
            }
            if (content !== current) files.set(file, { content })
        }
        if (rejected.length > 0) {
            files.set(`${file}.rej`, { content: Buffer.concat(rejected) })
            conflicts.push(`${file}.rej`)
        }
    }
    for (const [file, content] of plugin.added) {
        if (!tracked.has(file)) {
            files.set(file, { content })
            continue
        }
        const current = await readSnapshotFile(ROOT_DIR, snapshot, file)
        if (isText(current) && isText(content)) files.set(file, { content: Buffer.from((await mergeVersions(current, '', content, ['current version', 'nothing', 'plugin'])).text) })
        else files.set(`${file}.rej`, { content })
        conflicts.push(isText(current) && isText(content) ? file : `${file}.rej`)
    }
    const outside = [...files.keys()].filter((file) => forbiddenPathReason(file) === 'outside')
    if (outside.length > 0) throw new PluginError(`The plugin has files outside the source: ${outside.join(', ')}`)
    writeFiles(place.copyDir, files, { tracked })
    return conflicts
}

/** Settings of the copy: everything of its own. Also written to web/.env, for commands run in the copy by hand. */
function devEnvironment(place) {
    const secretFile = path.join(place.data, 'secret')
    fs.mkdirSync(path.join(place.data, 'uploads'), { recursive: true })
    if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(24).toString('hex'), { mode: 0o600 })
    const env = {
        DATABASE_URL: `file:${toRepoPath(path.join(place.data, 'onw.db'))}`,
        OPENNOVELWRITER_DATA_DIR: path.join(place.data, 'app'),
        ONW_UPLOADS_DIR: path.join(place.data, 'uploads'),
        ONW_BUILD_ROOT: ROOT_DIR,
        JWT_SECRET: fs.readFileSync(secretFile, 'utf8'),
        ALLOW_REGISTER: 'true',
        NEXT_PUBLIC_ALLOW_REGISTER: 'true',
        SITE_BASIC_AUTH_ENABLED: 'false',
        PRESET_AUTHORING: 'false',
        NEXT_PUBLIC_PRESET_AUTHORING: 'false',
    }
    fs.writeFileSync(path.join(place.copyDir, 'web', '.env'), `${Object.entries(env).map(([name, value]) => `${name}='${value}'`).join('\n')}\n`)
    return env
}

/** Makes the copy, or brings it to the current source with the saved plugin on it. Returns the conflicts. */
async function renewCopy(place) {
    const snapshot = await takeSnapshot(ROOT_DIR)
    const tracked = await listSnapshotFiles(ROOT_DIR, snapshot)
    info(`Preparing ${shown(place.copyDir)} from the current source (${snapshot.head.slice(0, 7)}${snapshot.dirty ? ' with local changes' : ''})...`)
    fs.mkdirSync(place.data, { recursive: true })
    fs.rmSync(place.stateFile, { force: true })
    await prepareCopy(ROOT_DIR, place.copyDir, snapshot)
    const conflicts = await layPlugin(place, snapshot, tracked)
    const state = { head: snapshot.head, commit: snapshot.commit, tree: snapshot.tree }
    // With conflicts the copy is ahead of the plugin until it is saved.
    state.saved = conflicts.length > 0 ? null : fingerprint(await collectPlugin(place, state))
    fs.writeFileSync(place.stateFile, JSON.stringify(state))
    devEnvironment(place)
    return conflicts
}

const CONFLICT_MARKER = /^(?:<{7} |>{7} )/m
const hasConflictMarkers = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true && CONFLICT_MARKER.test(fs.readFileSync(file, 'latin1'))

async function listUnresolved(place, state) {
    const { edited, added } = await listChanges(place, state)
    return [...edited, ...added].filter((file) => file.endsWith('.rej') || hasConflictMarkers(path.join(place.copyDir, file)))
}

function reportConflicts(place, conflicts) {
    console.log(`\nThe plugin and the current version change the same places. Resolve them in ${shown(place.copyDir)}:`)
    for (const file of conflicts) console.log(`  ${file}${file.endsWith('.rej') ? '   (this part of the plugin has no place any more: put it in by hand, then delete this file)' : ''}`)
    console.log(`\nThen save the plugin and check it:\n  ${TOOL} save ${place.argument}\n  ${TOOL} check ${place.argument}`)
}

// ---- commands ----

async function commandNew(place) {
    if (fs.existsSync(place.dir)) throw new PluginError(`${shown(place.dir)} exists already. To go on with it: ${TOOL} dev ${place.argument}`)
    if (!place.example && fs.existsSync(path.join(paths.examples, place.id))) throw new PluginError(`${place.id} is the id of a bundled example. Choose another one.`)
    if (fs.existsSync(place.copyDir)) throw new PluginError(`${shown(place.copyDir)} is left from an earlier plugin with this id. Delete that folder if you do not need it any more, or choose another id.`)
    const head = (await git(ROOT_DIR, ['rev-parse', 'HEAD'])).trim()
    fs.mkdirSync(place.dir, { recursive: true })
    fs.writeFileSync(path.join(place.dir, MANIFEST_FILE), `${JSON.stringify({ name: place.id, version: '0.1.0', author: '', description: '', ...(place.example ? {} : { base: head }), dependencies: {} }, null, 2)}\n`)
    await renewCopy(place)
    console.log(`
The plugin is ${shown(place.dir)}. Next:
  1. Fill in name and description in ${shown(path.join(place.dir, MANIFEST_FILE))}.
  2. Change the source in ${shown(place.copyDir)}/web. New code goes in web/src/plugins/${place.id}/.
  3. ${TOOL} dev ${place.argument}     to try it
  4. ${TOOL} save ${place.argument}    to save it, then check it with: ${TOOL} check ${place.argument}
PLUGINS.md has the rules and an example.`)
}

async function commandDev(place) {
    requirePlugin(place)
    const state = readState(place)
    const current = await takeSnapshot(ROOT_DIR)
    if (!state) {
        const conflicts = await renewCopy(place)
        if (conflicts.length > 0) return reportConflicts(place, conflicts)
    } else if (state.tree !== current.tree) {
        const unsaved = state.saved !== fingerprint(await collectPlugin(place, state))
        if (unsaved) {
            warn(`ONW has changed since this copy was made, but the copy has changes that are not saved, so it stays on the older version. Run "${TOOL} save ${place.argument}", then dev again, to move it.`)
        } else {
            const conflicts = await renewCopy(place)
            if (conflicts.length > 0) return reportConflicts(place, conflicts)
        }
    }
    const unresolved = await listUnresolved(place, readState(place))
    if (unresolved.length > 0) return reportConflicts(place, unresolved)

    const plugin = readPlugin(place.dir)
    const core = readCorePackages(paths.web)
    const problems = checkPluginDependencies(plugin, core)
    if (problems.length > 0) throw new PluginError(problems.map(describeProblem).join('\n'))
    const { packages } = mergeDependencies([plugin], core)
    if (Object.keys(packages).length > 0) info("Installing the plugin's npm packages...")
    await installDependencies(place.copyDir, packages, (line) => line.trim() && console.log(line))

    const port = process.env.PORT ? Number(process.env.PORT) : await findFreePort(FIRST_DEV_PORT)
    const env = { ...process.env, ...devEnvironment(place), PORT: String(port) }
    info(`Starting the development server at http://localhost:${port}`)
    console.log(`It has its own empty database: register an account there first.\nEdit the source in ${shown(place.copyDir)}; the page follows. Press Ctrl+C to stop.`)
    const child = spawnTool(packageManager() === 'Bun' ? 'bun' : 'npm', ['run', 'dev'], { cwd: path.join(place.copyDir, 'web'), env, stdio: 'inherit' })
    process.on('SIGINT', () => {})
    for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
    process.exitCode = await new Promise((resolve, reject) => {
        child.on('error', reject)
        child.on('exit', (code, signal) => resolve(signal === 'SIGINT' || code === 130 ? 0 : code ?? 1))
    })
}

async function commandSave(place) {
    requirePlugin(place)
    const state = readState(place)
    if (!state) throw new PluginError(`There is no copy of the source for ${place.id} yet. Make it with: ${TOOL} dev ${place.argument}`)
    const { edited, added, patch } = await collectPlugin(place, state)

    const errors = []
    for (const file of [...edited, ...added.keys()]) {
        const reason = forbiddenPathReason(file)
        const full = path.join(place.copyDir, file)
        const stat = fs.lstatSync(full, { throwIfNoEntry: false })
        if (reason) errors.push(describeProblem({ kind: 'forbidden', file, reason }))
        else if (file.endsWith('.rej')) errors.push(`${file}: put this part of the plugin in by hand, then delete the file`)
        else if (stat?.isSymbolicLink()) errors.push(describeProblem({ kind: 'forbidden', file, reason: 'link' }))
        else if (hasConflictMarkers(full)) errors.push(`${file}: there are conflict markers left`)
    }
    try {
        parsePatch(patch)
    } catch (error) {
        errors.push(`The patch ${error.message}`)
    }
    if (errors.length > 0) throw new PluginError(`Not saved:\n${errors.map((error) => `  - ${error}`).join('\n')}`)

    // Written beside the old files first, so a failure here cannot leave half a plugin.
    const fresh = path.join(place.dir, '.saving')
    fs.rmSync(fresh, { recursive: true, force: true })
    fs.mkdirSync(fresh, { recursive: true })
    for (const [file, content] of added) {
        const target = path.join(fresh, FILES_DIR, file)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, content)
    }
    if (patch.length > 0) fs.writeFileSync(path.join(fresh, PATCH_FILE), patch)
    for (const name of [FILES_DIR, PATCH_FILE]) {
        fs.rmSync(path.join(place.dir, name), { recursive: true, force: true })
        if (fs.existsSync(path.join(fresh, name))) fs.renameSync(path.join(fresh, name), path.join(place.dir, name))
    }
    fs.rmSync(fresh, { recursive: true, force: true })
    const manifestFile = path.join(place.dir, MANIFEST_FILE)
    let manifest
    try {
        manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
    } catch (error) {
        throw new PluginError(`The changes are saved, but ${shown(manifestFile)} cannot be read: ${error.message}`)
    }
    // An example is part of ONW and always fits it, so it names no version.
    if (!place.example) manifest.base = state.head
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
    fs.writeFileSync(place.stateFile, JSON.stringify({ ...state, saved: fingerprint({ patch, added }) }))

    info(`Saved ${shown(place.dir)}: ${edited.length} changed file(s), ${added.size} new file(s).`)
    for (const note of await saveNotes(place, state, { edited, added, patch })) console.log(`  Note: ${note}`)
    if (edited.length + added.size === 0) return console.log('  The copy has no changes yet, so the plugin does nothing.')

    const snapshot = await takeSnapshot(ROOT_DIR)
    if (snapshot.tree !== state.tree) {
        const files = await listSnapshotFiles(ROOT_DIR, snapshot)
        const { problems } = await analyzePlugin({ root: ROOT_DIR, snapshot, files }, readPlugin(place.dir))
        console.log(problems.length > 0
            ? `  ONW has changed since, and the plugin does not fit the current version. Run: ${TOOL} dev ${place.argument}`
            : '  ONW has changed since; the plugin still fits the current version.')
    }
}

/** Things that work but make a plugin break or clash sooner than it has to. */
async function saveNotes(place, state, { edited, patch }) {
    const notes = []
    const removedImport = parsePatch(patch).filter(({ text }) => /^-import\b/m.test(text))
    for (const { file } of removedImport) notes.push(`${file} changes an import line that is there already. A line of its own for your imports does not clash with other plugins.`)
    for (const file of edited.filter((name) => /^web\/src\/(?:.*\/)?messages\/(?:zh|en)\.json$/.test(name))) notes.push(`${file} changes with almost every update. Keep the plugin's texts in its own files.`)
    const ignored = (await git(place.copyDir, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', 'web/src', ':(exclude)web/src/generated'])).split('\0').filter(Boolean)
    for (const file of ignored) notes.push(`${file} is left out: .gitignore excludes it.`)
    return notes
}

async function commandCheck(place) {
    const dir = fs.existsSync(place.dir) || place.example ? place.dir : path.join(paths.examples, place.id)
    if (!fs.existsSync(path.join(dir, MANIFEST_FILE))) requirePlugin(place)
    const manager = packageManager()
    const snapshot = await takeSnapshot(ROOT_DIR)
    const [analysis] = await createAnalyzer(ROOT_DIR)(snapshot, [readPlugin(dir)])
    const core = readCorePackages(paths.web)
    const problems = [...analysis.problems, ...checkPluginDependencies(analysis.plugin, core)]
    if (problems.length > 0) throw new PluginError(`${place.id} does not fit the current version:\n${problems.map((problem) => `  - ${describeProblem(problem)}`).join('\n')}\n\nTo repair it: ${TOOL} dev ${place.argument}`)

    const planner = createPlanner(ROOT_DIR, manager)
    const plan = planner.plan({ snapshot, core, analyses: [{ ...analysis, problems }] }, { order: [place.id], enabled: [place.id] })
    const copyDir = path.join(paths.devCopies, '.check')
    const check = { ...place, copyDir, data: path.join(paths.devCopies, '.data', '.check') }
    const logFile = path.join(paths.devCopies, 'check.log')
    info(`${place.id} fits the current version (${snapshot.head.slice(0, 7)}${snapshot.dirty ? ' with local changes' : ''}). Building it...`)
    try {
        await prepareCopy(ROOT_DIR, copyDir, snapshot)
        await buildCopy({ root: ROOT_DIR, copyDir, snapshot, plan, env: devEnvironment(check), packageManager: manager, logFile, onStep: () => {} })
        info(`${place.id} builds. Nothing was started.`)
    } catch (error) {
        if (!(error instanceof BuildError)) throw error
        const { excerpt, file, line } = error.details
        throw new PluginError(`${error.message}${file ? ` ${file}:${line}` : ''}\n${excerpt.map((text) => `  ${text}`).join('\n')}\n\nFull output: ${logFile}`)
    } finally {
        await removeCopy(ROOT_DIR, copyDir)
        fs.rmSync(check.data, { recursive: true, force: true })
    }
}

const COMMANDS = { new: commandNew, dev: commandDev, save: commandSave, check: commandCheck }

async function main() {
    const [command, argument, ...rest] = process.argv.slice(2)
    if (!command || ['help', '-h', '--help'].includes(command)) return console.log(USAGE)
    if (!Object.hasOwn(COMMANDS, command) || rest.length > 0) throw new PluginError(`Unknown command: ${[command, argument, ...rest].join(' ')}\n\n${USAGE}`)
    const place = locatePlugin(argument)
    await requireGitRepository(ROOT_DIR)
    await COMMANDS[command](place)
}

main().catch((error) => {
    console.error(error instanceof PluginError ? `\nError: ${error.message}` : error)
    process.exitCode = 1
})
