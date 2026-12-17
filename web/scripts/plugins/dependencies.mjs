/**
 * npm packages of plugins. They are installed next to the source copy, never into ONW's node_modules:
 *
 *   <copy>/node_modules       -> link to web/node_modules, ONW's own packages
 *   <copy>/deps/node_modules     the plugins' packages
 *   <copy>/web/node_modules   -> link to ../deps/node_modules
 *
 * Node looks in web/node_modules first and one level up next, so plugin code finds both, and a plugin's package
 * that needs React finds ONW's. A package ONW has itself must not be in the nearer folder: ONW's own code in the
 * copy would pick it up too. So ONW's version is used when it fits, and a plugin it does not fit is refused.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import semver from 'semver'

import { PluginError } from './git.mjs'
import { pipeProcess } from './processes.mjs'

const STATE_FILE = '.installed'

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
        return null
    }
}

/** ONW's direct packages with their installed versions. */
export function readCorePackages(webDir) {
    const manifest = readJson(path.join(webDir, 'package.json')) ?? {}
    const names = Object.keys({ ...manifest.devDependencies, ...manifest.dependencies })
    return new Map(names.map((name) => [name, readJson(path.join(webDir, 'node_modules', name, 'package.json'))?.version ?? null]))
}

/** The dependencies of a plugin that ONW has in a version they do not accept. */
export function checkPluginDependencies(plugin, core) {
    return Object.entries(plugin.manifest.dependencies).flatMap(([name, wanted]) => {
        if (!core.has(name)) return []
        const installed = core.get(name)
        const fits = installed && semver.validRange(wanted) && semver.satisfies(installed, wanted, { includePrerelease: true })
        return fits ? [] : [{ kind: 'dependency', package: name, wanted, installed }]
    })
}

/** One spec both accept, or null when there is none. */
function intersect(a, b) {
    if (a === b) return a
    if (!semver.validRange(a) || !semver.validRange(b) || !semver.intersects(a, b)) return null
    const alternatives = (spec) => new semver.Range(spec).range.split('||').map((part) => part.trim())
    return alternatives(a).flatMap((left) => alternatives(b).map((right) => `${left} ${right}`.trim()))
        .filter((range) => semver.intersects(range, range))
        .join(' || ') || '*'
}

/** What to install for the enabled plugins, and the packages two of them need in versions that do not go together. */
export function mergeDependencies(plugins, core) {
    const wanted = new Map()
    const conflicts = []
    for (const plugin of plugins) {
        for (const [name, spec] of Object.entries(plugin.manifest.dependencies)) {
            if (core.has(name)) continue
            const earlier = wanted.get(name) ?? { merged: spec, by: [] }
            const merged = intersect(earlier.merged, spec)
            if (merged === null) {
                // Named with the one it does not go with, in the version each plugin asks for.
                const other = earlier.by.find((item) => intersect(item.spec, spec) === null) ?? earlier.by.at(-1)
                conflicts.push({ package: name, plugins: [other.id, plugin.id], specs: [other.spec, spec] })
            } else {
                wanted.set(name, { merged, by: [...earlier.by, { id: plugin.id, spec }] })
            }
        }
    }
    return { packages: Object.fromEntries([...wanted].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, { merged }]) => [name, merged])), conflicts }
}

export function dependencyState(packages) {
    return crypto.createHash('sha256').update(JSON.stringify([packages, process.platform, process.arch, process.versions.modules])).digest('hex')
}

/** Installs the packages into <copy>/deps unless they are there already. Output goes to `onLine`. */
export async function installDependencies(copyDir, packages, onLine = () => {}) {
    const dir = path.join(copyDir, 'deps')
    const stateFile = path.join(dir, STATE_FILE)
    const state = dependencyState(packages)
    if (fs.existsSync(stateFile) && fs.readFileSync(stateFile, 'utf8') === state) return false

    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true })
    fs.rmSync(stateFile, { force: true })
    if (Object.keys(packages).length === 0) {
        fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true })
        fs.rmSync(path.join(dir, 'package-lock.json'), { force: true })
        fs.mkdirSync(path.join(dir, 'node_modules'))
    } else {
        fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ name: 'onw-plugin-packages', private: true, dependencies: packages }, null, 2)}\n`)
        // Nested: what a package needs for itself stays inside it instead of next to the plugins' packages.
        // Legacy peers: npm must not add a React of its own. npm comes with Node, so Bun users have it too.
        const args = ['install', '--install-strategy=nested', '--legacy-peer-deps', '--no-audit', '--no-fund', '--loglevel=error']
        const { code, output } = await pipeProcess('npm', args, { cwd: dir, onLine })
        if (code !== 0) {
            const error = new PluginError(`npm could not install the plugins' packages (${Object.keys(packages).join(', ')}).`)
            error.output = output
            throw error
        }
    }
    fs.writeFileSync(stateFile, state)
    return true
}
