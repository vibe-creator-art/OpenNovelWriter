/**
 * Copies of the source that plugins are put on, as Git worktrees: .plugin-build/source for starting,
 * .plugin-dev/<id> for writing a plugin. The project folder itself stays as it is, so it keeps updating.
 *
 * Both are two folders down on purpose. VS Code looks for repositories in the folders right inside the project, and
 * would list the files of the plugins as changes the user has made.
 */

import fs from 'node:fs'
import path from 'node:path'

import { git, tryGit } from './git.mjs'

/** In a copy: the files plugins added to it, which Git does not know. */
export const RECORD_FILE = '.onw-plugin-files.json'

const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined

function isLink(file) {
    return fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
}

/** Links a folder. Junctions on Windows, which need no permission; they count as symbolic links for Node. */
function linkFolder(target, link) {
    if (isLink(link)) {
        if (path.resolve(path.dirname(link), fs.readlinkSync(link)) === path.resolve(target)) return
        fs.unlinkSync(link)
    } else if (exists(link)) {
        fs.rmSync(link, { recursive: true, force: true })
    }
    fs.symlinkSync(path.resolve(target), link, 'junction')
}

/** The links of node_modules described in dependencies.mjs. */
export function linkModules(webDir, copyDir) {
    fs.mkdirSync(path.join(copyDir, 'deps', 'node_modules'), { recursive: true })
    linkFolder(path.join(webDir, 'node_modules'), path.join(copyDir, 'node_modules'))
    linkFolder(path.join(copyDir, 'deps', 'node_modules'), path.join(copyDir, 'web', 'node_modules'))
}

async function isWorktree(copyDir) {
    if (!fs.existsSync(path.join(copyDir, '.git'))) return false
    const result = await tryGit(copyDir, ['rev-parse', '--show-toplevel'])
    return result.code === 0 && fs.realpathSync(result.stdout.toString('utf8').trim()) === fs.realpathSync(copyDir)
}

/** Deletes a copy. The links go first, so nothing can follow them into the real node_modules. */
export async function removeCopy(root, copyDir) {
    for (const link of [path.join(copyDir, 'web', 'node_modules'), path.join(copyDir, 'node_modules')]) {
        if (isLink(link)) fs.unlinkSync(link)
    }
    fs.rmSync(copyDir, { recursive: true, force: true, maxRetries: 3 })
    await git(root, ['worktree', 'prune'])
}

/** Brings a copy to the snapshot, creating it when needed. What was built in it stays. */
export async function prepareCopy(root, copyDir, snapshot) {
    if (await isWorktree(copyDir)) {
        removeWrittenFiles(copyDir)
        await git(copyDir, ['checkout', '--quiet', '--force', '--detach', snapshot.commit])
    } else {
        await removeCopy(root, copyDir)
        fs.mkdirSync(path.dirname(copyDir), { recursive: true })
        await git(root, ['worktree', 'add', '--quiet', '--force', '--detach', copyDir, snapshot.commit])
    }
    linkModules(path.join(root, 'web'), copyDir)
}

/** The files plugins added to the copy the last time: Git does not know them, so a checkout leaves them. */
function removeWrittenFiles(copyDir) {
    const record = path.join(copyDir, RECORD_FILE)
    if (!fs.existsSync(record)) return
    for (const file of JSON.parse(fs.readFileSync(record, 'utf8'))) {
        fs.rmSync(path.join(copyDir, file), { force: true })
        for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) {
            try {
                fs.rmdirSync(path.join(copyDir, dir))
            } catch {
                break
            }
        }
    }
    fs.rmSync(record)
}

/** Writes files over the copy: path -> { content }, a null content deletes. `record` remembers the new ones. */
export function writeFiles(copyDir, files, { tracked, record = true }) {
    if (record) {
        fs.writeFileSync(path.join(copyDir, RECORD_FILE), JSON.stringify([...files.keys()].filter((file) => !tracked.has(file))))
    }
    for (const [file, { content }] of files) {
        const target = path.join(copyDir, file)
        if (content === null) {
            fs.rmSync(target, { force: true })
            continue
        }
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, content)
    }
}
