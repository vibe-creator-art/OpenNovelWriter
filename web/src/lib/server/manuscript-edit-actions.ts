import { createRequire } from 'module'
import type { ManuscriptEdit, ManuscriptEditChapterContent, ManuscriptEditChapterPlace } from '@/lib/api'
import { getPrismaClient } from '@/lib/db'
import { syncNovelWorkspaceChapter, syncNovelWorkspaceOutline } from '@/lib/server/novel-workspace'
import { updateChapterContentWithStats, type DroppedAgentChange } from '@/lib/server/manuscript-word-count'
import { withChapterWriteLock } from '@/lib/server/chapter-write-lock'
import { chaptersInOrder } from '@/lib/server/agent/tools/structure'
import { rebaseEdits, type PlacedEdit } from '../manuscript-edit-layout'
import { manuscriptEditAnchor, placeManuscriptEdits, undoManuscriptEdits } from './manuscript-edit-records'

const cjsRequire = createRequire(import.meta.url)
const { splitBlocks, blockMarkdown, blockText, htmlToText, isSectionBreakLine } = cjsRequire('./manuscript-edit.cjs') as {
    splitBlocks: (html: string) => string[]
    blockMarkdown: (blockHtml: string) => string
    blockText: (blockHtml: string) => string
    htmlToText: (html: string) => string
    isSectionBreakLine: (line: string) => boolean
}

// SQLite caps the bound parameters of one statement; id lists are queried in runs of this many.
const ID_CHUNK = 500

function chunked<T>(items: T[]) {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += ID_CHUNK) chunks.push(items.slice(index, index + ID_CHUNK))
    return chunks
}

const prisma = getPrismaClient({ ensureModel: 'novelWritingDay' })

const UNDO_CONFLICT = '该改动之后内容又有变化，无法自动撤销。'

export type ManuscriptEditActionResult =
    | { ok: true; editStatus: string }
    | { ok: false; error: string; status?: number }

type StoredEdit = {
    id: string
    beforeHtml: string
    afterHtml: string
    beforeText: string
    afterText: string
    afterAnchorHtml: string
}

/** Whether blocks hold text. Section breaks are not text, as in the word count and the rule for an empty chapter. */
const hasText = (blocks: string[]) => blocks.some((block) => blockText(block).split('\n').some((line) => line.trim() !== '' && !isSectionBreakLine(line)))

const sameBlocks = (left: string[], right: string[]) =>
    left.length === right.length && left.every((block, index) => blockMarkdown(block) === blockMarkdown(right[index]))

async function loadOwnedEdit(ownerId: string, editId: string) {
    return prisma.manuscriptEdit.findFirst({
        where: { id: editId, novel: { ownerId } },
        select: {
            id: true,
            novelId: true,
            chapterId: true,
            status: true,
            beforeHtml: true,
            afterHtml: true,
            afterAnchorHtml: true,
        },
    })
}

/** A chapter's pending edits, oldest first: the order they are placed in. */
async function loadPendingEdits(chapterId: string): Promise<StoredEdit[]> {
    return prisma.manuscriptEdit.findMany({
        where: { chapterId, status: 'pending' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, beforeHtml: true, afterHtml: true, beforeText: true, afterText: true, afterAnchorHtml: true },
    })
}

/** What became of placed pending edits when a chapter went from one version to the next. */
type CarriedEdits = {
    /** Still pending, where they stand in the new version. */
    open: PlacedEdit<string>[]
    /** Nothing of them is left to review. */
    rejected: string[]
    /** Taken into another edit. */
    merged: string[]
}

/**
 * Carry placed pending edits from one version of a chapter to the next. One whose place holds its
 * old text again, or was emptied, is rejected, together with any it took in. One another took
 * in is merged into it. The rest stay open on the text that now stands in their place.
 */
function carryEdits(prev: string[], next: string[], placed: PlacedEdit<string>[]): CarriedEdits {
    const carried: CarriedEdits = { open: [], rejected: [], merged: [] }
    for (const edit of rebaseEdits(prev, next, placed, blockMarkdown)) {
        if (edit.settled) {
            carried.rejected.push(edit.id, ...edit.absorbed)
        } else {
            carried.merged.push(...edit.absorbed)
            carried.open.push({ id: edit.id, start: edit.start, end: edit.end, before: edit.before })
        }
    }
    return carried
}

