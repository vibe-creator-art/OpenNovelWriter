import fs from 'fs/promises'
import path from 'path'
import { createRequire } from 'module'

import { getPrismaClient } from '@/lib/db'
import { markdownToPlainText } from '@/lib/markdown/plain-text'
import type { MaterialFormat } from '@/lib/materials'
import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'
import { syncMaterialsProjection } from '@/lib/server/material-projection'
import { getTermStateEntries } from '@/lib/term-state'
import { getStoryStatePending, getStoryStateSnapshot } from '@/lib/server/story-state'
import { STORY_STATE_PROJECTION_FILES, buildStoryStateProjection } from '@/lib/server/story-state-projection'

const prisma = getPrismaClient({ ensureModel: 'novel' })
const require = createRequire(import.meta.url)
const {
    buildNovelWorkspaceOutlineMarkdown,
    buildNovelWorkspaceChapterListMarkdown,
    buildNovelWorkspaceChapterMarkdown,
    buildNovelWorkspaceSnippetIndexMarkdown,
    buildNovelWorkspaceSnippetMarkdown,
    buildNovelWorkspaceDetailedOutlineMarkdown,
} = require('./novel-workspace-projection.cjs') as {
    buildNovelWorkspaceOutlineMarkdown: (novel: NovelWorkspaceOutlineInput) => string
    buildNovelWorkspaceChapterListMarkdown: (novel: NovelWorkspaceIndexInput) => string
    buildNovelWorkspaceChapterMarkdown: (chapter: NovelWorkspaceChapterInput) => string
    buildNovelWorkspaceSnippetIndexMarkdown: (novel: NovelWorkspaceSnippetIndexInput) => string
    buildNovelWorkspaceSnippetMarkdown: (snippet: NovelWorkspaceSnippetProjectionInput) => string
    buildNovelWorkspaceDetailedOutlineMarkdown: (input: NovelWorkspaceDetailedOutlineInput) => string
}
const {
    getNovelWorkspaceTermFileName,
    assignUniqueTermFileNames,
    buildTermProjectionSnapshots,
} = require('./novel-workspace-terms.cjs') as {
    getNovelWorkspaceTermFileName: (title: string) => string
    assignUniqueTermFileNames: (terms: Array<{ id: string; title: string }>) => Map<string, string>
    buildTermProjectionSnapshots: (input: {
        language: string | null
        state: unknown
    }) => TermProjectionSnapshot[]
}

type TermProjectionSnapshot = {
    term: { id: string; title: string }
    fileName: string
    markdown: string
}

export { getNovelWorkspaceTermFileName, assignUniqueTermFileNames }

const OUTLINE_FILE_NAME = 'outline.md'
const CHAPTER_LIST_FILE_NAME = 'chapters.md'
const SNIPPET_INDEX_FILE_NAME = 'snippets.md'
const CHAPTERS_DIR_NAME = 'chapters'
const TERMS_DIR_NAME = 'terms'
const SNIPPETS_DIR_NAME = 'snippets'
/** The folder of a novel workspace that holds the reference materials. */
export const NOVEL_WORKSPACE_MATERIALS_DIR = 'materials'
const STORY_STATE_DIR_NAME = 'story-state'
const DETAILED_OUTLINE_DIR_NAME = 'DetailedOutline'
const DETAILED_OUTLINE_CHAPTERS_DIR_NAME = 'chapters'
const DETAILED_OUTLINE_ACTS_DIR_NAME = 'acts'
/** How many chapter files a workspace sync reads from the database and writes at a time. */
const CHAPTER_WRITE_BATCH_SIZE = 100

// Projection rebuilds remove and recreate directories, so mutations for one novel must run in order.
const novelWorkspaceSyncTails = new Map<string, Promise<void>>()

type NovelWorkspaceOutlineInput = {
    title: string
    language: string | null
    acts: Array<{
        number: number
        title: string | null
        summary: string | null
    }>
    chapters: Array<{
        id: string
        title: string
        actNumber: number
        order: number
        summary: string | null
    }>
}

