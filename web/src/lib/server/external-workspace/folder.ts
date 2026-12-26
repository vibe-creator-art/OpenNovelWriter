import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { WorkspacePathProblem } from '@/lib/external-workspace'
import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'
import { sanitizeSkillDirectoryName } from '@/lib/server/skill-document.cjs'

/** Files of a workspace by their path in its folder, written with /. */
export type WorkspaceFiles = Map<string, { content: Buffer; mode: number }>

const NOVEL_LINK = 'novel'
export const DRAFTS_FOLDER = 'artifacts'
/** Drafts nothing in them changed for this long are offered for deletion. */
const OLD_DRAFT_MS = 30 * 24 * 60 * 60 * 1000

/** Something OpenNovelWriter did not make is where it has to write. It is left alone, and the author told. */
export class WorkspaceBlockedError extends Error {
    constructor(readonly blockedPath: string) {
        super(`${blockedPath} was not made by OpenNovelWriter, so it was left as it is. Move it away and try again.`)
    }
}

/** The workspace cannot go where the author wants it. `folder` is the one that is in question. */
export class WorkspacePathError extends Error {
    constructor(readonly problem: WorkspacePathProblem, readonly folder: string) {
        super(`A workspace cannot go there (${problem}): ${folder}`)
    }
}

function ignoreMissing<T>(fallback: T) {
    return (error: unknown): T => {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return fallback
        throw error
    }
}

const statsOf = (filePath: string) => fs.lstat(filePath).catch(ignoreMissing(null))

/** A folder itself, not a link to one. */
export const isRealFolder = async (folder: string) => (await statsOf(folder))?.isDirectory() ?? false

/** The folders a file of the workspace is in, from the outermost: `a/b/c.md` is in `a` and `a/b`. */
function foldersOf(file: string) {
    const parts = file.split('/').slice(0, -1)
    return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** Where workspaces go when the author does not choose a place. */
export const getDefaultParent = () => path.join(os.homedir(), 'OpenNovelWriter-Workspaces')

export const nameWorkspaceFolder = (novel: { id: string; title: string }) =>
    `${sanitizeSkillDirectoryName(novel.title) || 'novel'}-${novel.id.slice(-6)}`

/** Whether `inner` is `outer` or lies in it. */
function contains(outer: string, inner: string) {
    const way = path.relative(outer, inner)
    return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way)
}

/**
 * The folder in `parent` for a workspace, with a number after its name when that one is not free. `workspaces` are the
 * folders of the ones there are.
 */
export async function pickWorkspaceFolder(parent: string, name: string, workspaces: readonly string[], isFree: (folder: string) => Promise<boolean>) {
    let folder = path.join(parent, name)
    for (let number = 2; workspaces.some((other) => contains(folder, other)) || !(await isFree(folder)); number += 1) {
        folder = path.join(parent, `${name}-${number}`)
    }
    return folder
}

/**
 * Whether a new workspace that has these files can be made there. A folder with other things in it will do: the drafts
 * of a workspace the author deleted are found again, and nothing of theirs is written over.
 */
export async function hasRoomFor(folder: string, files: Iterable<string>) {
    const stats = await statsOf(folder)
    if (stats && !stats.isDirectory()) return false
    const found = await Promise.all([...files, NOVEL_LINK].map((name) => statsOf(path.join(folder, name))))
    return found.every((entry) => entry === null)
}

/** Whether a workspace can be moved there: nothing is, or a folder with nothing in it but what the Finder leaves in one it has shown. */
export async function isUnusedFolder(folder: string) {
    const stats = await statsOf(folder)
    if (!stats) return true
    return stats.isDirectory() && (await fs.readdir(folder)).every((name) => name === '.DS_Store')
}

/** Whether this is a workspace of the novel with these files, which the author may have moved without ONW. */
export const isWorkspaceOf = async (folder: string, novelFiles: string) =>
    await fs.readlink(path.join(folder, NOVEL_LINK)).catch(() => null) === path.resolve(novelFiles)

/** With every link followed, also when the last folders are yet to be made. */
export async function realPathOf(filePath: string): Promise<string> {
    const real = await fs.realpath(filePath).catch(ignoreMissing(null))
    const parent = path.dirname(filePath)
    if (real !== null || parent === filePath) return real ?? filePath
    return path.join(await realPathOf(parent), path.basename(filePath))
}

