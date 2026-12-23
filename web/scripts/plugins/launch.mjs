#!/usr/bin/env node
/**
 * `launcher-plugins.sh [list]`: the launcher calls this in place of its own build and start, after the update, the
 * packages and the database are done.
 *
 *   node scripts/plugins/launch.mjs <Bun|npm> [list]
 *
 * With a list name it starts that saved list. Without one it opens the plugin page (page-server.mjs) and waits
 * there for Launch. The process then stays as the parent of the server, so Ctrl+C ends both.
 */

import { spawn } from 'node:child_process'

import { PluginError, requireGitRepository } from './git.mjs'
import { openPluginPage } from './page-server.mjs'
import { createPlanner } from './plan.mjs'
import { describeProblem } from './problems.mjs'
import { BuildError, startWithPlugins } from './runner.mjs'
import { readLists, repoPaths, ROOT_DIR, writeLists } from './store.mjs'

const STEPS = {
    source: 'Preparing a copy of the source with the plugins...',
    packages: "Installing the plugins' npm packages...",
    build: 'Building OpenNovelWriter with the plugins. This takes from half a minute to a few minutes...',
    start: 'Starting OpenNovelWriter...',
}

const info = (message) => console.log(`\n==> ${message}`)
const warn = (message) => console.error(`\nWarning: ${message}`)

function reportFailure(error) {
    console.error(`\nError: ${error.message}`)
    if (error instanceof BuildError) {
        const { excerpt, file, line, plugin } = error.details
        if (file) console.error(`  ${file}:${line}${plugin ? ` (from the plugin ${plugin})` : ''}`)
        console.error(excerpt.map((text) => `  ${text}`).join('\n'))
        console.error(`\nFull output: ${repoPaths(ROOT_DIR).buildLog}`)
    }
}

/** Opens the page in a browser when this machine has one to show it in. */
function openBrowser(url) {
    const remote = process.env.SSH_CONNECTION || process.env.SSH_TTY
    const screen = process.platform !== 'linux' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY
    if (remote || !screen || process.env.ONW_NO_BROWSER) return false
    const [command, args] = process.platform === 'darwin' ? ['open', [url]]
        : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
            : ['xdg-open', [url]]
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: true })
    child.on('error', () => {})
    child.unref()
    return true
}

/** Follows the running server: its end is ours, and signals reach it. */
function follow(child) {
    // Ctrl+C in a terminal goes to the server as well; this process only has to outlive it.
    process.on('SIGINT', () => {})
    for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
    const end = (code, signal) => process.exit(code ?? (signal === 'SIGINT' ? 130 : 1))
    if (child.exitCode !== null || child.signalCode !== null) end(child.exitCode, child.signalCode)
    child.on('exit', end)
}

function announce(port, plan, names) {
    const enabled = plan.enabled.map((id) => names.get(id))
    info(`OpenNovelWriter is running at http://localhost:${port} ${enabled.length > 0 ? `with ${enabled.length} plugin(s): ${enabled.join(', ')}` : 'without plugins'}`)
    info('Press Ctrl+C to stop the server.')
}

async function main() {
    const [packageManager = 'npm', listName = ''] = process.argv.slice(2)
    const port = Number(process.env.PORT) || 3000
    await requireGitRepository(ROOT_DIR)
    const planner = createPlanner(ROOT_DIR, packageManager)

    async function start(selection, onStep = () => {}) {
        const state = await planner.inspect()
        const plan = planner.plan(state, selection)
        const child = await startWithPlugins({
            root: ROOT_DIR, snapshot: state.snapshot, plan, packageManager, port,
            onStep: (step) => {
                info(STEPS[step])
                onStep(step)
            },
        })
        announce(port, plan, new Map(state.analyses.map(({ plugin }) => [plugin.id, plugin.manifest.name])))
        return child
    }

    if (listName) {
        const { last, lists } = readLists(ROOT_DIR)
        const selection = Object.hasOwn(lists, listName) ? lists[listName] : null
        if (!selection) {
            const names = Object.keys(lists)
            throw new PluginError(`There is no plugin list named "${listName}". ${names.length > 0 ? `Saved lists: ${names.join(', ')}.` : 'No list is saved yet: start without a name and save one on the plugin page.'}`)
        }
        const state = await planner.inspect()
        const plan = planner.plan(state, selection)
        for (const id of plan.missing.filter((item) => selection.enabled.includes(item))) warn(`The list names a plugin that is not in plugins/: ${id}. It is left out.`)
        for (const id of plan.skipped) {
            const { plugin, problems } = state.analyses.find((analysis) => analysis.plugin.id === id)
            warn(`The plugin ${plugin.manifest.name} (${id}) does not fit this version and is left out:\n${problems.map((problem) => `  - ${describeProblem(problem)}`).join('\n')}`)
        }
        const child = await start(selection)
        writeLists(ROOT_DIR, { last: selection.order.length > 0 ? selection : last, lists })
        follow(child)
        return
    }

    const page = await openPluginPage({ root: ROOT_DIR, planner, onwPort: port, start, onFailure: reportFailure })
    info(`Choose your plugins here, then click Launch:\n    ${page.url}`)
    if (!openBrowser(page.url)) {
        console.log(`\n    On a server, open the same address on your own computer after running this there:\n    ssh -L ${page.port}:127.0.0.1:${page.port} -L ${port}:127.0.0.1:${port} user@server`)
    }
    info('Press Ctrl+C to leave without starting.')
    follow(await page.started)
}

main().catch((error) => {
    if (error instanceof PluginError) reportFailure(error)
    else console.error(error)
    process.exit(1)
})