type NovelWorkspaceIndexInput = {
    title: string
    language: string | null
    acts: Array<{ number: number; title: string | null }>
    chapters: Array<{
        id: string
        title: string
        actNumber: number
        order: number
        wordCount: number
    }>
}

type NovelWorkspaceChapterInput = {
    id: string
    title: string
    language: string | null
    summary: string | null
    content: string
}

type NovelWorkspaceSnippetInput = {
    id: string
    title: string
    /** The snippet's Markdown, projected as written. */
    content: string
    /** The Markdown as plain text, for the index preview and the untitled-snippet heading. */
    plainText: string
    pinned: boolean
    createdAt: string
    updatedAt: string
}

type NovelWorkspaceSnippetIndexInput = {
    title: string
    language: string | null
    snippets: NovelWorkspaceSnippetInput[]
}

type NovelWorkspaceSnippetProjectionInput = {
    language: string | null
    snippet: NovelWorkspaceSnippetInput
}

type NovelWorkspaceDetailedOutlineInput = {
    language: string | null
    kind: 'chapter' | 'act'
    outlineId: string
    chapterId?: string
    actNumber?: number
    chapterNumber?: number
    title: string | null
    content: string
}

export function getNovelWorkspacesRoot() {
    return path.join(getOpenNovelWriterDataDir(), 'agent', 'novels')
}

export function getNovelWorkspacePath(ownerId: string, novelId: string) {
    return path.join(getNovelWorkspacesRoot(), ownerId, novelId)
}

export function getNovelWorkspaceOutlinePath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, OUTLINE_FILE_NAME)
}

export function getNovelWorkspaceChaptersPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, CHAPTERS_DIR_NAME)
}

export function getNovelWorkspaceChapterPath(ownerId: string, novelId: string, chapterId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, CHAPTERS_DIR_NAME, `${chapterId}.md`)
}

export function getNovelWorkspaceTermsPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, TERMS_DIR_NAME)
}

export function getNovelWorkspaceSnippetIndexPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, SNIPPET_INDEX_FILE_NAME)
}

export function getNovelWorkspaceSnippetsPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, SNIPPETS_DIR_NAME)
}

export function getNovelWorkspaceSnippetPath(ownerId: string, novelId: string, snippetId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, SNIPPETS_DIR_NAME, `${snippetId}.md`)
}

export function getNovelWorkspaceMaterialsPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, NOVEL_WORKSPACE_MATERIALS_DIR)
}

export function getNovelWorkspaceTermPath(ownerId: string, novelId: string, title: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, TERMS_DIR_NAME, getNovelWorkspaceTermFileName(title))
}

export function getNovelWorkspaceDetailedOutlinesPath(ownerId: string, novelId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, DETAILED_OUTLINE_DIR_NAME)
}

export function getNovelWorkspaceDetailedOutlineChapterPath(ownerId: string, novelId: string, chapterId: string) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, DETAILED_OUTLINE_DIR_NAME, DETAILED_OUTLINE_CHAPTERS_DIR_NAME, `${chapterId}.md`)
}

export function getNovelWorkspaceDetailedOutlineActPath(ownerId: string, novelId: string, actNumber: number) {
    return getNovelWorkspaceProjectionPath(ownerId, novelId, DETAILED_OUTLINE_DIR_NAME, DETAILED_OUTLINE_ACTS_DIR_NAME, `${actNumber}.md`)
}

/**
 * Resolve every active term of a novel to its workspace file name (collision-free). Used by the
 * Agent message route to rewrite `@term` mentions into a read instruction pointing at the exact
 * `novel/terms/<file>.md`. Returns an empty map when the novel has no term state.
 */
