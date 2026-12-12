import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { listPendingManuscriptEdits, resolveManuscriptEdits } from '@/lib/server/manuscript-edit-actions'

interface RouteParams {
    params: Promise<{ id: string }>
}

async function ownedNovel(request: NextRequest, params: RouteParams['params']) {
    const user = await getCurrentUser(request)
    if (!user) return { response: NextResponse.json({ detail: 'Not authenticated' }, { status: 401 }) }
    const { id: novelId } = await params
    const novel = await prisma.novel.findFirst({ where: { id: novelId, ownerId: user.userId }, select: { id: true } })
    if (!novel) return { response: NextResponse.json({ detail: 'Novel not found' }, { status: 404 }) }
    return { userId: user.userId, novelId }
}

// GET /api/novels/[id]/manuscript-edits - the Agent edits waiting for review, in reading order
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const owned = await ownedNovel(request, params)
        if (owned.response) return owned.response
        return NextResponse.json(await listPendingManuscriptEdits(owned.novelId))
    } catch (error) {
        console.error('List manuscript edits error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// POST /api/novels/[id]/manuscript-edits - body { action: 'accept' | 'reject', chapterId?, ids? }
// Resolves the pending edits of one chapter, the given ids, or with neither the whole novel. The
// answer lists the chapters an undo rewrote, as stored now.
export async function POST(request: NextRequest, { params }: RouteParams) {
    try {
        const owned = await ownedNovel(request, params)
        if (owned.response) return owned.response

        const body = await request.json().catch(() => ({}))
        const action = body?.action
        if (action !== 'accept' && action !== 'reject') {
            return NextResponse.json({ detail: 'Unsupported action' }, { status: 400 })
        }
        if (body.chapterId !== undefined && typeof body.chapterId !== 'string') {
            return NextResponse.json({ detail: 'chapterId must be a string' }, { status: 400 })
        }
        if (body.ids !== undefined && (!Array.isArray(body.ids) || body.ids.some((id: unknown) => typeof id !== 'string'))) {
            return NextResponse.json({ detail: 'ids must be an array of strings' }, { status: 400 })
        }

        const result = await resolveManuscriptEdits(owned.userId, owned.novelId, action, { chapterId: body.chapterId, ids: body.ids })
        return NextResponse.json({ ok: true, ...result })
    } catch (error) {
        console.error('Bulk manuscript edit action error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
