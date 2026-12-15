import fs from 'fs/promises'
import path from 'path'

import { writeAgentWorkspaceIndex } from '@/lib/server/agent-workspace-index'
import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'
import { NOVEL_WORKSPACE_MATERIALS_DIR, ensureNovelWorkspace, getNovelWorkspacePath } from '@/lib/server/novel-workspace'
import { ensureManagedDirectorySymlink, ensureManagedFileSymlink } from '@/lib/server/managed-symlink'

const NOVEL_CONTEXT_DIR_NAME = 'novel'

/** The generated map of a session's workspace, at the root of the session folder. */
export const AGENT_WORKSPACE_INDEX_FILE_NAME = 'index.md'

/**
 * Folders of the novel workspace that a session links whole instead of file by file. The materials
 * hold a file per page of every imported book, thousands of them: linking and re-checking each one
 * on every turn would cost more than everything else in the workspace together.
 */
const WHOLE_LINKED_DIRS = new Set([NOVEL_WORKSPACE_MATERIALS_DIR])

export function getAgentSessionWorkspacesRoot() {
    return path.join(getOpenNovelWriterDataDir(), 'agent', 'sessions')
}

export function getAgentSessionWorkspacePath(ownerId: string, sessionId: string) {
    return path.join(getAgentSessionWorkspacesRoot(), ownerId, sessionId)
}

export async function ensureAgentSessionWorkspace(input: {
    ownerId: string
    novelId: string
    sessionId: string
}) {
    const sessionPath = getAgentSessionWorkspacePath(input.ownerId, input.sessionId)
    const novelContextPath = path.join(sessionPath, NOVEL_CONTEXT_DIR_NAME)
    const novelWorkspacePath = await ensureNovelWorkspace(input.ownerId, input.novelId)

    await fs.mkdir(path.join(sessionPath, 'artifacts'), { recursive: true })
    await fs.rm(novelContextPath, { recursive: true, force: true })
    await fs.mkdir(novelContextPath, { recursive: true })

    await linkNovelMarkdownContext(novelWorkspacePath, novelContextPath)
    await writeSessionIndex(input, sessionPath)

    return sessionPath
}

/**
 * Bring the session's novel/ links in line with the novel workspace without rebuilding it:
 * link files that appeared (a new chapter) and drop links whose file is gone (a deleted term).
 * A folder linked whole needs neither: what is in it is always what the novel workspace holds.
 * Runs at the start of every turn and after every ONW write tool, so index.md is written again
 * here: its numbers are current whenever the model can read them.
 */
export async function refreshAgentSessionNovelContext(input: {
    ownerId: string
    novelId: string
    sessionId: string
}) {
    const sessionPath = getAgentSessionWorkspacePath(input.ownerId, input.sessionId)
    const novelWorkspacePath = getNovelWorkspacePath(input.ownerId, input.novelId)
    const novelContextPath = path.join(sessionPath, NOVEL_CONTEXT_DIR_NAME)
    await fs.mkdir(novelContextPath, { recursive: true })
    await linkNovelMarkdownContext(novelWorkspacePath, novelContextPath)
    await pruneDanglingLinks(novelContextPath)
    await writeSessionIndex(input, sessionPath)
}

/**
 * index.md is an aid, so a failure to write it fails nothing: not the turn, and not a tool call that
 * has already changed the novel, which the model would answer by making the change again. A file that
 * could not be brought up to date is removed, so the model never works from old numbers.
 */
async function writeSessionIndex(input: { ownerId: string; novelId: string }, sessionPath: string) {
    const filePath = path.join(sessionPath, AGENT_WORKSPACE_INDEX_FILE_NAME)
    try {
        await writeAgentWorkspaceIndex({ ownerId: input.ownerId, novelId: input.novelId, filePath })
    } catch (error) {
        console.error('Writing the Agent workspace index failed:', error)
        await fs.chmod(filePath, 0o644).catch(() => {})
        await fs.rm(filePath, { force: true }).catch(() => {})
    }
}

async function pruneDanglingLinks(directory: string) {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
    await Promise.all(entries.map(async (entry) => {
        const entryPath = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            await pruneDanglingLinks(entryPath)
            return
        }
        if (entry.isSymbolicLink() && !(await fs.stat(entryPath).then(() => true, () => false))) {
            await fs.unlink(entryPath).catch(() => {})
        }
    }))
}

export async function deleteAgentSessionWorkspace(ownerId: string, sessionId: string) {
    await fs.rm(getAgentSessionWorkspacePath(ownerId, sessionId), {
        recursive: true,
        force: true,
    })
}

async function linkNovelMarkdownContext(novelWorkspacePath: string, novelContextPath: string) {
    await syncMarkdownTree(novelWorkspacePath, novelContextPath, novelWorkspacePath)
}

async function syncMarkdownTree(sourceRoot: string, destinationRoot: string, managedSourceRoot: string) {
    const entries = await fs.readdir(sourceRoot, { withFileTypes: true }).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    })

    await Promise.all(entries.map(async (entry) => {
        const source = path.join(sourceRoot, entry.name)
        const destination = path.join(destinationRoot, entry.name)

        if (entry.isDirectory()) {
            if (sourceRoot === managedSourceRoot && WHOLE_LINKED_DIRS.has(entry.name)) {
                await ensureManagedDirectorySymlink({ source, destination, managedSourceRoot })
                return
            }
            await fs.mkdir(destination, { recursive: true })
            await syncMarkdownTree(source, destination, managedSourceRoot)
            return
        }

        if ((!entry.isFile() && !entry.isSymbolicLink()) || !entry.name.endsWith('.md')) return
        await ensureManagedFileSymlink({
            source,
            destination,
            managedSourceRoot,
        })
    }))
}