export async function getNovelWorkspaceTermFileMap(
    ownerId: string,
    novelId: string
): Promise<Map<string, { title: string; fileName: string }>> {
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: { termState: { select: { stateJson: true } } },
    })
    const entries = getTermStateEntries(parseMaybeJson(novel?.termState?.stateJson))
        .filter((entry) => entry.archived !== true)
        .map((entry) => ({
            id: typeof entry.id === 'string' ? entry.id.trim() : '',
            title: typeof entry.title === 'string' ? entry.title.trim() : '',
        }))
        .filter((entry) => entry.id && entry.title)
    const fileNameById = assignUniqueTermFileNames(entries)
    const out = new Map<string, { title: string; fileName: string }>()
    for (const { id, title } of entries) {
        const fileName = fileNameById.get(id)
        if (fileName) out.set(id, { title, fileName })
    }
    return out
}

export async function deleteNovelWorkspace(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, async () => {
        await fs.rm(getNovelWorkspacePath(ownerId, novelId), {
            recursive: true,
            force: true,
        })
    })
}

async function ensureNovelWorkspaceUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    await Promise.all([
        syncNovelWorkspaceOutlineUnlocked(ownerId, novelId),
        syncNovelWorkspaceSnippetsUnlocked(ownerId, novelId),
        syncNovelWorkspaceDetailedOutlinesUnlocked(ownerId, novelId),
        syncNovelWorkspaceMaterialsUnlocked(ownerId, novelId),
        syncNovelWorkspaceStoryStateUnlocked(ownerId, novelId),
        completeNovelWorkspaceChaptersUnlocked(ownerId, novelId),
        completeNovelWorkspaceTermsUnlocked(ownerId, novelId),
    ])
    // Every Markdown file at the top level is linked into each session's novel/, so the top level
    // holds these three and nothing else.
    await removeUnexpectedMarkdownFiles(workspacePath, [OUTLINE_FILE_NAME, CHAPTER_LIST_FILE_NAME, SNIPPET_INDEX_FILE_NAME])

    return workspacePath
}

export async function ensureNovelWorkspaces(ownerId: string, novelIds: string[]) {
    await Promise.all(novelIds.map((novelId) => ensureNovelWorkspace(ownerId, novelId)))
}

export async function ensureNovelWorkspace(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => ensureNovelWorkspaceUnlocked(ownerId, novelId))
}

export async function syncNovelWorkspaceOutline(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceOutlineUnlocked(ownerId, novelId))
}

export async function syncNovelWorkspaceDetailedOutlines(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceDetailedOutlinesUnlocked(ownerId, novelId))
}

export async function syncNovelWorkspaceChapter(ownerId: string, novelId: string, chapterId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceChapterUnlocked(ownerId, novelId, chapterId))
}

export async function syncNovelWorkspaceTerms(
    ownerId: string,
    novelId: string,
    options?: {
        previousState?: unknown
        nextState?: unknown
    }
) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceTermsUnlocked(ownerId, novelId, options))
}

export async function syncNovelWorkspaceSnippets(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceSnippetsUnlocked(ownerId, novelId))
}

export async function syncNovelWorkspaceSnippet(ownerId: string, novelId: string, snippetId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceSnippetUnlocked(ownerId, novelId, snippetId))
}

export async function syncNovelWorkspaceMaterials(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceMaterialsUnlocked(ownerId, novelId))
}

export async function syncNovelWorkspaceStoryState(ownerId: string, novelId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => syncNovelWorkspaceStoryStateUnlocked(ownerId, novelId))
}

export async function removeNovelWorkspaceChapter(ownerId: string, novelId: string, chapterId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => removeNovelWorkspaceChapterUnlocked(ownerId, novelId, chapterId))
}

export async function removeNovelWorkspaceSnippet(ownerId: string, novelId: string, snippetId: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => removeNovelWorkspaceSnippetUnlocked(ownerId, novelId, snippetId))
}

