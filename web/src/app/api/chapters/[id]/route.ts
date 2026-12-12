import { NextRequest, NextResponse } from 'next/server'
import { getPrismaClient } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { serializeChapter } from '@/lib/chapters'
import { normalizeLabelIds } from '@/lib/labels'
import { normalizeTermIds } from '@/lib/term-ids'
import {
    removeNovelWorkspaceChapter,
    syncNovelWorkspaceChapter,
    syncNovelWorkspaceOutline,
    syncNovelWorkspaceDetailedOutlines,
    syncNovelWorkspaceStoryState,
} from '@/lib/server/novel-workspace'
import { cascadeDeleteContinuationDraftsForChapter } from '@/lib/server/continuation-draft'
import { recordNovelWritingDelta } from '@/lib/server/manuscript-word-count'
import { deactivateStoryEpisodesForChapter } from '@/lib/server/story-state'

interface RouteParams {
    params: Promise<{ id: string }>
}

const prisma = getPrismaClient({ ensureModel: 'novelWritingDay' })

// GET /api/chapters/[id] - Get a single chapter
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const chapter = await prisma.chapter.findFirst({
            where: { id, novel: { ownerId: user.userId } },
        })

        if (!chapter) {
            return NextResponse.json({ detail: 'Chapter not found' }, { status: 404 })
        }

        return NextResponse.json(serializeChapter(chapter))
    } catch (error) {
        console.error('Get chapter error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// PUT /api/chapters/[id] - Update a chapter's title, place, summary, labels and terms (the prose
// is saved through /api/chapters/[id]/content)
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const body = await request.json()
        const { title, actNumber, order, summary, labelIds, termIds } = body

        // Check ownership
        const existing = await prisma.chapter.findUnique({
            where: { id },
            include: {
                novel: {
                    select: { ownerId: true },
                },
            },
        })

        if (!existing || existing.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Chapter not found' }, { status: 404 })
        }

        const data: {
            title?: string
            actNumber?: number
            order?: number
            summary?: string | null
            labelIdsJson?: string
            termIdsJson?: string
        } = {
            ...(title !== undefined && { title }),
            ...(actNumber !== undefined && { actNumber }),
            ...(order !== undefined && { order }),
        }
        if (summary !== undefined) {
            if (summary !== null && typeof summary !== 'string') {
                return NextResponse.json({ detail: 'Invalid summary' }, { status: 400 })
            }
            data.summary = summary
        }
        if (labelIds !== undefined) {
            const normalized = normalizeLabelIds(labelIds)
            if (!normalized) {
                return NextResponse.json({ detail: 'Invalid labelIds' }, { status: 400 })
            }
            if (normalized.length === 0) {
                data.labelIdsJson = JSON.stringify([])
            } else {
                const allowed = await prisma.label.findMany({
                    where: { novelId: existing.novelId, id: { in: normalized } },
                    select: { id: true },
                })
                const allowedSet = new Set(allowed.map(l => l.id))
                data.labelIdsJson = JSON.stringify(normalized.filter(id => allowedSet.has(id)))
            }
        }
        if (termIds !== undefined) {
            const normalized = normalizeTermIds(termIds)
            if (!normalized) {
                return NextResponse.json({ detail: 'Invalid termIds' }, { status: 400 })
            }
            data.termIdsJson = JSON.stringify(normalized)
        }

        const chapter = await prisma.chapter.update({
            where: { id },
            data,
        })
        const syncTasks = [syncNovelWorkspaceOutline(user.userId, chapter.novelId)]
        if (title !== undefined || summary !== undefined || labelIds !== undefined || termIds !== undefined) {
            syncTasks.push(syncNovelWorkspaceChapter(user.userId, chapter.novelId, chapter.id))
        }
        await Promise.all(syncTasks)

        return NextResponse.json(serializeChapter(chapter))
    } catch (error) {
        console.error('Update chapter error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// DELETE /api/chapters/[id] - Delete a chapter
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        // Check ownership
        const existing = await prisma.chapter.findUnique({
            where: { id },
            include: {
                novel: {
                    select: { ownerId: true },
                },
            },
        })

        if (!existing || existing.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Chapter not found' }, { status: 404 })
        }

        // Tear down inline continuation panels (drafts + paired Agent sessions) before the
        // chapter is deleted, so no orphaned sessions are left behind. Their sessions' pending
        // changes are undone, which may rewrite this chapter and others.
        const { deletedSessionIds: deletedAgentSessionIds, chapters: rewrittenChapters } = await cascadeDeleteContinuationDraftsForChapter(user.userId, id)

        await prisma.$transaction(async (tx) => {
            // The length as stored now, after any undo above.
            const { wordCount } = await tx.chapter.findUniqueOrThrow({ where: { id }, select: { wordCount: true } })
            await deactivateStoryEpisodesForChapter(tx, id)
            // Its Agent edits, retrieval index and chapter outline go with it.
            await tx.chapter.delete({ where: { id } })
            await recordNovelWritingDelta(tx, existing.novelId, -wordCount)
        })
        await Promise.all([
            syncNovelWorkspaceOutline(user.userId, existing.novelId),
            removeNovelWorkspaceChapter(user.userId, existing.novelId, existing.id),
            syncNovelWorkspaceDetailedOutlines(user.userId, existing.novelId),
            syncNovelWorkspaceStoryState(user.userId, existing.novelId),
        ])

        return NextResponse.json({
            message: 'Chapter deleted successfully',
            deletedAgentSessionIds,
            chapters: rewrittenChapters.filter((rewritten) => rewritten.id !== id),
        })
    } catch (error) {
        console.error('Delete chapter error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
