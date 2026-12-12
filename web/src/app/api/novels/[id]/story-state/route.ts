import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { countNovelEmbeddingGaps } from '@/lib/server/hybrid-retrieval'
import { getStoryStateSnapshot } from '@/lib/server/story-state'

interface RouteParams {
    params: Promise<{ id: string }>
}

// GET /api/novels/[id]/story-state - Everything the right panel and the middle view show (StoryStateSnapshot)
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })
        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const [snapshot, embedding] = await Promise.all([
            getStoryStateSnapshot(prisma, { ownerId: user.userId, novelId }),
            countNovelEmbeddingGaps(prisma, { ownerId: user.userId, novelId }),
        ])
        return NextResponse.json({ ...snapshot, pending: { ...snapshot.pending, embedding } })
    } catch (error) {
        console.error('Read story state error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
