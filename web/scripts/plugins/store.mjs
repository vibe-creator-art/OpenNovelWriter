/** The plugin folders and the saved lists, read from disk. */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PluginError, toRepoPath } from './git.mjs'

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

export const MANIFEST_FILE = 'plugin.json'
export const PATCH_FILE = 'changes.patch'
export const FILES_DIR = 'files'
export const EXAMPLES_DIR = 'plugin-examples'
const LISTS_FILE = '.lists.json'
/** Files the system leaves in folders; never part of a plugin. */
const SYSTEM_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/
const PACKAGE_PATTERN = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i

export function repoPaths(root) {
    return {
        root,
        web: path.join(root, 'web'),
        plugins: path.join(root, 'plugins'),
        examples: path.join(root, EXAMPLES_DIR),
        buildCopy: path.join(root, '.plugin-build', 'source'),
        devCopies: path.join(root, '.plugin-dev'),
        buildLog: path.join(root, 'plugins', '.build.log'),
    }
}

export function isPluginId(id) {
    return ID_PATTERN.test(id)
}

/**
 * Why a plugin may not touch a path: 'database', 'packages', 'launcher' or 'outside'; null when it may.
 * A database change could not be undone by turning the plugin off, and the native start uses the same database.
 */
export function forbiddenPathReason(file) {
    const parts = file.split('/')
    if (!file || file.startsWith('/') || file.includes('\\') || /^[a-z]:/i.test(file)) return 'outside'
    if (parts.some((part) => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git')) return 'outside'
    if (parts.includes('node_modules') || ['deps', 'plugins', EXAMPLES_DIR, '.plugin-build', '.plugin-dev'].includes(parts[0])) return 'outside'
    if (parts[0] === 'web' && (parts[1] === '.next' || parts[1]?.startsWith('.env'))) return 'outside'
    if (file.startsWith('web/prisma/') || file === 'web/prisma.config.ts') return 'database'
    if (['web/package.json', 'web/package-lock.json', 'web/bun.lock'].includes(file)) return 'packages'
    if (/^(?:launcher|launcher-plugins|plugin)\.[a-z]+$/.test(file) || file.startsWith('web/scripts/')) return 'launcher'
    return null
}

function readManifest(dir, id) {
    let raw
    try {
        raw = fs.readFileSync(path.join(dir, MANIFEST_FILE), 'utf8')
    } catch {
        return { problem: { kind: 'manifest', detail: 'missing' } }
    }
    let json
    try {
        json = JSON.parse(raw.replace(/^﻿/, ''))
    } catch (error) {
        return { problem: { kind: 'manifest', detail: 'json', message: error.message } }
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { problem: { kind: 'manifest', detail: 'json', message: 'not an object' } }
    const text = (key) => (typeof json[key] === 'string' ? json[key].trim() : '')
    const manifest = {
        name: text('name') || id,
        version: text('version'),
        author: text('author'),
        description: text('description'),
        base: text('base'),
        dependencies: {},
    }
    if (json.dependencies !== undefined) {
        const entries = json.dependencies && typeof json.dependencies === 'object' ? Object.entries(json.dependencies) : [['', null]]
        const bad = entries.find(([name, spec]) => !PACKAGE_PATTERN.test(name) || typeof spec !== 'string' || !spec.trim())
        if (bad) return { manifest, problem: { kind: 'manifest', detail: 'dependencies', message: bad[0] } }
        manifest.dependencies = Object.fromEntries(entries.map(([name, spec]) => [name, spec.trim()]))
    }
    return { manifest }
}

/** The files under files/, with their paths from the repository root. A link is reported, never followed. */
function readAddedFiles(dir) {
    const added = new Map()
    const links = []
    const walk = (folder, base) => {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
            if (SYSTEM_FILES.has(entry.name)) continue
            const file = path.join(folder, entry.name)
            const repoPath = toRepoPath(path.relative(base, file))
            if (entry.isSymbolicLink()) links.push(repoPath)
            else if (entry.isDirectory()) walk(file, base)
            else if (entry.isFile()) added.set(repoPath, fs.readFileSync(file))
        }
    }
    const base = path.join(dir, FILES_DIR)
    if (fs.existsSync(base)) walk(base, base)
    return { added, links }
}

export function readPlugin(dir, { example = false } = {}) {
    const id = path.basename(dir)
    const { manifest, problem } = readManifest(dir, id)
    const { added, links } = readAddedFiles(dir)
    const patchFile = path.join(dir, PATCH_FILE)
    // A patch saved by an editor with Windows line endings is still the same patch.
    const patch = fs.existsSync(patchFile) ? fs.readFileSync(patchFile) : Buffer.alloc(0)

    const problems = problem ? [problem] : []
    if (!isPluginId(id)) problems.push({ kind: 'manifest', detail: 'id' })
    for (const link of links) problems.push({ kind: 'forbidden', file: link, reason: 'link' })

    const hash = crypto.createHash('sha256').update(JSON.stringify(manifest ?? null)).update(patch)
    for (const [file, content] of added) hash.update('\0').update(file).update('\0').update(content)

    return {
        id,
        dir,
        example,
        manifest: manifest ?? { name: id, version: '', author: '', description: '', base: '', dependencies: {} },
        patch: /^diff --git [^\n]*\r\n/m.test(patch.toString('latin1')) ? Buffer.from(patch.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : patch,
        added,
        problems,
        hash: hash.digest('hex'),
    }
}

function pluginDirs(folder) {
    if (!fs.existsSync(folder)) return []
    return fs.readdirSync(folder, { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.') && (entry.isDirectory() || (entry.isSymbolicLink() && fs.statSync(path.join(folder, entry.name), { throwIfNoEntry: false })?.isDirectory())))
        .map((entry) => path.join(folder, entry.name))
        .sort()
}

/** The user's plugins, then the bundled examples; a user's plugin with the id of an example replaces it. */
export function readPlugins(root) {
    const paths = repoPaths(root)
    const own = pluginDirs(paths.plugins).map((dir) => readPlugin(dir))
    const ids = new Set(own.map((plugin) => plugin.id))
    const examples = pluginDirs(paths.examples).map((dir) => readPlugin(dir, { example: true })).filter((plugin) => !ids.has(plugin.id))
    return [...own, ...examples]
}

// ---- saved lists ----

const strings = (value) => (Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === 'string'))] : [])

/** A selection read from a file or a request: { order, enabled }, every enabled plugin also in the order. */
export function cleanSelection(value) {
    const order = strings(value?.order)
    const enabled = strings(value?.enabled)
    return { order: [...order, ...enabled.filter((id) => !order.includes(id))], enabled }
}

/** { last, lists }: the plugins of the last start, and the named lists. */
export function readLists(root) {
    const file = path.join(repoPaths(root).plugins, LISTS_FILE)
    let json
    try {
        json = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
        if (error.code === 'ENOENT') return { last: { order: [], enabled: [] }, lists: {} }
        throw new PluginError(`Could not read ${file}: ${error.message}`)
    }
    const lists = json?.lists && typeof json.lists === 'object' ? json.lists : {}
    return {
        last: cleanSelection(json?.last),
        lists: Object.fromEntries(Object.entries(lists).map(([name, selection]) => [name, cleanSelection(selection)])),
    }
}

export function writeLists(root, { last, lists }) {
    const dir = repoPaths(root).plugins
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, LISTS_FILE)
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, `${JSON.stringify({ last, lists }, null, 2)}\n`)
    fs.renameSync(temp, file)
}

/** A list name must survive being typed after `launcher-plugins.sh`, on Windows too. */
export function isListName(name) {
    return typeof name === 'string' && name === name.trim() && name.length >= 1 && name.length <= 40 && !/["%!<>|&^\\\p{Cc}]/u.test(name)
}

/** A selection for the plugins that exist: new ones at the bottom and off, missing ones named apart. */
export function matchSelection(selection, ids) {
    const known = new Set(ids)
    const { order, enabled } = cleanSelection(selection)
    return {
        order: [...order.filter((id) => known.has(id)), ...ids.filter((id) => !order.includes(id))],
        enabled: enabled.filter((id) => known.has(id)),
        missing: order.filter((id) => !known.has(id)),
    }
}