/** Refuse a place where a workspace would do harm: among ONW's own files, or in another workspace, where an agent would get the rules and the token of both novels. */
export async function assertSuitableFolder(folder: string, workspaces: readonly string[]) {
    const [defaultParent, dataDir, program] = await Promise.all([getDefaultParent(), getOpenNovelWriterDataDir(), path.dirname(process.cwd())].map(realPathOf))
    if ([defaultParent, dataDir].some((own) => contains(folder, own)) || [dataDir, program].some((own) => contains(own, folder))) {
        throw new WorkspacePathError('reserved', folder)
    }
    const other = workspaces.find((workspace) => contains(workspace, folder))
    if (other) throw new WorkspacePathError('overlaps', other)
}

/** Refuse a folder ONW cannot put a workspace into. `from` is where it is now, if it is to be moved. */
export async function assertUsableParent(parent: string, from: string | null) {
    const stats = await fs.stat(parent).catch(ignoreMissing(null))
    // The default one is made when it is needed.
    if (!stats) return
    await fs.access(parent, fs.constants.W_OK).catch(() => { throw new WorkspacePathError('notWritable', parent) })
    if (from && (await fs.stat(from)).dev !== stats.dev) throw new WorkspacePathError('otherDisk', parent)
}

/** Move a workspace with everything in it to a folder that is not used. */
export async function moveWorkspaceFolder(from: string, to: string) {
    // Windows does not put a folder in place of another, not even of an empty one.
    if (await statsOf(to)) {
        await fs.rm(path.join(to, '.DS_Store'), { force: true })
        await fs.rmdir(to)
    }
    await fs.rename(from, to)
}

/** The folder itself or, when it is gone, the nearest one above it. */
export async function findNearestFolder(folder: string): Promise<string> {
    const parent = path.dirname(folder)
    return parent === folder || await isRealFolder(folder) ? folder : findNearestFolder(parent)
}

/** What the author sees of a folder as they look for a place: the folders in it, links to folders too, and the one above. */
export async function listFolders(folder: string) {
    if (folder === DRIVES) return { parent: null, folders: await listDrives() }
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => { throw new WorkspacePathError('unreadable', folder) })
    const isFolder = await Promise.all(entries.map(async (entry) => {
        if (entry.name.startsWith('.')) return false
        if (!entry.isSymbolicLink()) return entry.isDirectory()
        return fs.stat(path.join(folder, entry.name)).then((stats) => stats.isDirectory(), () => false)
    }))
    const names = entries.filter((_, index) => isFolder[index]).map((entry) => entry.name)
    const parent = path.dirname(folder)
    const top = process.platform === 'win32' ? DRIVES : null
    return {
        parent: parent === folder ? top : parent,
        folders: names.sort((left, right) => left.localeCompare(right, undefined, { numeric: true })).map((name) => ({ name, path: path.join(folder, name) })),
    }
}

/** What is above the drives of Windows. No folder has this path. */
export const DRIVES = ''

async function listDrives() {
    const drives = Array.from({ length: 26 }, (_, index) => `${String.fromCharCode(65 + index)}:\\`)
    const there = await Promise.all(drives.map((drive) => fs.access(drive).then(() => true, () => false)))
    return drives.filter((_, index) => there[index]).map((drive) => ({ name: drive, path: drive }))
}

/** Link the novel's own Markdown folder into the workspace. The link is absolute: the two are far apart, and either may be reached through a link. */
export async function linkNovelFiles(root: string, novelFiles: string) {
    const link = path.join(root, NOVEL_LINK)
    const target = path.resolve(novelFiles)
    const stats = await statsOf(link)
    if (stats && !stats.isSymbolicLink()) throw new WorkspaceBlockedError(link)
    if (stats) {
        if (path.resolve(root, await fs.readlink(link)) === target) return
        await fs.unlink(link)
    }
    // Windows links a folder without special rights only as a junction.
    await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
}

export async function unlinkNovelFiles(root: string) {
    const link = path.join(root, NOVEL_LINK)
    if ((await statsOf(link))?.isSymbolicLink()) await fs.unlink(link)
}

