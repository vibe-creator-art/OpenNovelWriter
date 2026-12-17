/**
 * The plugin page: a small web server on this machine for the time before ONW starts. It can change what code ONW
 * runs, so only the person at the terminal may use it: it listens on 127.0.0.1, every request needs the key from
 * the printed address, and requests that other web pages send are refused by their Host and Origin.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { git, PluginError } from './git.mjs'
import { isBuilt } from './plan.mjs'
import { findFreePort } from './processes.mjs'
import { BuildError } from './runner.mjs'
import { cleanSelection, isListName, readLists, repoPaths, writeLists } from './store.mjs'

const HOST = '127.0.0.1'
const PAGE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html')
const MAX_BODY = 1024 * 1024
/** How long the page may take to hear that ONW runs, before the server closes without it. */
const CLOSE_AFTER = 30_000

const isLocalName = (name) => ['127.0.0.1', 'localhost', '[::1]'].includes(name)

function isLocalRequest(request) {
    // Any port: behind `ssh -L` it may be another one. A foreign name here is DNS rebinding.
    if (!isLocalName((request.headers.host ?? '').replace(/:\d+$/, ''))) return false
    const { origin } = request.headers
    return !origin || (URL.canParse(origin) && isLocalName(new URL(origin).hostname))
}

async function readJson(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
        size += chunk.length
        if (size > MAX_BODY) throw new PluginError('The request is too large.')
        chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

/** What the page shows of a plugin, independent of which others are on. */
function describePlugin({ plugin, problems, changes, added }, baseDates) {
    const { manifest } = plugin
    return {
        id: plugin.id,
        example: plugin.example,
        name: manifest.name,
        version: manifest.version,
        author: manifest.author,
        description: manifest.description,
        base: manifest.base.slice(0, 7),
        baseDate: baseDates.get(manifest.base) ?? null,
        packages: Object.entries(manifest.dependencies).map(([name, spec]) => `${name} ${spec}`),
        problems,
        places: describePlaces(changes),
        added: [...added.keys()],
    }
}

/** The functions and files a plugin changes, each once; import lines go without saying. */
function describePlaces(changes) {
    const places = new Map()
    for (const { file, whole, edits = [] } of changes.values()) {
        if (whole) places.set(file, { file, symbol: null, line: null })
        for (const { symbol, isImport, start } of edits) {
            if (!isImport && !places.has(`${file} ${symbol}`)) places.set(`${file} ${symbol}`, { file, symbol, line: start + 1 })
        }
    }
    return [...places.values()]
}

/**
 * Opens the page. `start(selection, onStep)` builds and starts ONW. Returns the address and `started`, which
 * resolves with the running process; a failed start is shown on the page, where it can be tried again.
 */
export async function openPluginPage({ root, planner, onwPort, start, onFailure }) {
    const key = crypto.randomBytes(18).toString('base64url')
    const paths = repoPaths(root)
    let state = null
    let progress = { step: 'idle' }
    let finish
    const started = new Promise((resolve) => { finish = resolve })

    async function describeState() {
        state = await planner.inspect()
        const { last, lists } = readLists(root)
        const baseDates = new Map()
        for (const { plugin } of state.analyses) {
            const { base } = plugin.manifest
            if (!/^[0-9a-f]{7,40}$/.test(base) || baseDates.has(base)) continue
            baseDates.set(base, await git(root, ['log', '-1', '--format=%cs', base]).then((text) => text.trim(), () => null))
        }
        return {
            version: (await git(root, ['log', '-1', '--format=%h%x09%cs', 'HEAD'])).trim().split('\t'),
            dirty: state.snapshot.dirty,
            windows: process.platform === 'win32',
            pluginsDir: paths.plugins,
            plugins: state.analyses.map((analysis) => describePlugin(analysis, baseDates)),
            last,
            lists,
        }
    }

    function describePlan(selection) {
        const plan = planner.plan(state, selection)
        return {
            order: plan.order,
            enabled: plan.enabled,
            skipped: plan.skipped,
            missing: plan.missing,
            reports: Object.fromEntries(plan.reports),
            packages: plan.packages,
            conflicts: plan.conflicts,
            needsBuild: !isBuilt(paths.buildCopy, plan.buildKey),
        }
    }

    function launch(selection) {
        if (!['idle', 'failed'].includes(progress.step)) return
        progress = { step: 'source', since: Date.now() }
        const { lists } = readLists(root)
        writeLists(root, { last: selection, lists })
        start(selection, (step) => { progress = { ...progress, step } }).then((child) => {
            progress = { step: 'ready' }
            finish(child)
            setTimeout(close, CLOSE_AFTER).unref()
        }, (error) => {
            onFailure(error)
            progress = {
                step: 'failed',
                message: error instanceof PluginError ? error.message : String(error?.stack ?? error),
                ...(error instanceof BuildError ? error.details : {}),
            }
        })
    }

    const routes = {
        'GET /api/state': describeState,
        'POST /api/plan': async (request) => describePlan(await readJson(request)),
        'POST /api/lists': async (request) => {
            const { name, selection } = await readJson(request)
            if (!isListName(name)) throw new PluginError('name')
            const { last, lists } = readLists(root)
            writeLists(root, { last, lists: { ...lists, [name]: cleanSelection(selection) } })
            return readLists(root).lists
        },
        'DELETE /api/lists': async (request) => {
            const { name } = await readJson(request)
            const { last, lists } = readLists(root)
            delete lists[name]
            writeLists(root, { last, lists })
            return lists
        },
        'POST /api/launch': async (request) => {
            launch(cleanSelection(await readJson(request)))
            return {}
        },
        'GET /api/progress': () => ({ ...progress, elapsed: progress.since ? Date.now() - progress.since : 0, onwUrl: `http://localhost:${onwPort}` }),
        'POST /api/leave': () => {
            if (progress.step === 'ready') setTimeout(close, 200)
            return {}
        },
    }

    const server = http.createServer(async (request, response) => {
        const send = (status, type, body) => {
            response.writeHead(status, {
                'content-type': type,
                'cache-control': 'no-store',
                'referrer-policy': 'no-referrer',
                'x-content-type-options': 'nosniff',
                'x-frame-options': 'DENY',
            })
            response.end(body)
        }
        const url = new URL(request.url, `http://${HOST}`)
        const given = Buffer.from(request.headers['x-onw-key'] ?? url.searchParams.get('key') ?? '')
        const allowed = isLocalRequest(request) && given.length === key.length && crypto.timingSafeEqual(given, Buffer.from(key))
        if (!allowed) return send(403, 'text/plain; charset=utf-8', 'Open the address shown in the terminal. / 请打开终端里显示的网址。')
        if (request.method === 'GET' && url.pathname === '/') return send(200, 'text/html; charset=utf-8', fs.readFileSync(PAGE_FILE))

        const route = routes[`${request.method} ${url.pathname}`]
        if (!route) return send(404, 'text/plain; charset=utf-8', 'Not found')
        try {
            send(200, 'application/json; charset=utf-8', JSON.stringify(await route(request)))
        } catch (error) {
            if (!(error instanceof PluginError)) console.error(error)
            send(error instanceof PluginError ? 400 : 500, 'application/json; charset=utf-8', JSON.stringify({ error: error.message }))
        }
    })

    function close() {
        server.close()
        server.closeAllConnections()
    }

    const port = await findFreePort(onwPort + 1, HOST)
    await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, HOST, resolve)
    })
    return { port, url: `http://${HOST}:${port}/?key=${key}`, started }
}