export async function removeNovelWorkspaceTerm(ownerId: string, novelId: string, title: string) {
    return withNovelWorkspaceSyncLock(ownerId, novelId, () => removeNovelWorkspaceTermUnlocked(ownerId, novelId, title))
}

async function syncNovelWorkspaceOutlineUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            title: true,
            language: true,
            acts: {
                select: {
                    number: true,
                    title: true,
                    summary: true,
                },
            },
            chapters: {
                select: {
                    id: true,
                    title: true,
                    actNumber: true,
                    order: true,
                    summary: true,
                },
            },
        },
    })

    if (!novel) return null

    const outlinePath = path.join(workspacePath, OUTLINE_FILE_NAME)
    await writeReadonlyProjectionFile(outlinePath, buildNovelWorkspaceOutlineMarkdown(novel))
    await syncNovelWorkspaceChapterListUnlocked(ownerId, novelId)

    return outlinePath
}

/**
 * chapters.md lists every chapter with its word count, so it is rewritten with the outline and
 * with every chapter file.
 */
async function syncNovelWorkspaceChapterListUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            title: true,
            language: true,
            acts: { select: { number: true, title: true } },
            chapters: {
                select: {
                    id: true,
                    title: true,
                    actNumber: true,
                    order: true,
                    wordCount: true,
                },
            },
        },
    })
    if (!novel) return
    await writeReadonlyProjectionFile(path.join(workspacePath, CHAPTER_LIST_FILE_NAME), buildNovelWorkspaceChapterListMarkdown(novel))
}

/**
 * Materialize each chapter/act detailed outline (细纲) as a read-only Markdown file under
 * `novel/DetailedOutline/{chapters,acts}/`. Only outlines with non-empty content get a file.
 * Full rebuild: the folder is wiped first, so emptied/deleted outlines disappear automatically.
 */
async function syncNovelWorkspaceDetailedOutlinesUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            language: true,
            acts: { select: { number: true, title: true } },
            chapters: { select: { id: true, title: true, actNumber: true, order: true } },
            outlines: { select: { id: true, type: true, actNumber: true, chapterId: true, content: true } },
        },
    })
    if (!novel) return null

    const rootPath = path.join(workspacePath, DETAILED_OUTLINE_DIR_NAME)
    await fs.rm(rootPath, { recursive: true, force: true })

    const sortedChapters = [...novel.chapters].sort((left, right) => {
        if (left.actNumber !== right.actNumber) return left.actNumber - right.actNumber
        if (left.order !== right.order) return left.order - right.order
        return left.id.localeCompare(right.id)
    })
    const chapterNumberById = new Map<string, number>()
    sortedChapters.forEach((chapter, index) => chapterNumberById.set(chapter.id, index + 1))
    const chapterById = new Map(novel.chapters.map((chapter) => [chapter.id, chapter]))
    const actTitleByNumber = new Map<number, string | null>()
    for (const act of novel.acts) actTitleByNumber.set(act.number, act.title)

    const written: string[] = []
    for (const outline of novel.outlines) {
        // No readable text means a word count of 0, which the Agent message route treats as a blank outline.
        if (!markdownToPlainText(outline.content)) continue

        if (outline.type === 'CHAPTER') {
            if (!outline.chapterId) continue
            const chapter = chapterById.get(outline.chapterId)
            if (!chapter) continue
            const filePath = path.join(rootPath, DETAILED_OUTLINE_CHAPTERS_DIR_NAME, `${chapter.id}.md`)
            await writeReadonlyProjectionFile(filePath, buildNovelWorkspaceDetailedOutlineMarkdown({
                language: novel.language,
                kind: 'chapter',
                outlineId: outline.id,
                chapterId: chapter.id,
                chapterNumber: chapterNumberById.get(chapter.id) ?? chapter.order,
                title: chapter.title,
                content: outline.content,
            }))
            written.push(filePath)
        } else if (outline.type === 'ACT') {
            if (outline.actNumber == null) continue
            const filePath = path.join(rootPath, DETAILED_OUTLINE_ACTS_DIR_NAME, `${outline.actNumber}.md`)
            await writeReadonlyProjectionFile(filePath, buildNovelWorkspaceDetailedOutlineMarkdown({
                language: novel.language,
                kind: 'act',
                outlineId: outline.id,
                actNumber: outline.actNumber,
                title: actTitleByNumber.get(outline.actNumber) ?? null,
                content: outline.content,
            }))
            written.push(filePath)
        }
    }

    return { rootPath, written }
}

