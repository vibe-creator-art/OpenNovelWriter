import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { getPrismaClient } from '@/lib/db'
import type { ExternalWorkspaceState, WorkspaceLocation } from '@/lib/external-workspace'
import { writeAgentWorkspaceIndex } from '@/lib/server/agent-workspace-index'
import { loadEnabledAgent, resolveCoreAgentRoot } from '@/lib/server/agent/resources'
import { getNovelWorkspacePath, rebuildNovelWorkspace } from '@/lib/server/novel-workspace'

import { buildClientFiles, getMcpUrl } from './client-files'
import {
    assertSuitableFolder,
    assertUsableParent,
    deleteOldDrafts,
    DRAFTS_FOLDER,
    DRIVES,
    findNearestFolder,
    getDefaultParent,
    hasRoomFor,
    isRealFolder,
    isUnusedFolder,
    isWorkspaceOf,
    linkNovelFiles,
    listDrafts,
    listFolders,
    moveWorkspaceFolder,
    nameWorkspaceFolder,
    pickWorkspaceFolder,
    realPathOf,
    removeEmptyFolder,
    removeWorkspaceFiles,
    unlinkNovelFiles,
    WorkspacePathError,
    writeWorkspaceFiles,
    type WorkspaceFiles,
} from './folder'
import { collectWorkspaceSkills, SKILL_FOLDERS } from './skills'
import { createTurns } from './turns'

const RULES_FILE = 'AGENTS.md'
const INDEX_FILE = 'index.md'
/** Antigravity cuts a rules file off here. ChatGPT would at 32 KiB. */
const MAX_RULES_BYTES = 24_000

const db = () => getPrismaClient({ ensureModel: 'externalWorkspace' }).externalWorkspace
type WorkspaceRow = NonNullable<Awaited<ReturnType<ReturnType<typeof db>['findUnique']>>>
type Novel = { id: string; ownerId: string; title: string }

/** Everything that writes into the folder of one novel. */
const inTurn = createTurns()

export async function getExternalWorkspace(novel: Novel): Promise<ExternalWorkspaceState> {
    const row = await db().findUnique({ where: { novelId: novel.id } })
    return row ? describe(novel, row) : { made: false, path: await suggestFolder(novel) }
}

/**
 * Make the workspace of a novel, in the folder the author chose if there is one, or make every file of ours in the one
 * it has again. The novel's Markdown files are made anew from the database too, whatever has happened to them.
 */
export async function makeExternalWorkspace(novel: Novel, parent: string = getDefaultParent()): Promise<ExternalWorkspaceState> {
    const row = await inTurn(novel.id, async () => {
        const workspace = await db().findUnique({ where: { novelId: novel.id } }) ?? await createRow(novel, parent)
        await rebuildNovelWorkspace(novel.ownerId, novel.id)
        await fs.mkdir(workspace.path, { recursive: true })
        return writeFolder(novel, workspace)
    })
    return describe(novel, row)
}

/** Move the workspace into another folder, or make it there when it is gone. The token stays, so whoever opens it there is connected. */
export async function moveExternalWorkspace(novel: Novel, parent: string): Promise<ExternalWorkspaceState> {
    await inTurn(novel.id, async () => {
        const row = await db().findUnique({ where: { novelId: novel.id } })
        if (!row) return
        const folder = await findTarget(novel, row, await realPathOf(parent))
        if (folder !== row.path && await isRealFolder(row.path)) await moveWorkspaceFolder(row.path, folder)
        await writeFolder(novel, await db().update({ where: { id: row.id }, data: { path: folder } }))
    })
    return getExternalWorkspace(novel)
}

/** One folder on this machine, and what would come of choosing it. Without one it is where the workspace is now, or would be. */
export async function getWorkspaceLocation(novel: Novel, at?: string): Promise<WorkspaceLocation> {
    const row = await db().findUnique({ where: { novelId: novel.id } })
    const folder = at === DRIVES ? DRIVES : at === undefined
        ? await findNearestFolder(row ? path.dirname(row.path) : getDefaultParent())
        : await realPathOf(at)
    const location = { path: folder, home: os.homedir(), ...await listFolders(folder) }
    if (folder === DRIVES) return { ...location, target: null, problem: null, folder }
    try {
        const target = await findTarget(novel, row, folder)
        if (target === row?.path && await isRealFolder(target)) return { ...location, target: null, problem: 'here', folder: target }
        return { ...location, target, found: await isWorkspaceOf(target, getNovelWorkspacePath(novel.ownerId, novel.id)) }
    } catch (error) {
        if (!(error instanceof WorkspacePathError)) throw error
        return { ...location, target: null, problem: error.problem, folder: error.folder }
    }
}