/** Write the files that are not there yet or say something else. A client may be reading them, so each is replaced whole. */
export async function writeWorkspaceFiles(root: string, files: WorkspaceFiles) {
    const checked = new Set<string>()
    for (const [name, file] of files) {
        for (const folder of foldersOf(name)) {
            if (checked.has(folder)) continue
            const folderPath = path.join(root, folder)
            await fs.mkdir(folderPath).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'EEXIST') throw error
            })
            // Through a link, such as .claude linked to ~/.claude, this would write over files somewhere else.
            if (!(await isRealFolder(folderPath))) throw new WorkspaceBlockedError(folderPath)
            checked.add(folder)
        }
        await replaceFile(path.join(root, name), file)
    }
}

async function replaceFile(filePath: string, { content, mode }: { content: Buffer; mode: number }) {
    const stats = await statsOf(filePath)
    if (stats?.isDirectory()) throw new WorkspaceBlockedError(filePath)
    // Windows keeps no more of a mode than whether a file is read-only.
    const sameMode = process.platform === 'win32' || (Number(stats?.mode) & 0o777) === mode
    if (stats?.isFile() && sameMode && stats.size === content.length && content.equals(await fs.readFile(filePath))) return

    const partialPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomUUID()}.partial`)
    try {
        await fs.writeFile(partialPath, content, { mode })
        await fs.chmod(partialPath, mode)
        await fs.rename(partialPath, filePath)
    } finally {
        await fs.rm(partialPath, { force: true })
    }
}

/** Take away files OpenNovelWriter wrote, and the folders they leave empty. Whatever else is there stays. */
export async function removeWorkspaceFiles(root: string, files: Iterable<string>) {
    const folders = new Set<string>()
    for (const name of files) {
        const above = foldersOf(name)
        const real = await Promise.all(above.map((folder) => isRealFolder(path.join(root, folder))))
        if (real.includes(false)) continue
        for (const folder of above) folders.add(folder)
        const filePath = path.join(root, name)
        const stats = await statsOf(filePath)
        if (!stats || stats.isDirectory()) continue
        // index.md is read-only, and Windows does not delete such a file.
        if (stats.isFile()) await fs.chmod(filePath, 0o644)
        await fs.rm(filePath, { force: true })
    }
    // The deepest first.
    for (const folder of [...folders].sort((left, right) => right.length - left.length)) await removeEmptyFolder(path.join(root, folder))
}

export async function removeEmptyFolder(folder: string) {
    await fs.rmdir(folder).catch((error: NodeJS.ErrnoException) => {
        if (!['ENOENT', 'ENOTDIR', 'ENOTEMPTY', 'EEXIST'].includes(error.code ?? '')) throw error
    })
}

type Draft = { name: string; bytes: number; modifiedAt: Date; old: boolean }

/** What lies in artifacts/, each task's folder with the size of everything in it and the last time any of it changed. */
export async function listDrafts(root: string): Promise<Draft[]> {
    const folder = path.join(root, DRAFTS_FOLDER)
    if (!(await isRealFolder(folder))) return []
    const names = (await fs.readdir(folder)).filter((name) => !name.startsWith('.'))
    const drafts = await Promise.all(names.map(async (name) => {
        const { bytes, modified } = await measure(path.join(folder, name))
        return { name, bytes, modifiedAt: new Date(modified), old: Date.now() - modified > OLD_DRAFT_MS }
    }))
    return drafts.sort((left, right) => left.modifiedAt.getTime() - right.modifiedAt.getTime())
}

async function measure(filePath: string): Promise<{ bytes: number; modified: number }> {
    const stats = await statsOf(filePath)
    // Gone since it was listed: as new as can be, so that nothing is done about it.
    if (!stats) return { bytes: 0, modified: Date.now() }
    if (!stats.isDirectory()) return { bytes: stats.size, modified: stats.mtimeMs }
    let bytes = 0
    let modified = stats.mtimeMs
    for (const name of await fs.readdir(filePath)) {
        const inside = await measure(path.join(filePath, name))
        bytes += inside.bytes
        modified = Math.max(modified, inside.modified)
    }
    return { bytes, modified }
}

/** Delete the drafts the author was shown and agreed to. One that has changed since then is no longer old, and stays. */
export async function deleteOldDrafts(root: string, names: readonly string[]) {
    for (const draft of await listDrafts(root)) {
        if (draft.old && names.includes(draft.name)) await fs.rm(path.join(root, DRAFTS_FOLDER, draft.name), { recursive: true, force: true })
    }
}