async function syncNovelWorkspaceChapterUnlocked(ownerId: string, novelId: string, chapterId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            language: true,
            chapters: {
                where: { id: chapterId },
                select: {
                    id: true,
                    title: true,
                    summary: true,
                    content: true,
                },
            },
        },
    })

    if (!novel) return null
    const chapter = novel?.chapters[0] ?? null
    if (!chapter) return null

    const chapterPath = await writeNovelWorkspaceChapterFile(workspacePath, novel.language, chapter)
    await syncNovelWorkspaceChapterListUnlocked(ownerId, novelId)

    return chapterPath
}

async function writeNovelWorkspaceChapterFile(
    workspacePath: string,
    language: string | null,
    chapter: { id: string; title: string; summary: string | null; content: string }
) {
    const chapterPath = path.join(workspacePath, CHAPTERS_DIR_NAME, `${chapter.id}.md`)
    await writeReadonlyProjectionFile(chapterPath, buildNovelWorkspaceChapterMarkdown({
        id: chapter.id,
        title: chapter.title,
        language,
        summary: chapter.summary,
        content: chapter.content,
    }))
    return chapterPath
}

/**
 * Make chapters/ hold one file per chapter of the novel: remove the files of chapters that are gone and
 * write the ones that are missing. Saving a chapter writes only that chapter's file, so nothing else
 * repairs a folder that lost files: one a data step removed and a single save then created again, or one
 * whose first full write was cut short. A file that is there is taken as current. A step that changes
 * what every file says removes the folder (or the files), and they are written again here.
 * chapters.md is not written: it comes from the database, with the outline, in the same workspace sync.
 */
async function completeNovelWorkspaceChaptersUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: { language: true, chapters: { select: { id: true } } },
    })
    if (!novel) return null

    const chaptersPath = path.join(workspacePath, CHAPTERS_DIR_NAME)
    const missing = await removeUnexpectedMarkdownFiles(chaptersPath, novel.chapters.map((chapter) => `${chapter.id}.md`))
    const missingIds = missing.map((fileName) => fileName.slice(0, -'.md'.length))
    // In batches: a long novel's prose is not all held in memory at once, and the id list of one query stays short.
    for (let start = 0; start < missingIds.length; start += CHAPTER_WRITE_BATCH_SIZE) {
        const chapters = await prisma.chapter.findMany({
            where: { novelId, id: { in: missingIds.slice(start, start + CHAPTER_WRITE_BATCH_SIZE) } },
            select: { id: true, title: true, summary: true, content: true },
        })
        await Promise.all(chapters.map((chapter) => writeNovelWorkspaceChapterFile(workspacePath, novel.language, chapter)))
    }

    return chaptersPath
}

/**
 * Make terms/ hold one file per active term, the way completeNovelWorkspaceChaptersUnlocked does for
 * chapters: saving the terms writes only the files of the terms that changed.
 */
async function completeNovelWorkspaceTermsUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: { language: true, termState: { select: { stateJson: true } } },
    })
    if (!novel) return null

    const termsPath = path.join(workspacePath, TERMS_DIR_NAME)
    const snapshots = buildTermProjectionSnapshots({
        language: novel.language,
        state: parseMaybeJson(novel.termState?.stateJson),
    })
    const missing = new Set(await removeUnexpectedMarkdownFiles(termsPath, snapshots.map((snapshot) => snapshot.fileName)))
    await Promise.all(snapshots
        .filter((snapshot) => missing.has(snapshot.fileName))
        .map((snapshot) => writeReadonlyProjectionFile(path.join(termsPath, snapshot.fileName), snapshot.markdown)))

    return termsPath
}