/** The folder a workspace gets when the author chooses `parent` for it. */
async function findTarget(novel: Novel, row: WorkspaceRow | null, parent: string) {
    const others = await listOtherFolders(novel.id)
    if (!row) {
        const folder = await pickWorkspaceFolder(parent, nameWorkspaceFolder(novel), others, (candidate) => hasRoomFor(candidate, FIXED_FILES))
        await assertSuitableFolder(folder, others)
        await assertUsableParent(parent, null)
        return folder
    }
    const name = path.basename(row.path)
    const there = await isRealFolder(row.path)
    if (!there) {
        for (const folder of [parent, path.join(parent, name)]) {
            if (!(await isWorkspaceOf(folder, getNovelWorkspacePath(novel.ownerId, novel.id)))) continue
            await assertSuitableFolder(folder, others)
            return folder
        }
    }
    if (there && parent === path.dirname(row.path)) return row.path
    const workspaces = there ? [row.path, ...others] : others
    const folder = await pickWorkspaceFolder(parent, name, workspaces, isUnusedFolder)
    await assertSuitableFolder(folder, workspaces)
    await assertUsableParent(parent, there ? row.path : null)
    return folder
}

/** Take our files out of the folder and forget it. The drafts and whatever the author put there stay. */
export async function deleteExternalWorkspace(novelId: string) {
    await inTurn(novelId, async () => {
        const row = await db().findUnique({ where: { novelId } })
        if (!row) return
        await clearFolder(row)
        // Last, so that a folder that could not be cleared can be tried again.
        await db().delete({ where: { novelId } })
    })
}

/** Run `deleteNovel`, which takes the novel's workspace out of the database, and then clear the folder that belonged to it. */
export async function deleteNovelWithWorkspace(novelId: string, deleteNovel: () => Promise<unknown>) {
    await inTurn(novelId, async () => {
        const row = await db().findUnique({ where: { novelId } })
        await deleteNovel()
        if (row) await clearFolder(row).catch((error: unknown) => console.error(`Failed to clear the external workspace ${row.path}:`, error))
    })
}

export async function cleanDrafts(novel: Novel, names: readonly string[]): Promise<ExternalWorkspaceState> {
    const row = await db().findUnique({ where: { novelId: novel.id } })
    if (row) await deleteOldDrafts(row.path, names)
    return getExternalWorkspace(novel)
}

/** Bring the files up to date. There is no one to tell of a failure, and an agent works on with what is there. */
export async function refreshWorkspace(novelId: string) {
    try {
        await inTurn(novelId, async () => {
            const row = await db().findUnique({ where: { novelId }, include: { novel: { select: { id: true, ownerId: true, title: true } } } })
            if (row && await isRealFolder(row.path)) await writeFolder(row.novel, row)
        })
    } catch (error) {
        console.error('Failed to refresh an external workspace:', error)
    }
}

/** The same for every workspace, or for those of one author. */
export async function refreshAllWorkspaces(ownerId?: string) {
    try {
        const rows = await db().findMany({ where: { novel: { ownerId } }, select: { novelId: true } })
        for (const { novelId } of rows) await refreshWorkspace(novelId)
    } catch (error) {
        console.error('Failed to refresh the external workspaces:', error)
    }
}

/** Bring index.md in line with the novel. It is an aid: when that fails, whatever changed the novel has still succeeded. */
export async function refreshWorkspaceIndex(novelId: string) {
    try {
        await inTurn(novelId, async () => {
            const row = await db().findUnique({ where: { novelId }, include: { novel: { select: { ownerId: true } } } })
            if (row && await isRealFolder(row.path)) await writeIndex(row.novel.ownerId, row)
        })
    } catch (error) {
        console.error('Failed to refresh the index of an external workspace:', error)
    }
}

/** Have open editors load the novel again. Like the index it is an aid, and does not fail the change it follows. */
export async function countExternalWrite(novelId: string) {
    try {
        await db().updateMany({ where: { novelId }, data: { writes: { increment: 1 } } })
    } catch (error) {
        console.error('Failed to count a change through an external workspace:', error)
    }
}

const waiting = new Set<string>()

/** Run it in a second, once for everything that asks for it until then. */
function soon(key: string, run: () => Promise<void>) {
    if (waiting.has(key)) return
    waiting.add(key)
    setTimeout(() => {
        waiting.delete(key)
        void run()
    }, 1000).unref()
}

/** The novel is being written in. */
export const scheduleWorkspaceIndex = (novelId: string) => soon(`index ${novelId}`, () => refreshWorkspaceIndex(novelId))

/** The author's skills or their Agent have changed. A client reads both as it starts, before it connects, so they have to be there by then. */
export const scheduleWorkspacesOf = (ownerId: string) => soon(`library ${ownerId}`, () => refreshAllWorkspaces(ownerId))

async function listOtherFolders(novelId: string) {
    const rows = await db().findMany({ where: { NOT: { novelId } }, select: { path: true } })
    return rows.map((row) => row.path)
}

