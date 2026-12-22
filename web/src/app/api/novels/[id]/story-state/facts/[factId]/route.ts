import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { syncNovelWorkspaceStoryState } from '@/lib/server/novel-workspace'
import { scheduleNovelEmbeddingUpdate } from '@/lib/server/retrieval-auto-embedding'
import { deleteStoryFacts, editStoryFacts, readStoryStateFact } from '@/lib/server/story-state'

interface RouteParams {
    params: Promise<{ id: string; factId: string }>
}

/** The fact when it belongs to one of the user's novels. */
async function findOwnedFact(ownerId: string, novelId: string, factId: string) {
    return prisma.storyFact.findFirst({
        where: { id: factId, novelId, novel: { ownerId } },
        select: { id: true },
    })
}

// PATCH /api/novels/[id]/story-state/facts/[factId] - The author corrects a fact's sentence: { factText }
export async function PATCH(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId, factId } = await params
        let body: unknown
        try {
            body = await request.json()
        } catch {
            return NextResponse.json({ detail: 'Invalid JSON body' }, { status: 400 })
        }
        const factText = body && typeof body === 'object' && 'factText' in body ? body.factText : undefined
        if (typeof factText !== 'string' || !factText.trim()) {
            return NextResponse.json({ detail: 'factText must be a sentence' }, { status: 400 })
        }

        if (!await findOwnedFact(user.userId, novelId, factId)) {
            return NextResponse.json({ detail: 'Fact not found' }, { status: 404 })
        }

        const { failed } = await editStoryFacts(prisma, { ownerId: user.userId, novelId, edits: [{ factId, factText }] })
        if (failed.length > 0) throw new Error(failed[0].error)
        const fact = await readStoryStateFact(prisma, { ownerId: user.userId, novelId, factId })
        await syncNovelWorkspaceStoryState(user.userId, novelId)
        scheduleNovelEmbeddingUpdate({ ownerId: user.userId, novelId, story: true })
        return NextResponse.json({ fact })
    } catch (error) {
        console.error('Edit story fact error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// DELETE /api/novels/[id]/story-state/facts/[factId] - The author deletes a fact with its links to sources
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId, factId } = await params
        if (!await findOwnedFact(user.userId, novelId, factId)) {
            return NextResponse.json({ detail: 'Fact not found' }, { status: 404 })
        }

        await deleteStoryFacts(prisma, { ownerId: user.userId, novelId, factIds: [factId] })
        await syncNovelWorkspaceStoryState(user.userId, novelId)
        scheduleNovelEmbeddingUpdate({ ownerId: user.userId, novelId, story: true })
        return NextResponse.json({ id: factId })
    } catch (error) {
        console.error('Delete story fact error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