/** Store what became of a chapter's pending edits. `blocks` is the chapter the open ones stand in. A closed edit keeps the text it had. */
async function storeCarriedEdits(stored: StoredEdit[], blocks: string[], carried: CarriedEdits) {
    for (const [status, ids] of [['rejected', carried.rejected], ['merged', carried.merged]] as const) {
        if (ids.length > 0) await prisma.manuscriptEdit.updateMany({ where: { id: { in: ids }, status: 'pending' }, data: { status } })
    }
    const byId = new Map(stored.map((edit) => [edit.id, edit]))
    for (const edit of carried.open) {
        const beforeHtml = edit.before.join('')
        const afterHtml = blocks.slice(edit.start, edit.end).join('')
        const fields: Omit<StoredEdit, 'id'> = {
            beforeHtml,
            afterHtml,
            beforeText: htmlToText(beforeHtml),
            afterText: htmlToText(afterHtml),
            afterAnchorHtml: manuscriptEditAnchor(blocks, edit.start, edit.end),
        }
        const current = byId.get(edit.id)
        const unchanged = current && (Object.keys(fields) as Array<keyof typeof fields>).every((key) => current[key] === fields[key])
        if (!unchanged) await prisma.manuscriptEdit.update({ where: { id: edit.id }, data: fields })
    }
}

/**
 * Keep a chapter's pending edits in step with a write of its content: each is found in `prevHtml`
 * and carried over to `nextHtml` (see `carryEdits`). One that cannot be found in `prevHtml` is
 * left as it is.
 *
 * `undoneIds` names the edits the editor undid in this write. They are rejected whatever the
 * text looks like, and taken out of `prevHtml` before the rest is compared, so the author's
 * typing in the same write is not read as part of them.
 */
export async function syncPendingManuscriptEdits(chapterId: string, prevHtml: string, nextHtml: string, undoneIds: string[] = []) {
    if (prevHtml === nextHtml) return
    const pending = await loadPendingEdits(chapterId)
    if (pending.length === 0) return
    const undone = new Set(undoneIds)
    let blocks = splitBlocks(prevHtml)
    let placed = placeManuscriptEdits(blocks, pending)
    const rejected = pending.filter((edit) => undone.has(edit.id)).map((edit) => edit.id)
    const merged: string[] = []
    if (placed.some((edit) => undone.has(edit.id))) {
        const without = undoManuscriptEdits(blocks, placed.filter((edit) => undone.has(edit.id)))
        const others = carryEdits(blocks, without, placed.filter((edit) => !undone.has(edit.id)))
        rejected.push(...others.rejected)
        merged.push(...others.merged)
        blocks = without
        placed = others.open
    } else {
        placed = placed.filter((edit) => !undone.has(edit.id))
    }
    const next = splitBlocks(nextHtml)
    const carried = carryEdits(blocks, next, placed)
    await storeCarriedEdits(pending, next, { open: carried.open, rejected: [...rejected, ...carried.rejected], merged: [...merged, ...carried.merged] })
}

export async function acceptManuscriptEdit(ownerId: string, editId: string): Promise<ManuscriptEditActionResult> {
    const found = await loadOwnedEdit(ownerId, editId)
    if (!found) return { ok: false, error: 'Manuscript edit not found', status: 404 }
    // In the chapter's lock, so an Agent edit of the chapter cannot take it back into review meanwhile.
    return withChapterWriteLock(found.chapterId, async () => {
        const edit = await loadOwnedEdit(ownerId, editId)
        if (!edit) return { ok: false, error: 'Manuscript edit not found', status: 404 }
        if (edit.status !== 'pending') return { ok: true, editStatus: edit.status } // already resolved

        // The change is already in the chapter content; accepting only clears the pending mark.
        await prisma.manuscriptEdit.update({ where: { id: edit.id }, data: { status: 'accepted' } })
        return { ok: true, editStatus: 'accepted' }
    })
}

