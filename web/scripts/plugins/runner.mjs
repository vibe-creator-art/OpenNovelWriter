/** Builds and starts ONW with plugins, from .plugin-build/source. */

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { parse as parseEnv } from 'dotenv'

import { prepareCopy, writeFiles } from './copy.mjs'
import { installDependencies } from './dependencies.mjs'
import { listSnapshotFiles, PluginError } from './git.mjs'
import { isBuilt, markBuilt, unmarkBuilt } from './plan.mjs'
import { canConnect, isPortFree, pipeProcess, spawnTool } from './processes.mjs'
import { repoPaths } from './store.mjs'

const { resolvePrismaSqliteUrl } = createRequire(import.meta.url)('../../src/lib/server/prisma-sqlite.cjs')

/** The files Next.js reads for a production start, the strongest first. */
const ENV_FILES = ['.env.production.local', '.env.local', '.env.production', '.env']

/**
 * The environment that makes the copy work on the data in web/: everything the app finds from its working
 * directory is given as an absolute path. Preset publishing writes into the source it runs from, which here would
 * be the copy and lost with the next build, so it is off.
 */
export function copyEnvironment(webDir) {
    const files = ENV_FILES.map((name) => path.join(webDir, name)).filter((file) => fs.existsSync(file)).map((file) => parseEnv(fs.readFileSync(file)))
    const read = (name) => process.env[name] ?? files.find((values) => values[name] !== undefined)?.[name]
    const dataDir = read('OPENNOVELWRITER_DATA_DIR')?.trim()
    return {
        DATABASE_URL: resolvePrismaSqliteUrl(read('DATABASE_URL'), webDir),
        ...(dataDir ? { OPENNOVELWRITER_DATA_DIR: path.resolve(webDir, dataDir) } : {}),
        ONW_UPLOADS_DIR: path.resolve(webDir, read('ONW_UPLOADS_DIR')?.trim() || path.join('public', 'uploads')),
        ONW_BUILD_ROOT: path.dirname(webDir),
        PRESET_AUTHORING: 'false',
        NEXT_PUBLIC_PRESET_AUTHORING: 'false',
    }
}

function copyEnvFiles(webDir, copyDir) {
    for (const name of ENV_FILES) {
        const target = path.join(copyDir, 'web', name)
        if (fs.existsSync(path.join(webDir, name))) fs.copyFileSync(path.join(webDir, name), target)
        else fs.rmSync(target, { force: true })
    }
}

const ERROR_PLACE = /(?:^|[\s(])(?:\.\/)?(?:\.plugin-[^\s:]+?\/)?(?:web\/)?(src\/[^\s:()]+\.[a-z]+)[:(](\d+)/i

/** The part of a build log worth reading, the place it names and the plugin whose line that is. */
export function explainBuildFailure(output, files) {
    const first = output.findIndex((line) => /\berror\b|failed to compile|cannot find|module not found/i.test(line))
    const excerpt = output.slice(first < 0 ? -30 : first).filter((line) => line.trim()).slice(0, 30)
    for (const line of excerpt) {
        const match = line.match(ERROR_PLACE)
        if (!match) continue
        const file = `web/${match[1]}`
        const number = Number(match[2])
        const written = files.get(file)
        return { excerpt, file, line: number, plugin: written?.owner ?? written?.owners?.[number - 1] ?? null }
    }
    return { excerpt, file: null, line: null, plugin: null }
}

export class BuildError extends PluginError {
    constructor(message, details) {
        super(message)
        this.details = details
    }
}

/** Puts the planned files on a copy, installs the packages and builds it. Shared by the start and `plugin.sh check`. */
export async function buildCopy({ root, copyDir, snapshot, plan, env, packageManager, logFile, onStep }) {
    const tracked = await listSnapshotFiles(root, snapshot)
    const command = packageManager === 'Bun' ? 'bun' : 'npm'
    fs.mkdirSync(path.dirname(logFile), { recursive: true })
    const log = fs.createWriteStream(logFile)
    const onLine = (line) => log.write(`${line}\n`)
    try {
        onStep('source')
        unmarkBuilt(copyDir)
        await prepareCopy(root, copyDir, snapshot)
        writeFiles(copyDir, plan.files, { tracked })

        if (Object.keys(plan.packages).length > 0) onStep('packages')
        await installDependencies(copyDir, plan.packages, onLine).catch((error) => {
            if (!(error instanceof PluginError)) throw error
            throw new BuildError(error.message, { excerpt: error.output.filter((line) => line.trim()).slice(-30), file: null, line: null, plugin: null })
        })

        onStep('build')
        const { code, output } = await pipeProcess(command, ['run', 'build'], { cwd: path.join(copyDir, 'web'), env, onLine })
        if (code !== 0) throw new BuildError('The build failed.', explainBuildFailure(output, plan.files))
        markBuilt(copyDir, plan.buildKey)
    } finally {
        log.end()
    }
}

/**
 * Builds when needed and starts ONW. Resolves once it answers, with the running process.
 * `onStep` hears 'source', 'packages', 'build' and 'start'.
 */
export async function startWithPlugins({ root, snapshot, plan, packageManager, port, onStep }) {
    const paths = repoPaths(root)
    if (plan.conflicts.length > 0) {
        const [{ package: name, plugins, specs }] = plan.conflicts
        throw new PluginError(`${plugins[0]} and ${plugins[1]} need different versions of ${name} (${specs[0]} and ${specs[1]}). Turn one of them off.`)
    }
    if (!await isPortFree(port)) throw new PluginError(`Port ${port} is in use. Stop the OpenNovelWriter that is running, then start again.`)

    const copyDir = paths.buildCopy
    const env = copyEnvironment(paths.web)
    if (isBuilt(copyDir, plan.buildKey)) {
        copyEnvFiles(paths.web, copyDir)
    } else {
        await buildCopy({
            root, copyDir, snapshot, plan, env, packageManager, logFile: paths.buildLog,
            onStep: (step) => {
                // The copy exists from here on; the build reads the settings from these files.
                if (step !== 'source') copyEnvFiles(paths.web, copyDir)
                onStep(step)
            },
        })
    }

    onStep('start')
    const child = spawnTool(packageManager === 'Bun' ? 'bun' : 'npm', ['run', 'start'], {
        cwd: path.join(copyDir, 'web'),
        env: { ...process.env, ...env, PORT: String(port) },
        stdio: 'inherit',
    })
    let exit = null
    child.once('exit', (code, signal) => { exit = { code, signal } })
    child.once('error', (error) => { exit = { error } })
    while (!exit) {
        if (await canConnect(port)) return child
        await new Promise((resolve) => setTimeout(resolve, 300))
    }
    throw new PluginError('OpenNovelWriter stopped while starting. The reason is in the terminal.')
}