async function syncNovelWorkspaceTermsUnlocked(
    ownerId: string,
    novelId: string,
    options?: {
        previousState?: unknown
        nextState?: unknown
    }
) {
    await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            language: true,
            termState: {
                select: {
                    stateJson: true,
                },
            },
        },
    })

    if (!novel) return null

    const previousState = options?.previousState ?? null
    const nextState = options?.nextState ?? parseMaybeJson(novel.termState?.stateJson)
    const nextSnapshots = buildTermProjectionSnapshots({
        language: novel.language,
        state: nextState,
    })
    const previousSnapshots = previousState
        ? buildTermProjectionSnapshots({
              language: novel.language,
              state: previousState,
          })
        : []

    const previousById = new Map(previousSnapshots.map((snapshot) => [snapshot.term.id, snapshot] as const))
    const nextById = new Map(nextSnapshots.map((snapshot) => [snapshot.term.id, snapshot] as const))
    const termsPath = getNovelWorkspaceTermsPath(ownerId, novelId)
    await fs.mkdir(termsPath, { recursive: true })

    await Promise.all(
        previousSnapshots
            .filter((snapshot) => !nextById.has(snapshot.term.id))
            .map((snapshot) => removeWorkspaceFile(path.join(termsPath, snapshot.fileName)))
    )

    await Promise.all(
        nextSnapshots.map(async (snapshot) => {
            const previous = previousById.get(snapshot.term.id) ?? null
            const filePath = path.join(termsPath, snapshot.fileName)
            const previousFilePath = previous ? path.join(termsPath, previous.fileName) : null
            if (previous && previousFilePath === filePath && previous.markdown === snapshot.markdown) {
                return filePath
            }

            if (previousFilePath && previousFilePath !== filePath) {
                await removeWorkspaceFile(previousFilePath)
            }

            await writeReadonlyProjectionFile(filePath, snapshot.markdown)
            return filePath
        })
    )

    return termsPath
}

async function syncNovelWorkspaceSnippetsUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            title: true,
            language: true,
            snippets: {
                orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
                select: {
                    id: true,
                    title: true,
                    content: true,
                    pinned: true,
                    createdAt: true,
                    updatedAt: true,
                },
            },
        },
    })

    if (!novel) return null

    const snippetsPath = getNovelWorkspaceSnippetsPath(ownerId, novelId)
    await fs.mkdir(snippetsPath, { recursive: true })

    const snippets = novel.snippets.map(toSnippetProjectionInput)
    const indexPath = path.join(workspacePath, SNIPPET_INDEX_FILE_NAME)
    const snippetPaths = await Promise.all(snippets.map(async (snippet) => {
        const snippetPath = path.join(snippetsPath, `${snippet.id}.md`)
        await writeReadonlyProjectionFile(snippetPath, buildNovelWorkspaceSnippetMarkdown({
            language: novel.language,
            snippet,
        }))
        return snippetPath
    }))

    await writeReadonlyProjectionFile(indexPath, buildNovelWorkspaceSnippetIndexMarkdown({
        title: novel.title,
        language: novel.language,
        snippets,
    }))

    return {
        indexPath,
        snippetPaths,
    }
}