/**
 * Undo a pending edit in the stored chapter: its blocks give way to those that stood there before.
 * Refused when the edit can no longer be found in the chapter. `chapter` is the chapter as stored
 * after the undo.
 */
export async function rejectManuscriptEdit(
    ownerId: string,
    editId: string
): Promise<ManuscriptEditActionResult & { chapter?: ManuscriptEditChapterContent }> {
    const found = await loadOwnedEdit(ownerId, editId)
    if (!found) return { ok: false, error: 'Manuscript edit not found', status: 404 }
    // The chapter is read, undone and stored in its lock; the edit is read again there, since it
    // may have been resolved while this waited.
    return withChapterWriteLock(found.chapterId, async (): Promise<ManuscriptEditActionResult & { chapter?: ManuscriptEditChapterContent }> => {
        const edit = await loadOwnedEdit(ownerId, editId)
        if (!edit) return { ok: false, error: 'Manuscript edit not found', status: 404 }
        if (edit.status !== 'pending') return { ok: true, editStatus: edit.status }

        const chapter = await prisma.chapter.findFirst({
            where: { id: edit.chapterId },
            select: { id: true, content: true },
        })
        // The chapter's edits go with it, so this one is gone too.
        if (!chapter) return { ok: false, error: 'Manuscript edit not found', status: 404 }

        const pending = await loadPendingEdits(chapter.id)
        const blocks = splitBlocks(chapter.content)
        const placed = placeManuscriptEdits(blocks, pending)
        const own = placed.find((place) => place.id === edit.id)
        if (!own) return { ok: false, error: UNDO_CONFLICT, status: 409 }

        const next = undoManuscriptEdits(blocks, [own])
        const saved = await updateChapterContentWithStats(prisma, chapter.id, next.join(''))
        await prisma.manuscriptEdit.update({ where: { id: edit.id }, data: { status: 'rejected' } })
        await storeCarriedEdits(pending, next, carryEdits(blocks, next, placed.filter((place) => place !== own)))
        await Promise.all([
            syncNovelWorkspaceOutline(ownerId, edit.novelId),
            syncNovelWorkspaceChapter(ownerId, edit.novelId, edit.chapterId),
        ])
        const { id, content, wordCount } = saved.chapter
        return { ok: true, editStatus: 'rejected', chapter: { id, content, wordCount } }
    })
}

/**
 * Put the pending mark back on an edit of a chapter that was undone and whose Agent text the author
 * then brought back. It is placed among the chapter's pending edits, so it cannot take the place of
 * one of them. Refused when its text is not in the stored chapter; for one that only removed text,
 * also while the removed text still stands in front of its place.
 */
export async function reopenManuscriptEdit(ownerId: string, chapterId: string, editId: string): Promise<ManuscriptEditActionResult> {
    return withChapterWriteLock(chapterId, async (): Promise<ManuscriptEditActionResult> => {
        const edit = await loadOwnedEdit(ownerId, editId)
        if (!edit || edit.chapterId !== chapterId) return { ok: false, error: 'Manuscript edit not found', status: 404 }
        if (edit.status === 'pending') return { ok: true, editStatus: 'pending' }
        if (edit.status !== 'rejected') return { ok: false, error: 'Only an undone edit can be reopened', status: 409 }

        const chapter = await prisma.chapter.findFirst({ where: { id: edit.chapterId }, select: { content: true } })
        if (!chapter) return { ok: false, error: 'Chapter not found', status: 404 }

        const blocks = splitBlocks(chapter.content)
        const pending = await loadPendingEdits(edit.chapterId)
        const place = placeManuscriptEdits(blocks, [...pending, edit]).find((placed) => placed.id === edit.id)
        const restored = place !== undefined
            && place.start === place.end
            && place.start >= place.before.length
            && sameBlocks(blocks.slice(place.start - place.before.length, place.start), place.before)
        if (!place || restored) return { ok: false, error: 'The edit\'s text is not in the chapter', status: 409 }

        await prisma.manuscriptEdit.update({ where: { id: edit.id }, data: { status: 'pending', afterAnchorHtml: manuscriptEditAnchor(blocks, place.start, place.end) } })
        return { ok: true, editStatus: 'pending' }
    })
}

