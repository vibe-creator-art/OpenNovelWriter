import fs from 'node:fs/promises'
import path from 'node:path'

import { rgPath } from '@vscode/ripgrep'

import { getAgentPiDir } from '@/lib/server/agent/paths'
import { writeWebSearchConfig } from '@/lib/server/agent/web-search-config'

const stateKey = Symbol.for('openNovelWriter.agentEnvironment')
const state = globalThis as typeof globalThis & { [stateKey]?: Promise<void> }

/**
 * Process-wide Pi setup, run once before the first ModelRuntime or session is created.
 * - PI_OFFLINE=1: no version check and no model catalog refresh; models change only with the locked Pi version.
 * - PI_CODING_AGENT_DIR: Pi reads bin/ from this env var, not from the SDK agentDir option. pi-web-access
 *   reads it once, when its module is evaluated, so web-access.ts imports that module only after this runs.
 * - bin/rg: the npm-installed ripgrep for Pi's grep tool. On Unix it is a wrapper that adds --follow,
 *   because the session's novel/ projection is a tree of file symlinks and Pi's grep does not follow them.
 * - web-search.json: pi-web-access settings, rewritten on every start (plan §5.6.1).
 */
export function ensureAgentEnvironment() {
    state[stateKey] ??= setUpAgentEnvironment().catch((error: unknown) => {
        state[stateKey] = undefined
        throw error
    })
    return state[stateKey]
}

async function setUpAgentEnvironment() {
    const piDir = getAgentPiDir()
    process.env.PI_OFFLINE = '1'
    process.env.PI_CODING_AGENT_DIR = piDir
    const binDir = path.join(piDir, 'bin')
    await fs.mkdir(binDir, { recursive: true, mode: 0o700 })
    await installRipgrep(binDir)
    await writeWebSearchConfig(piDir)
}

async function installRipgrep(binDir: string) {
    if (process.platform === 'win32') {
        await fs.copyFile(rgPath, path.join(binDir, 'rg.exe'))
        return
    }
    const target = path.join(binDir, 'rg')
    const script = `#!/bin/sh\nexec ${shellQuote(rgPath)} --follow "$@"\n`
    const temp = `${target}.${process.pid}.tmp`
    await fs.writeFile(temp, script, { mode: 0o755 })
    await fs.rename(temp, target)
}

function shellQuote(value: string) {
    return `'${value.replace(/'/g, `'\\''`)}'`
}

/** Absolute rg path for ONW's own rg calls (the find tool's glob). */
export function getRipgrepPath() {
    return rgPath
}
