import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { updateNovelChapterEmbeddings } from '@/lib/server/hybrid-retrieval'
import { ModelPurposeError } from '@/lib/server/model-purposes'
import { updateNovelStoryEmbeddings } from '@/lib/server/story-graph-retrieval'

type RouteParams = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: RouteParams) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const chapterId = typeof body?.chapterId === 'string' && body.chapterId.trim() ? body.chapterId.trim() : null

    try {
        const chapterResult = await updateNovelChapterEmbeddings(prisma, {
            ownerId: user.userId,
            novelId: id,
            chapterId,
            signal: request.signal,
        })
        if (chapterId) return NextResponse.json(chapterResult)
        const storyResult = await updateNovelStoryEmbeddings(prisma, {
            ownerId: user.userId,
            novelId: id,
            signal: request.signal,
        })
        return NextResponse.json({
            updated: chapterResult.updated + storyResult.updated,
            skipped: chapterResult.skipped + storyResult.skipped,
            connectionId: storyResult.connectionId,
            modelId: storyResult.modelId,
            chapter: chapterResult,
            storyState: storyResult,
        })
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Embedding update failed.'
        // A missing or unusable embedding model is the user's to fix, not an upstream failure.
        const status = error instanceof ModelPurposeError
            ? error.status
            : message === 'Novel not found.' || message === 'Chapter not found.' ? 404 : 502
        console.error('Failed to update retrieval embeddings:', error)
        return NextResponse.json({ detail: message }, { status })
    }
}