/**
 * Whether a placed record is part of an Agent change a merge left out: its blocks stand inside the
 * change's. A removal is part of it when it stands at the change, and what it removed is among the
 * blocks the change took out.
 */
function droppedWith(place: PlacedEdit<string>, change: DroppedAgentChange) {
    if (place.start < change.start || place.start > change.end) return false
    if (place.start < place.end) return place.end <= change.end
    const removed = splitBlocks(change.beforeHtml).map(blockMarkdown)
    const own = place.before.map(blockMarkdown)
    if (own.length === 0) return false
    for (let at = 0; at + own.length <= removed.length; at += 1) {
        if (own.every((value, offset) => removed[at + offset] === value)) return true
    }
    return false
}

/**
 * An author's save kept their own text where Agent had changed the same blocks
 * (`updateChapterContentWithStats` with `baseContent`). Those Agent changes are no longer in the
 * chapter, so their pending records are closed as rejected. `prevHtml` is the chapter as stored
 * before the save, where the records and the dropped changes stood; a record is judged by where
 * it stood, so one whose text merely repeats in a dropped change stays.
 */
export async function rejectDroppedManuscriptEdits(chapterId: string, prevHtml: string, dropped: DroppedAgentChange[]) {
    if (dropped.length === 0) return
    const placed = placeManuscriptEdits(splitBlocks(prevHtml), await loadPendingEdits(chapterId))
    const lost = placed.filter((place) => dropped.some((change) => droppedWith(place, change)))
    if (lost.length === 0) return
    await prisma.manuscriptEdit.updateMany({ where: { id: { in: lost.map((edit) => edit.id) } }, data: { status: 'rejected' } })
}

/**
 * A novel's pending edits, or one chapter's, in reading order: by chapter, then by where each
 * sits in its chapter. An edit that can no longer be found there comes last in its chapter and
 * is not `revertible`: it can only be accepted. `wholeChapter` marks prose written into an empty
 * chapter (section breaks alone leave a chapter empty). `afterAnchorHtml` is the anchor for where
 * the edit stands now (`manuscriptEditAnchor`), which the editor places it by.
 */
export async function listPendingManuscriptEdits(novelId: string, chapterId?: string): Promise<ManuscriptEdit[]> {
    const edits = await prisma.manuscriptEdit.findMany({
        where: { novelId, status: 'pending', ...(chapterId ? { chapterId } : {}) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
            id: true, chapterId: true, sessionId: true, beforeText: true, afterText: true,
            beforeHtml: true, afterHtml: true, afterAnchorHtml: true,
        },
    })
    if (edits.length === 0) return []

    const chapterIds = [...new Set(edits.map((edit) => edit.chapterId))]
    const [ordered, chapters] = await Promise.all([
        chapterId ? [] : chaptersInOrder(novelId),
        Promise.all(chunked(chapterIds).map((ids) => prisma.chapter.findMany({
            where: { id: { in: ids } },
            select: { id: true, content: true },
        }))).then((lists) => lists.flat()),
    ])
    const chapterRank = new Map(ordered.map((chapter, index) => [chapter.id, index]))
    const contentById = new Map(chapters.map((chapter) => [chapter.id, chapter.content]))
    const last = Number.MAX_SAFE_INTEGER

    const listed = chapterIds.flatMap((id) => {
        const blocks = splitBlocks(contentById.get(id) ?? '')
        const own = edits.filter((edit) => edit.chapterId === id)
        const places = new Map(placeManuscriptEdits(blocks, own).map((place) => [place.id, place]))
        return own.map((edit) => {
            const place = places.get(edit.id)
            const wholeChapter = place !== undefined
                && hasText(blocks.slice(place.start, place.end))
                && !hasText(place.before)
                && !hasText([...blocks.slice(0, place.start), ...blocks.slice(place.end)])
            return {
                edit: {
                    ...edit,
                    afterAnchorHtml: place ? manuscriptEditAnchor(blocks, place.start, place.end) : edit.afterAnchorHtml,
                    revertible: place !== undefined,
                    wholeChapter,
                },
                rank: [
                    chapterRank.get(id) ?? last,
                    place?.start ?? last,
                    place?.end ?? last,
                ],
            }
        })
    })
    return listed
        .sort((left, right) => left.rank[0] - right.rank[0]
            || (left.edit.chapterId < right.edit.chapterId ? -1 : left.edit.chapterId > right.edit.chapterId ? 1 : 0)
            || left.rank[1] - right.rank[1]
            || left.rank[2] - right.rank[2])
        .map((entry) => entry.edit)
}

