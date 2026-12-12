import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { countMarkdownWords } from '@/lib/markdown/plain-text'
import { recordRevisionHistory, safeParseRevisionHistoryJson } from '@/lib/revision-history'
import { syncNovelWorkspaceDetailedOutlines } from '@/lib/server/novel-workspace'

interface RouteParams {
    params: Promise<{ id: string }>
}

function toOutlineResponse(outline: {
    id: string
    type: string
    actNumber: number | null
    chapterId: string | null
    content: string
    wordCount: number
    historyJson: string
    novelId: string
    createdAt: Date
    updatedAt: Date
}) {
    return {
        id: outline.id,
        type: outline.type,
        actNumber: outline.actNumber,
        chapterId: outline.chapterId,
        content: outline.content,
        wordCount: outline.wordCount,
        history: safeParseRevisionHistoryJson(outline.historyJson),
        novelId: outline.novelId,
        createdAt: outline.createdAt,
        updatedAt: outline.updatedAt,
    }
}

// GET /api/outlines/[id] - Get a single outline
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const outline = await prisma.outline.findUnique({
            where: { id },
            include: { novel: { select: { ownerId: true } } },
        })

        if (!outline || outline.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Outline not found' }, { status: 404 })
        }

        return NextResponse.json(toOutlineResponse(outline))
    } catch (error) {
        console.error('Get outline error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// PUT /api/outlines/[id] - Update an outline
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const body = await request.json().catch(() => ({}))

        const existing = await prisma.outline.findUnique({
            where: { id },
            include: { novel: { select: { ownerId: true } } },
        })

        if (!existing || existing.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Outline not found' }, { status: 404 })
        }

        const data: { content?: string; wordCount?: number; historyJson?: string } = {}
        if (body && typeof body === 'object') {
            if (typeof body.content === 'string') data.content = body.content
        }

        const nextContent = data.content
        if (nextContent !== undefined && nextContent !== existing.content) {
            data.wordCount = countMarkdownWords(nextContent)

            const now = Date.now()
            const history = safeParseRevisionHistoryJson(existing.historyJson)
            const { history: nextHistory, recorded } = recordRevisionHistory(history, nextContent, {
                now,
                idPrefix: 'outline',
                normalize: (value) => value.trim(),
            })
            if (recorded) data.historyJson = JSON.stringify(nextHistory)
        }

        const outline = await prisma.outline.update({
            where: { id },
            data,
        })

        if (nextContent !== undefined && nextContent !== existing.content) {
            await syncNovelWorkspaceDetailedOutlines(user.userId, existing.novelId)
        }

        return NextResponse.json(toOutlineResponse(outline))
    } catch (error) {
        console.error('Update outline error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// DELETE /api/outlines/[id] - Delete an outline
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const existing = await prisma.outline.findUnique({
            where: { id },
            include: { novel: { select: { ownerId: true } } },
        })

        if (!existing || existing.novel.ownerId !== user.userId) {
            return NextResponse.json({ detail: 'Outline not found' }, { status: 404 })
        }

        await prisma.outline.delete({ where: { id } })
        await syncNovelWorkspaceDetailedOutlines(user.userId, existing.novelId)

        return NextResponse.json({ message: 'Outline deleted successfully' })
    } catch (error) {
        console.error('Delete outline error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
