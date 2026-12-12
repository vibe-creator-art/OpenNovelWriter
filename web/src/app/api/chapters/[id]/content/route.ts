import { NextRequest, NextResponse } from 'next/server'
import type { ManuscriptEdit } from '@/lib/api'
import { getPrismaClient } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { serializeChapter } from '@/lib/chapters'
import { syncNovelWorkspaceChapter } from '@/lib/server/novel-workspace'
import { updateChapterContentWithStats } from '@/lib/server/manuscript-word-count'
import {
    listPendingManuscriptEdits,
    rejectDroppedManuscriptEdits,
    reopenManuscriptEdit,
    syncPendingManuscriptEdits,
} from '@/lib/server/manuscript-edit-actions'
import { withChapterWriteLock } from '@/lib/server/chapter-write-lock'

interface RouteParams {
    params: Promise<{ id: string }>
}

const prisma = getPrismaClient({ ensureModel: 'novelWritingDay' })

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

// PUT /api/chapters/[id]/content - Save a chapter's prose
// body { content?, baseContent?, undoneEditIds?, reopenEditIds? }
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const body = await request.json().catch(() => null)
        const { content, baseContent, undoneEditIds, reopenEditIds } = body ?? {}
        if (content !== undefined && typeof content !== 'string') {
            return NextResponse.json({ detail: 'Invalid content' }, { status: 400 })
        }
        if (baseContent !== undefined && typeof baseContent !== 'string') {
            return NextResponse.json({ detail: 'Invalid baseContent' }, { status: 400 })
        }
        if ((undoneEditIds !== undefined && !isStringList(undoneEditIds)) || (reopenEditIds !== undefined && !isStringList(reopenEditIds))) {
            return NextResponse.json({ detail: 'undoneEditIds and reopenEditIds must be arrays of strings' }, { status: 400 })
        }

        const chapter = await prisma.chapter.findUnique({
            where: { id },
            select: { id: true, novelId: true, novel: { select: { ownerId: true } } },
        })
        if (!chapter || chapter.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Chapter not found' }, { status: 404 })
        }

        // The editor sends the stored content its edit started from. If Agent changed the chapter
        // meanwhile, the edit is merged in; Agent changes that collided with it are closed. The
        // Agent edits still waiting for review then follow the text to where it stands now.
        // `undoneEditIds` names the edits the author undid in the text this save carries, and
        // `reopenEditIds` those undone before whose text it brings back: they wait for review
        // again. After any of it, the editor is told which edits the chapter has.
        let overriddenAgentChanges = 0
        const reopenIds: string[] = reopenEditIds ?? []
        // Storing the text, moving the edits along and listing them is one write of the chapter: an
        // Agent edit or an undo of the same chapter waits for it (chapter-write-lock.ts).
        const writesChapter = content !== undefined || reopenIds.length > 0
        const pendingEdits: ManuscriptEdit[] | undefined = !writesChapter ? undefined : await withChapterWriteLock(id, async () => {
            let editsMoved = reopenIds.length > 0
            if (content !== undefined) {
                const hadPendingEdits = await prisma.manuscriptEdit.count({ where: { chapterId: id, status: 'pending' } }) > 0
                const { chapter: stored, previousContent, dropped } = await updateChapterContentWithStats(prisma, id, content, { baseContent })
                if (dropped.length > 0) {
                    await rejectDroppedManuscriptEdits(id, previousContent, dropped)
                    overriddenAgentChanges = dropped.length
                }
                if (hadPendingEdits) {
                    await syncPendingManuscriptEdits(id, previousContent, stored.content, undoneEditIds ?? [])
                    editsMoved = true
                }
            }
            for (const editId of reopenIds) await reopenManuscriptEdit(user.userId, id, editId)
            return editsMoved ? await listPendingManuscriptEdits(chapter.novelId, id) : undefined
        })
        const updated = await prisma.chapter.findUniqueOrThrow({ where: { id } })
        await syncNovelWorkspaceChapter(user.userId, chapter.novelId, id)

        return NextResponse.json({ ...serializeChapter(updated), overriddenAgentChanges, ...(pendingEdits ? { pendingEdits } : {}) })
    } catch (error) {
        console.error('Save chapter content error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