/**
 * Accept or undo several pending edits at once: those of one chapter, the given ids, or with
 * neither every pending edit of the novel. Undoing goes newest first. An edit that cannot be
 * undone stays pending and is reported in `failed`. `chapters` holds each chapter an undo
 * rewrote, as stored after all of them.
 */
export async function resolveManuscriptEdits(
    ownerId: string,
    novelId: string,
    action: 'accept' | 'reject',
    scope: { chapterId?: string; ids?: string[] }
) {
    const pending = (await Promise.all((scope.ids ? chunked([...new Set(scope.ids)]) : [null]).map((ids) => prisma.manuscriptEdit.findMany({
        where: { novelId, status: 'pending', ...(scope.chapterId ? { chapterId: scope.chapterId } : {}), ...(ids ? { id: { in: ids } } : {}) },
        select: { id: true, chapterId: true, createdAt: true },
    })))).flat()
    const failed: Array<{ id: string; error: string }> = []

    if (action === 'accept') {
        // The changes are already in the chapters; accepting only clears the pending mark, chapter
        // by chapter in each one's lock (see acceptManuscriptEdit).
        const byChapter = new Map<string, string[]>()
        for (const edit of pending) byChapter.set(edit.chapterId, [...(byChapter.get(edit.chapterId) ?? []), edit.id])
        let processed = 0
        for (const [chapterId, editIds] of byChapter) {
            processed += await withChapterWriteLock(chapterId, async () => {
                let count = 0
                for (const ids of chunked(editIds)) {
                    count += (await prisma.manuscriptEdit.updateMany({ where: { id: { in: ids }, status: 'pending' }, data: { status: 'accepted' } })).count
                }
                return count
            })
        }
        return { processed, failed, chapters: [] as ManuscriptEditChapterContent[] }
    }

    let processed = 0
    const chapters = new Map<string, ManuscriptEditChapterContent>()
    const newestFirst = pending.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id))
    for (const edit of newestFirst) {
        const result = await rejectManuscriptEdit(ownerId, edit.id)
        if (!result.ok) {
            failed.push({ id: edit.id, error: result.error })
            continue
        }
        processed += 1
        if (result.chapter) chapters.set(result.chapter.id, result.chapter)
    }
    return { processed, failed, chapters: [...chapters.values()] }
}

/**
 * What the conversation needs to show the edits a turn made: the status of each record now, and
 * where each chapter sits in the book now, in reading order. A chapter that has been deleted is
 * left out.
 */
export async function describeManuscriptEdits(
    novelId: string,
    editIds: string[],
    chapterIds: string[]
): Promise<{ statuses: Array<{ id: string; status: string }>; chapters: ManuscriptEditChapterPlace[] }> {
    const wanted = new Set(chapterIds)
    const [statuses, ordered] = await Promise.all([
        Promise.all(chunked([...new Set(editIds)]).map((ids) => prisma.manuscriptEdit.findMany({
            where: { novelId, id: { in: ids } },
            select: { id: true, status: true },
        }))).then((lists) => lists.flat()),
        wanted.size > 0 ? chaptersInOrder(novelId) : [],
    ])
    return {
        statuses,
        chapters: ordered.flatMap((chapter, index) => wanted.has(chapter.id)
            ? [{ chapterId: chapter.id, chapterNumber: index + 1, chapterTitle: chapter.title }]
            : []),
    }
}