async function syncNovelWorkspaceSnippetUnlocked(ownerId: string, novelId: string, snippetId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            title: true,
            language: true,
            snippets: {
                orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }, { createdAt: 'desc' }],
                select: {
                    id: true,
                    title: true,
                    content: true,
                    pinned: true,
                    createdAt: true,
                    updatedAt: true,
                },
            },
        },
    })

    if (!novel) return null

    const snippets = novel.snippets.map(toSnippetProjectionInput)
    const snippet = snippets.find((item) => item.id === snippetId) ?? null
    if (!snippet) return null

    const indexPath = path.join(workspacePath, SNIPPET_INDEX_FILE_NAME)
    const snippetPath = getNovelWorkspaceSnippetPath(ownerId, novelId, snippetId)
    await Promise.all([
        writeReadonlyProjectionFile(snippetPath, buildNovelWorkspaceSnippetMarkdown({
            language: novel.language,
            snippet,
        })),
        writeReadonlyProjectionFile(indexPath, buildNovelWorkspaceSnippetIndexMarkdown({
            title: novel.title,
            language: novel.language,
            snippets,
        })),
    ])

    return snippetPath
}

/**
 * Project the novel's reference materials (资料) under `materials/`: an index.md listing them, and
 * for each one a folder with its text split into the reader's pages (see material-projection.ts).
 * A material's folder is built once and kept, so this costs little when nothing has changed; it
 * runs with every workspace sync and whenever a material is imported, renamed, given a note or
 * deleted.
 */
async function syncNovelWorkspaceMaterialsUnlocked(ownerId: string, novelId: string) {
    await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            language: true,
            materials: {
                orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
                select: { id: true, name: true, note: true, format: true },
            },
        },
    })
    if (!novel) return null

    return syncMaterialsProjection({
        directory: getNovelWorkspaceMaterialsPath(ownerId, novelId),
        language: novel.language,
        // Only the import route writes the format, and only a MaterialFormat.
        materials: novel.materials.map((material) => ({ ...material, format: material.format as MaterialFormat })),
        loadContent: async (id) => {
            const material = await prisma.material.findFirst({ where: { id, novelId }, select: { content: true } })
            return material ? material.content : null
        },
        writeFile: writeReadonlyProjectionFile,
    })
}

/**
 * Project the novel's Story State under `story-state/`: exactly the files of STORY_STATE_PROJECTION_FILES.
 * Anything else in the folder is removed, so the Agent never searches a file nothing keeps up to date. Runs
 * with every workspace sync and after every Story State write.
 */
async function syncNovelWorkspaceStoryStateUnlocked(ownerId: string, novelId: string) {
    const workspacePath = await ensureNovelWorkspaceDirectory(ownerId, novelId)
    const novel = await prisma.novel.findFirst({ where: { id: novelId, ownerId }, select: { id: true } })
    if (!novel) return null

    const scope = { ownerId, novelId }
    const [snapshot, pending] = await Promise.all([
        getStoryStateSnapshot(prisma, scope),
        getStoryStatePending(prisma, scope),
    ])
    const files = buildStoryStateProjection(snapshot, pending)
    const storyStatePath = path.join(workspacePath, STORY_STATE_DIR_NAME)
    const kept = new Set<string>(STORY_STATE_PROJECTION_FILES)
    const entries = await fs.readdir(storyStatePath, { withFileTypes: true }).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    })
    await Promise.all(entries
        .filter((entry) => !kept.has(entry.name))
        .map((entry) => {
            const entryPath = path.join(storyStatePath, entry.name)
            return entry.isDirectory() ? fs.rm(entryPath, { recursive: true, force: true }) : removeWorkspaceFile(entryPath)
        }))
    await Promise.all(STORY_STATE_PROJECTION_FILES.map((name) =>
        writeReadonlyProjectionFile(path.join(storyStatePath, name), files[name])))
    return storyStatePath
}

async function removeNovelWorkspaceChapterUnlocked(ownerId: string, novelId: string, chapterId: string) {
    const chapterPath = getNovelWorkspaceChapterPath(ownerId, novelId, chapterId)
    await fs.rm(chapterPath, {
        force: true,
    })
    await syncNovelWorkspaceChapterListUnlocked(ownerId, novelId)
    return chapterPath
}

async function removeNovelWorkspaceSnippetUnlocked(ownerId: string, novelId: string, snippetId: string) {
    const snippetPath = getNovelWorkspaceSnippetPath(ownerId, novelId, snippetId)
    await removeWorkspaceFile(snippetPath)
    await syncNovelWorkspaceSnippetsUnlocked(ownerId, novelId)
    return snippetPath
}

