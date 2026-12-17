/** Git calls of the plugin scripts. They never depend on the user's Git settings: line endings, hooks, identity. */

import { spawn } from 'node:child_process'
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
    // `git stash create` writes a commit, which fails without an identity. The commit never enters a branch.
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
 * The source a plugin start builds from: HEAD, or HEAD with the uncommitted changes of tracked files. The latter is
 * a commit outside every branch and the stash list, made without touching the working tree. Files Git does not
 * track yet are not part of it.
 */
export async function takeSnapshot(root) {
    const head = (await git(root, ['rev-parse', 'HEAD'])).trim()
    const created = await tryGit(root, ['stash', 'create'])
    // It also fails, without a word, when files were only touched and their content is the same.
    if (created.code !== 0 && created.stderr.trim()) throw new PluginError(`git stash create failed: ${created.stderr.trim()}`)
    const stash = created.code === 0 ? created.stdout.toString('utf8').trim() : ''
    const commit = stash || head
    const tree = (await git(root, ['rev-parse', `${commit}^{tree}`])).trim()
    return { head, commit, tree, dirty: Boolean(stash) }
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
