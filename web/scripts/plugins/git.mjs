/** Git calls of the plugin scripts. They never depend on the user's Git settings: line endings, hooks, identity. */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** A failure with a message written for the person at the terminal; anything else is a bug and keeps its stack. */
export class PluginError extends Error {}

const GIT_CONFIG = [
    // Checked out with LF everywhere and read back as LF, so a patch made on Windows fits one made on a Mac.
    'core.autocrlf=input',
    'core.safecrlf=false',
    'core.eol=lf',
    'core.quotePath=false',
    'core.fileMode=false',
    'core.longpaths=true',
    // A copy of the source is not the user's working tree: their hooks must not run on it.
    'core.hooksPath=.no-hooks',
].flatMap((setting) => ['-c', setting])

const GIT_ENV = {
    GIT_TERMINAL_PROMPT: '0',
    // A snapshot is a commit, which Git does not write without an identity. It never enters a branch.
    GIT_AUTHOR_NAME: 'OpenNovelWriter plugins',
    GIT_AUTHOR_EMAIL: 'plugins@localhost',
    GIT_COMMITTER_NAME: 'OpenNovelWriter plugins',
    GIT_COMMITTER_EMAIL: 'plugins@localhost',
}

export function runProcess(command, args, { cwd, env, input } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: true })
        const stdout = []
        const stderr = []
        child.stdout.on('data', (chunk) => stdout.push(chunk))
        child.stderr.on('data', (chunk) => stderr.push(chunk))
        child.on('error', reject)
        child.on('close', (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8') }))
        child.stdin.on('error', () => {})
        child.stdin.end(input)
    })
}

/** Runs Git and returns the exit code, the output as bytes and the error text, whatever the exit code is. */
export function tryGit(cwd, args, options = {}) {
    return runProcess('git', [...GIT_CONFIG, ...args], { ...options, cwd, env: { ...GIT_ENV, ...options.env } })
}

/** Runs Git and returns its output as text; a non-zero exit is an error. */
export async function git(cwd, args, options) {
    const result = await tryGit(cwd, args, options)
    if (result.code !== 0) throw new PluginError(`git ${args[0]} failed: ${result.stderr.trim() || `exit code ${result.code}`}`)
    return result.stdout.toString('utf8')
}

export async function requireGitRepository(root) {
    const result = await tryGit(root, ['rev-parse', '--show-prefix']).catch(() => null)
    if (!result) throw new PluginError('Plugins need Git, which was not found. Install Git, or start without plugins.')
    // A prefix means that the folder only lies inside some other repository.
    if (result.code !== 0 || result.stdout.toString().trim()) throw new PluginError('Plugins need a Git checkout of OpenNovelWriter; this folder is not one. Start without plugins, or clone the project with Git.')
}

/**
 * Where files that Git does not track yet are looked for: web/, the only folder a build reads. Notes, logs or exports
 * that lie beside it would only cause a new build whenever they change. The images users upload are not source
 * either; .gitignore covers only the PNG files among them.
 */
const NEW_FILES = ['web', ':(exclude)web/public/uploads']

/**
 * The source a plugin start builds from, as it is in the project folder now: HEAD, or HEAD with the changes and the
 * new files that are not committed yet. The latter is a commit outside every branch and the stash list. It is put
 * together in a copy of the index, so the user's index, stash and files stay as they are.
 */
export async function takeSnapshot(root) {
    const [head, headTree, userIndex] = (await git(root, ['rev-parse', 'HEAD', 'HEAD^{tree}', '--git-path', 'index'])).trim().split('\n')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-snapshot-'))
    try {
        const index = path.join(dir, 'index')
        // Git goes by the time of the index to know which files may have changed in the same second they were
        // recorded, and looks into those. On a copy with a newer time it would miss such a change.
        const written = Math.floor(fs.statSync(path.resolve(root, userIndex)).mtimeMs / 1000)
        fs.copyFileSync(path.resolve(root, userIndex), index)
        fs.utimesSync(index, written, written)

        const options = { env: { GIT_INDEX_FILE: index } }
        await git(root, ['add', '--update'], options)
        // Not `git add web`, which fails when a folder left out here is in .gitignore as well. With --remove, a file
        // that is deleted in between is left out instead of being an error.
        const added = await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...NEW_FILES], options)
        await git(root, ['update-index', '--add', '--remove', '-z', '--stdin'], { ...options, input: added })

        const tree = (await git(root, ['write-tree'], options)).trim()
        if (tree === headTree) return { head, commit: head, tree, dirty: false }
        const commit = (await git(root, ['commit-tree', tree, '-p', head, '-m', 'OpenNovelWriter with local changes'])).trim()
        return { head, commit, tree, dirty: true }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
}

/** The bytes of a file in the snapshot, or null when the snapshot has no such file. */
export async function readSnapshotFile(root, snapshot, file) {
    const result = await tryGit(root, ['cat-file', 'blob', `${snapshot.commit}:${file}`])
    return result.code === 0 ? result.stdout : null
}

/** Every path of the snapshot. */
export async function listSnapshotFiles(root, snapshot) {
    return new Set((await git(root, ['ls-tree', '-r', '-z', '--name-only', snapshot.commit])).split('\0').filter(Boolean))
}

export async function readBlob(root, id) {
    const result = await tryGit(root, ['cat-file', 'blob', id])
    return result.code === 0 ? result.stdout : null
}

/** A path inside the repository, written with forward slashes on every system. */
export function toRepoPath(file) {
    return file.split(path.sep).join('/')
}
