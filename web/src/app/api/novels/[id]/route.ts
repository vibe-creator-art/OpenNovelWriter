import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { serializeChapter } from '@/lib/chapters'
import { deleteAgentSessionWorkspace } from '@/lib/server/agent-session-workspace'
import { deleteAgentSessionState } from '@/lib/server/agent/paths'
import { releaseAgentSession, stopAgentRun } from '@/lib/server/agent/runtime'
import { deleteNovelWorkspace, ensureNovelWorkspace } from '@/lib/server/novel-workspace'
import { parseAgentSessionRetentionLimit } from '@/lib/agent-session-retention'
import { petExists } from '@/lib/server/pet-storage'
import { getModelPurposeKey } from '@/lib/server/model-purposes'
import { skipAgentUserInputForNovel } from '@/lib/server/agent-user-input-bridge'

interface RouteParams {
    params: Promise<{ id: string }>
}

// GET /api/novels/[id] - Get a single novel
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const novel = await prisma.novel.findFirst({
            where: {
                id,
                ownerId: user.userId,
            },
            include: {
                chapters: {
                    orderBy: [{ actNumber: 'asc' }, { order: 'asc' }],
                },
            },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }
        return NextResponse.json({
            ...novel,
            chapters: novel.chapters.map(serializeChapter),
        })
    } catch (error) {
        console.error('Get novel error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// PUT /api/novels/[id] - Update a novel
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const body = await request.json()
        const {
            title,
            description,
            category,
            coverImage,
            coverCrop,
            authorName,
            series,
            seriesIndex,
            language,
            outlineActSummaryCollapsesChapters,
            termContextIncludesRelations,
            termContextIncludesExperiences,
            retrievalEmbeddingEnabled,
            retrievalRerankerEnabled,
            retrievalAutoEmbedding,
            retrievalTopK,
            agentSessionAutoCleanup,
            agentSessionRetentionLimit,
            agentUserInputEnabled,
            agentShowReasoning,
            agentPetEnabled,
            agentPetId,
        } = body
        const shouldUpdateCoverImage = Object.prototype.hasOwnProperty.call(body, 'coverImage')
        const shouldUpdateCoverCrop = Object.prototype.hasOwnProperty.call(body, 'coverCrop')
        const shouldUpdateTermContextIncludesRelations = Object.prototype.hasOwnProperty.call(
            body,
            'termContextIncludesRelations'
        )
        const shouldUpdateTermContextIncludesExperiences = Object.prototype.hasOwnProperty.call(
            body,
            'termContextIncludesExperiences'
        )
        const shouldUpdateRetrievalEmbeddingEnabled = Object.prototype.hasOwnProperty.call(body, 'retrievalEmbeddingEnabled')
        const shouldUpdateRetrievalRerankerEnabled = Object.prototype.hasOwnProperty.call(body, 'retrievalRerankerEnabled')
        const shouldUpdateRetrievalAutoEmbedding = Object.prototype.hasOwnProperty.call(body, 'retrievalAutoEmbedding')
        const shouldUpdateRetrievalTopK = Object.prototype.hasOwnProperty.call(body, 'retrievalTopK')
        const shouldUpdateAgentSessionAutoCleanup = Object.prototype.hasOwnProperty.call(body, 'agentSessionAutoCleanup')
        const shouldUpdateAgentSessionRetentionLimit = Object.prototype.hasOwnProperty.call(body, 'agentSessionRetentionLimit')
        const shouldUpdateAgentPetEnabled = Object.prototype.hasOwnProperty.call(body, 'agentPetEnabled')
        const shouldUpdateAgentUserInputEnabled = Object.prototype.hasOwnProperty.call(body, 'agentUserInputEnabled')
        const shouldUpdateAgentShowReasoning = Object.prototype.hasOwnProperty.call(body, 'agentShowReasoning')
        const shouldUpdateAgentPetId = Object.prototype.hasOwnProperty.call(body, 'agentPetId')

        // Check ownership
        const existing = await prisma.novel.findFirst({
            where: { id, ownerId: user.userId },
        })

        if (!existing) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        if (shouldUpdateAgentSessionAutoCleanup && typeof agentSessionAutoCleanup !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid Agent session cleanup setting' }, { status: 400 })
        }
        if (shouldUpdateTermContextIncludesRelations && typeof termContextIncludesRelations !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid term relation context setting' }, { status: 400 })
        }
        if (shouldUpdateTermContextIncludesExperiences && typeof termContextIncludesExperiences !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid term experience context setting' }, { status: 400 })
        }
        if (shouldUpdateRetrievalEmbeddingEnabled && typeof retrievalEmbeddingEnabled !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid embedding retrieval setting' }, { status: 400 })
        }
        if (shouldUpdateRetrievalRerankerEnabled && typeof retrievalRerankerEnabled !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid reranker retrieval setting' }, { status: 400 })
        }
        if (shouldUpdateRetrievalAutoEmbedding && typeof retrievalAutoEmbedding !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid automatic embedding setting' }, { status: 400 })
        }
        if (
            shouldUpdateRetrievalTopK
            && (!Number.isInteger(retrievalTopK) || retrievalTopK < 1 || retrievalTopK > 50)
        ) {
            return NextResponse.json({ detail: 'Retrieval Top K must be an integer from 1 to 50' }, { status: 400 })
        }
        if (shouldUpdateAgentPetEnabled && typeof agentPetEnabled !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid Agent pet enabled setting' }, { status: 400 })
        }
        if (shouldUpdateAgentUserInputEnabled && typeof agentUserInputEnabled !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid Agent clarification setting' }, { status: 400 })
        }
        if (shouldUpdateAgentShowReasoning && typeof agentShowReasoning !== 'boolean') {
            return NextResponse.json({ detail: 'Invalid Agent reasoning display setting' }, { status: 400 })
        }
        if (
            shouldUpdateAgentPetId
            && (typeof agentPetId !== 'string' || !(await petExists(user.userId, agentPetId)))
        ) {
            return NextResponse.json({ detail: 'Selected Agent pet was not found' }, { status: 400 })
        }
        const parsedAgentSessionRetentionLimit = shouldUpdateAgentSessionRetentionLimit
            ? parseAgentSessionRetentionLimit(agentSessionRetentionLimit)
            : existing.agentSessionRetentionLimit
        if (parsedAgentSessionRetentionLimit === null) {
            return NextResponse.json({ detail: 'Agent session retention limit must be an integer of at least 10' }, { status: 400 })
        }

        const nextEmbeddingEnabled = shouldUpdateRetrievalEmbeddingEnabled
            ? retrievalEmbeddingEnabled
            : existing.retrievalEmbeddingEnabled
        const nextRerankerEnabled = shouldUpdateRetrievalRerankerEnabled
            ? retrievalRerankerEnabled
            : existing.retrievalRerankerEnabled

        // The models are global (Settings > Model usage); turning a stage on needs one to be picked.
        if (
            nextEmbeddingEnabled && !existing.retrievalEmbeddingEnabled
            && !(await getModelPurposeKey(prisma, user.userId, 'embedding'))
        ) {
            return NextResponse.json({ detail: 'Choose an embedding model under Settings > Model usage before enabling embedding retrieval' }, { status: 400 })
        }
        if (
            nextRerankerEnabled && !existing.retrievalRerankerEnabled
            && !(await getModelPurposeKey(prisma, user.userId, 'reranker'))
        ) {
            return NextResponse.json({ detail: 'Choose a reranker model under Settings > Model usage before enabling reranking' }, { status: 400 })
        }

        const nextCoverImage = shouldUpdateCoverImage ? (coverImage || null) : existing.coverImage
        // A crop only makes sense alongside a cover: clear it whenever the cover is gone.
        const nextCoverCrop = !nextCoverImage
            ? null
            : shouldUpdateCoverCrop
              ? (coverCrop || null)
              : existing.coverCrop

        const [novel] = await prisma.$transaction([
            prisma.novel.update({
                where: { id },
                data: {
                title: title ?? existing.title,
                description: description ?? existing.description,
                category: category ?? existing.category,
                coverImage: nextCoverImage,
                coverCrop: nextCoverCrop,
                authorName: authorName ?? existing.authorName,
                series: series ?? existing.series,
                seriesIndex: seriesIndex ?? existing.seriesIndex,
                language: language ?? existing.language,
                outlineActSummaryCollapsesChapters:
                    outlineActSummaryCollapsesChapters ?? existing.outlineActSummaryCollapsesChapters,
                termContextIncludesRelations: shouldUpdateTermContextIncludesRelations
                    ? termContextIncludesRelations
                    : existing.termContextIncludesRelations,
                termContextIncludesExperiences: shouldUpdateTermContextIncludesExperiences
                    ? termContextIncludesExperiences
                    : existing.termContextIncludesExperiences,
                retrievalEmbeddingEnabled: nextEmbeddingEnabled,
                retrievalRerankerEnabled: nextRerankerEnabled,
                retrievalAutoEmbedding: shouldUpdateRetrievalAutoEmbedding
                    ? retrievalAutoEmbedding
                    : existing.retrievalAutoEmbedding,
                retrievalTopK: shouldUpdateRetrievalTopK ? retrievalTopK : existing.retrievalTopK,
                agentSessionAutoCleanup: shouldUpdateAgentSessionAutoCleanup
                    ? agentSessionAutoCleanup
                    : existing.agentSessionAutoCleanup,
                agentSessionRetentionLimit: parsedAgentSessionRetentionLimit,
                agentUserInputEnabled: shouldUpdateAgentUserInputEnabled ? agentUserInputEnabled : existing.agentUserInputEnabled,
                agentShowReasoning: shouldUpdateAgentShowReasoning ? agentShowReasoning : existing.agentShowReasoning,
                agentPetEnabled: shouldUpdateAgentPetEnabled ? agentPetEnabled : existing.agentPetEnabled,
                agentPetId: shouldUpdateAgentPetId ? agentPetId : existing.agentPetId,
                },
            }),
        ])

        if (!novel.agentUserInputEnabled) skipAgentUserInputForNovel(novel.id)

        // Orphaned cover files (replaced or cleared here) are reclaimed by the
        // startup image GC — see lib/server/image-gc.ts.
        await ensureNovelWorkspace(user.userId, novel.id)

        return NextResponse.json(novel)
    } catch (error) {
        console.error('Update novel error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// DELETE /api/novels/[id] - Delete a novel
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        // Check ownership
        const existing = await prisma.novel.findFirst({
            where: { id, ownerId: user.userId },
        })

        if (!existing) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const agentSessions = await prisma.agentSession.findMany({
            where: {
                novelId: id,
                ownerId: user.userId,
            },
            select: {
                id: true,
            },
        })

        for (const session of agentSessions) {
            await stopAgentRun(session.id)
            await releaseAgentSession(session.id)
        }

        await prisma.novel.delete({
            where: { id },
        })

        // The deleted novel's cover file is reclaimed by the startup image GC.
        const cleanupResults = await Promise.allSettled([
            deleteNovelWorkspace(user.userId, id),
            ...agentSessions.map((session) => Promise.all([
                deleteAgentSessionWorkspace(user.userId, session.id),
                deleteAgentSessionState(user.userId, session.id),
            ])),
        ])
        cleanupResults.forEach((result, index) => {
            if (result.status === 'rejected') {
                const target = index === 0 ? `novel workspace ${id}` : `agent session files ${agentSessions[index - 1]?.id ?? 'unknown'}`
                console.error(`Failed to delete ${target}:`, result.reason)
            }
        })

        return NextResponse.json({ message: 'Novel deleted successfully' })
    } catch (error) {
        console.error('Delete novel error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
