import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { describeManuscriptEdits } from '@/lib/server/manuscript-edit-actions'

interface RouteParams {
    params: Promise<{ id: string }>
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

// POST /api/novels/[id]/manuscript-edits/statuses - body { ids: string[], chapterIds: string[] }
// What the conversation shows for the edits of past turns: each record's status and each chapter's place, as they are now.
export async function POST(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const { id: novelId } = await params
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })

        const body = await request.json().catch(() => ({}))
        if (!isStringList(body?.ids) || !isStringList(body?.chapterIds)) {
            return NextResponse.json({ detail: 'ids and chapterIds must be arrays of strings' }, { status: 400 })
        }

        return NextResponse.json(await describeManuscriptEdits(novelId, body.ids, body.chapterIds))
    } catch (error) {
        console.error('List manuscript edit statuses error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
