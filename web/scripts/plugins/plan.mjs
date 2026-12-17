/** What a selection of plugins leads to: what can run, what meets what, and whether a build is needed. */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { combinePlugins, createAnalyzer } from './analyze.mjs'
import { checkPluginDependencies, dependencyState, mergeDependencies, readCorePackages } from './dependencies.mjs'
import { takeSnapshot } from './git.mjs'
import { matchSelection, readPlugins, repoPaths } from './store.mjs'

const BUILD_FILE = path.join('web', '.next', '.onw-plugin-build')

/** Reads the plugins and the source as they are now; `analyses` has one entry per plugin, problems included. */
export function createPlanner(root, packageManager) {
    const analyze = createAnalyzer(root)
    const paths = repoPaths(root)

    async function inspect() {
        const snapshot = await takeSnapshot(root)
        const core = readCorePackages(paths.web)
        const analyses = (await analyze(snapshot, readPlugins(root)))
            .map((analysis) => ({ ...analysis, problems: [...analysis.problems, ...checkPluginDependencies(analysis.plugin, core)] }))
        return { snapshot, core, analyses }
    }

    /**
     * The plan for a selection. Invalid plugins are left out of `enabled` and named in `skipped`; they stay in the
     * order, so a plugin that is repaired later is where it was.
     */
    function plan({ snapshot, core, analyses }, selection) {
        const byId = new Map(analyses.map((analysis) => [analysis.plugin.id, analysis]))
        const { order, enabled, missing } = matchSelection(selection, [...byId.keys()])
        const wanted = order.filter((id) => enabled.includes(id))
        const skipped = wanted.filter((id) => byId.get(id).problems.length > 0)
        const active = wanted.filter((id) => !skipped.includes(id)).map((id) => byId.get(id))
        const { files, reports } = combinePlugins(active)
        const { packages, conflicts } = mergeDependencies(active.map(({ plugin }) => plugin), core)
        return {
            order,
            enabled: active.map(({ plugin }) => plugin.id),
            skipped,
            missing,
            files,
            reports,
            packages,
            conflicts,
            buildKey: buildKey({ snapshot, files, packages, packageManager }),
        }
    }

    return { inspect, plan }
}

/** Everything a build depends on. Plugins count by what they write, so an order that changes nothing builds nothing. */
function buildKey({ snapshot, files, packages, packageManager }) {
    const hash = crypto.createHash('sha256').update(JSON.stringify([
        snapshot.tree,
        packageManager,
        dependencyState(packages),
        // Next.js writes these into the pages when it builds.
        Object.entries(process.env).filter(([name]) => name.startsWith('NEXT_PUBLIC_')).sort(),
    ]))
    for (const [file, { content }] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
        hash.update('\0').update(file).update('\0').update(content ?? 'deleted')
    }
    return hash.digest('hex')
}

export function isBuilt(copyDir, key) {
    const file = path.join(copyDir, BUILD_FILE)
    return fs.existsSync(path.join(copyDir, 'web', '.next', 'BUILD_ID')) && fs.existsSync(file) && fs.readFileSync(file, 'utf8') === key
}

export function markBuilt(copyDir, key) {
    fs.writeFileSync(path.join(copyDir, BUILD_FILE), key)
}

export function unmarkBuilt(copyDir) {
    fs.rmSync(path.join(copyDir, BUILD_FILE), { force: true })
}