/** The files a new workspace has whatever the author's skills are. */
const FIXED_FILES = [RULES_FILE, INDEX_FILE, ...buildClientFiles({ url: '', token: '', novelFiles: '' }).keys()]

const suggestFolder = async (novel: Novel) =>
    pickWorkspaceFolder(getDefaultParent(), nameWorkspaceFolder(novel), await listOtherFolders(novel.id), (folder) => hasRoomFor(folder, FIXED_FILES))

async function createRow(novel: Novel, parent: string) {
    const token = randomBytes(32).toString('hex')
    const folder = await findTarget(novel, null, await realPathOf(parent))
    // First, so that no workspace is remembered whose folder could not be made.
    await fs.mkdir(folder, { recursive: true })
    return db().create({ data: { novelId: novel.id, path: folder, token } })
}

async function writeFolder(novel: Novel, row: WorkspaceRow) {
    const novelFiles = getNovelWorkspacePath(novel.ownerId, novel.id)
    const before = readFileList(row)
    const skills = await loadSkills(novel, row)
    const wanted: WorkspaceFiles = new Map([
        [RULES_FILE, { content: Buffer.from(await buildRules(novel.ownerId)), mode: 0o644 }],
        ...buildClientFiles({ url: getMcpUrl(), token: row.token, novelFiles: await fs.realpath(novelFiles) }),
        ...skills.files,
    ])
    // Written down before they are made: a run that is cut short leaves no file that nobody knows is ours.
    const names = [...wanted.keys(), INDEX_FILE]
    await saveFileList(row, [...new Set([...before, ...names])])
    await fs.mkdir(path.join(row.path, DRAFTS_FOLDER), { recursive: true })
    await linkNovelFiles(row.path, novelFiles)
    await writeWorkspaceFiles(row.path, wanted)
    await removeWorkspaceFiles(row.path, before.filter((name) => !names.includes(name)))
    await writeIndex(novel.ownerId, row)
    return saveFileList(row, names)
}

async function clearFolder(row: WorkspaceRow) {
    await unlinkNovelFiles(row.path)
    await removeWorkspaceFiles(row.path, readFileList(row))
    await removeEmptyFolder(path.join(row.path, DRAFTS_FOLDER))
    await removeEmptyFolder(row.path)
}

const writeIndex = (ownerId: string, row: WorkspaceRow) =>
    writeAgentWorkspaceIndex({ ownerId, novelId: row.novelId, filePath: path.join(row.path, INDEX_FILE) })

const readFileList = (row: WorkspaceRow) => JSON.parse(row.files) as string[]

async function saveFileList(row: WorkspaceRow, names: string[]) {
    const files = JSON.stringify(names.sort())
    if (files === row.files) return row
    return db().update({ where: { id: row.id }, data: { files } })
}

/** The rules for agents outside ONW, then the Agent the author has turned on in ONW. */
async function buildRules(ownerId: string) {
    const [rules, agent] = await Promise.all([
        fs.readFile(path.join(await resolveCoreAgentRoot(), 'AGENTS.external.md'), 'utf8'),
        loadEnabledAgent(ownerId),
    ])
    const notice = '<!-- 由 OpenNovelWriter 生成，会被覆盖，请勿直接编辑。要加规则，写在 ONW 的 Agent 设定里。 -->'
    const parts = [notice, rules.trim()]
    if (agent) parts.push('---', '以下是作者在 ONW 里启用的 Agent 设定。', agent.content.trim())
    return `${parts.join('\n\n')}\n`
}

async function loadSkills(novel: Novel, row: WorkspaceRow) {
    const ours = new Set(readFileList(row).map((name) => name.split('/').slice(0, 3).join('/')))
    const folders = await Promise.all(SKILL_FOLDERS.map(async (root) => {
        const names = await fs.readdir(path.join(row.path, root)).catch(() => [])
        return names.filter((name) => !ours.has(`${root}/${name}`))
    }))
    return collectWorkspaceSkills(novel.ownerId, folders.flat())
}

async function describe(novel: Novel, row: WorkspaceRow): Promise<ExternalWorkspaceState> {
    const [exists, drafts, skills, rules] = await Promise.all([
        isRealFolder(row.path),
        listDrafts(row.path),
        loadSkills(novel, row),
        buildRules(novel.ownerId),
    ])
    return {
        made: true,
        path: row.path,
        missing: !exists,
        skills: skills.names,
        skippedSkills: skills.skipped,
        rulesTooLong: Buffer.byteLength(rules) > MAX_RULES_BYTES,
        draftBytes: drafts.reduce((sum, draft) => sum + draft.bytes, 0),
        oldDrafts: drafts.filter((draft) => draft.old).map(({ name, bytes, modifiedAt }) => ({ name, bytes, modifiedAt: modifiedAt.toISOString() })),
    }
}