async function removeNovelWorkspaceTermUnlocked(ownerId: string, novelId: string, title: string) {
    const termPath = getNovelWorkspaceTermPath(ownerId, novelId, title)
    await fs.rm(termPath, {
        force: true,
    })
    return termPath
}

export async function writeReadonlyProjectionFile(filePath: string, content: string) {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.chmod(filePath, 0o644).catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    })
    await fs.writeFile(filePath, content, 'utf8')
    await fs.chmod(filePath, 0o444)
}

async function removeWorkspaceFile(filePath: string) {
    await fs.chmod(filePath, 0o644).catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    })
    await fs.rm(filePath, {
        force: true,
    })
}

async function withNovelWorkspaceSyncLock<T>(
    ownerId: string,
    novelId: string,
    operation: () => Promise<T>
): Promise<T> {
    const key = JSON.stringify([ownerId, novelId])
    const previous = novelWorkspaceSyncTails.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
        release = resolve
    })
    const tail = previous.then(() => current, () => current)
    novelWorkspaceSyncTails.set(key, tail)

    await previous.catch(() => undefined)
    try {
        return await operation()
    } finally {
        release()
        if (novelWorkspaceSyncTails.get(key) === tail) {
            novelWorkspaceSyncTails.delete(key)
        }
    }
}

function getNovelWorkspaceProjectionPath(ownerId: string, novelId: string, ...segments: string[]) {
    const workspacePath = getNovelWorkspacePath(ownerId, novelId)
    const resolved = path.resolve(workspacePath, ...segments)
    if (!isInsideDirectory(resolved, workspacePath)) {
        throw new Error('Invalid workspace projection path')
    }
    return resolved
}

async function ensureNovelWorkspaceDirectory(ownerId: string, novelId: string) {
    const workspacePath = getNovelWorkspacePath(ownerId, novelId)
    await fs.mkdir(path.join(workspacePath, CHAPTERS_DIR_NAME), { recursive: true })
    await fs.mkdir(path.join(workspacePath, TERMS_DIR_NAME), { recursive: true })
    await fs.mkdir(path.join(workspacePath, SNIPPETS_DIR_NAME), { recursive: true })
    return workspacePath
}

/**
 * Remove the Markdown files directly in a folder that are not among the expected file names, and return
 * the expected names that have no file. Only `.md` files are looked at; a folder that does not exist
 * holds none.
 */
async function removeUnexpectedMarkdownFiles(directoryPath: string, expectedFileNames: string[]) {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true }).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
        throw error
    })
    const present = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => entry.name)
    const expected = new Set(expectedFileNames)
    await Promise.all(present
        .filter((fileName) => !expected.has(fileName))
        .map((fileName) => removeWorkspaceFile(path.join(directoryPath, fileName))))

    const kept = new Set(present.filter((fileName) => expected.has(fileName)))
    return expectedFileNames.filter((fileName) => !kept.has(fileName))
}

function isInsideDirectory(target: string, directory: string) {
    const relative = path.relative(path.resolve(directory), path.resolve(target))
    return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative))
}

function parseMaybeJson(raw: string | null | undefined) {
    if (!raw) return null
    try {
        return JSON.parse(raw) as unknown
    } catch {
        return null
    }
}

function toSnippetProjectionInput(snippet: {
    id: string
    title: string
    content: string
    pinned: boolean
    createdAt: Date
    updatedAt: Date
}): NovelWorkspaceSnippetInput {
    return {
        id: snippet.id,
        title: snippet.title,
        content: snippet.content,
        plainText: markdownToPlainText(snippet.content),
        pinned: snippet.pinned,
        createdAt: snippet.createdAt.toISOString(),
        updatedAt: snippet.updatedAt.toISOString(),
    }
}
