import { NextRequest, NextResponse } from 'next/server'
import { getPrismaClient } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { serializeChapter } from '@/lib/chapters'
import { syncNovelWorkspaceChapter, syncNovelWorkspaceOutline } from '@/lib/server/novel-workspace'
import { syncChapterRetrievalIndex } from '@/lib/server/chapter-retrieval-index'
import { calculateManuscriptWordCount, recordNovelWritingDelta } from '@/lib/server/manuscript-word-count'

interface RouteParams {
    params: Promise<{ id: string }>
}

const prisma = getPrismaClient({ ensureModel: 'novelWritingDay' })

// GET /api/novels/[id]/chapters - The novel's chapters in reading order: id, title and place only
// (the prose and the rest come with GET /api/novels/[id] and GET /api/chapters/[id]).
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params

        // Verify novel ownership
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const chapters = await prisma.chapter.findMany({
            where: { novelId },
            orderBy: [{ actNumber: 'asc' }, { order: 'asc' }],
            select: { id: true, title: true, actNumber: true, order: true },
        })

        return NextResponse.json(chapters)
    } catch (error) {
        console.error('Get chapters error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// POST /api/novels/[id]/chapters - Create a new chapter
// body { title?, actNumber?, order?, content?, summary? }: with content and summary an import
// creates a finished chapter in one call.
export async function POST(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params
        const body = await request.json()
        const { title, content, summary, actNumber, order } = body
        if (content !== undefined && typeof content !== 'string') {
            return NextResponse.json({ detail: 'Invalid content' }, { status: 400 })
        }
        if (summary !== undefined && summary !== null && typeof summary !== 'string') {
            return NextResponse.json({ detail: 'Invalid summary' }, { status: 400 })
        }

        // Verify novel ownership
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        // Calculate order if not provided
        let chapterOrder = order
        if (chapterOrder === undefined) {
            const lastChapter = await prisma.chapter.findFirst({
                where: { novelId, actNumber: actNumber || 1 },
                orderBy: { order: 'desc' },
            })
            chapterOrder = lastChapter ? lastChapter.order + 1 : 1
        }

        // Prose it comes with is written into it as a save would: counted, indexed, and added to
        // today's writing.
        const chapter = await prisma.$transaction(async (tx) => {
            const prose = content ?? ''
            const wordCount = calculateManuscriptWordCount(prose)
            const created = await tx.chapter.create({
                data: {
                    title: title || 'Untitled Chapter',
                    actNumber: actNumber || 1,
                    order: chapterOrder,
                    content: prose,
                    summary: summary ?? null,
                    wordCount,
                    novelId,
                },
            })
            if (prose) {
                await syncChapterRetrievalIndex(tx, { chapterId: created.id, novelId, content: prose })
                await recordNovelWritingDelta(tx, novelId, wordCount)
            }
            return created
        })
        await Promise.all([
            syncNovelWorkspaceOutline(user.userId, novelId),
            syncNovelWorkspaceChapter(user.userId, novelId, chapter.id),
        ])

        return NextResponse.json(serializeChapter(chapter), { status: 201 })
    } catch (error) {
        console.error('Create chapter error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
