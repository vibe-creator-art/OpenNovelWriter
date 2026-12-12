import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import {
    normalizeAgentSessionCategory,
    normalizeAgentString,
    normalizeAgentStringId,
    parseAgentDraftArtifacts,
    parseAgentDraftAttachments,
    serializeAgentSession,
    serializeAgentSessionSummary,
} from '@/lib/server/agent-session'
import { AgentConnectionError, checkAgentModelChoice } from '@/lib/server/agent/connection-admin'
import { resolveNewSessionModel } from '@/lib/server/agent/connections'
import { getActiveAgentRun } from '@/lib/server/agent/runtime'
import { pruneAgentSessionsForCategory } from '@/lib/server/agent-session-pruning'

interface RouteContext {
    params: Promise<unknown>
}

const prisma = getPrismaClient({ ensureModel: 'agentSession' })

async function getRouteId(params: Promise<unknown>) {
    const resolved = await params
    return typeof resolved === 'object' && resolved !== null && typeof (resolved as { id?: unknown }).id === 'string'
        ? (resolved as { id: string }).id
        : ''
}

export async function GET(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const novelId = await getRouteId(params)
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })

        let sessions = await prisma.agentSession.findMany({
            where: { novelId, ownerId: user.userId },
            orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        })

        const staleSessionIds = sessions
            .filter((session) => session.status === 'running' && !getActiveAgentRun(session.id))
            .map((session) => session.id)
        if (staleSessionIds.length > 0) {
            await prisma.agentSession.updateMany({
                where: {
                    id: { in: staleSessionIds },
                    novelId,
                    ownerId: user.userId,
                    status: 'running',
                },
                data: {
                    status: 'idle',
                    lastError: null,
                    unreadCompletionAt: null,
                },
            })
            const staleSessionIdSet = new Set(staleSessionIds)
            sessions = sessions.map((session) =>
                staleSessionIdSet.has(session.id)
                    ? { ...session, status: 'idle', lastError: null, unreadCompletionAt: null }
                    : session
            )
        }

        return NextResponse.json({ sessions: sessions.map((session) => serializeAgentSessionSummary(session)) })
    } catch (error) {
        console.error('List Agent sessions error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const novelId = await getRouteId(params)
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: {
                id: true,
                agentSessionAutoCleanup: true,
                agentSessionRetentionLimit: true,
            },
        })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })

        const body = await request.json().catch(() => null)
        const category = normalizeAgentSessionCategory(body?.category) ?? 'general'

        // A model picked before the session existed (a new draft), else the new-session default.
        // With no usable connection the session starts without one; the picker asks for a model.
        const model = body?.connectionId
            ? await checkAgentModelChoice(user.userId, body.connectionId, body.modelId, body.reasoningEffort)
            : await resolveNewSessionModel(user.userId, category)

        const panelId = category === 'chapter_continuation' ? normalizeAgentStringId(body?.panelId) : null
        if (category === 'chapter_continuation') {
            const draft = panelId ? await prisma.continuationDraft.findFirst({ where: { panelId, novelId, novel: { ownerId: user.userId } } }) : null
            if (!draft) return NextResponse.json({ detail: 'Continuation panel not found.' }, { status: 400 })
            if (draft.agentSessionId) {
                const linked = await prisma.agentSession.findFirst({ where: { id: draft.agentSessionId, ownerId: user.userId } })
                if (linked) return NextResponse.json({ session: serializeAgentSession(linked), agentSessionCleanup: { deletedSessionIds: [] } })
            }
        }

        const now = new Date()
        const session = await prisma.agentSession.create({
            data: {
                id: normalizeAgentStringId(body?.id) ?? undefined,
                category,
                continuationPanelId: panelId,
                title: normalizeAgentStringId(body?.title),
                titleManuallyEdited: body?.titleManuallyEdited === true,
                ...(model ? { modelId: model.modelId, reasoningEffort: model.thinkingLevel } : {}),
                draftContent: normalizeAgentString(body?.draftContent),
                draftAttachmentsJson: JSON.stringify(
                    parseAgentDraftAttachments(JSON.stringify(body?.draftAttachments))
                ),
                draftArtifactsJson: JSON.stringify(
                    parseAgentDraftArtifacts(JSON.stringify(body?.draftArtifacts))
                ),
                connectionId: model?.connectionId ?? null,
                novelId,
                ownerId: user.userId,
                createdAt: now,
                updatedAt: now,
            },
        })

        if (panelId) {
            await prisma.continuationDraft.update({ where: { panelId }, data: { agentSessionId: session.id } })
        }

        let agentSessionCleanup = { deletedSessionIds: [] as string[] }
        if (novel.agentSessionAutoCleanup) {
            try {
                agentSessionCleanup = await pruneAgentSessionsForCategory({
                    ownerId: user.userId,
                    novelId,
                    category,
                    retentionLimit: novel.agentSessionRetentionLimit,
                })
            } catch (cleanupError) {
                console.error(`Prune ${category} Agent sessions error:`, cleanupError)
            }
        }

        return NextResponse.json({ session: serializeAgentSession(session), agentSessionCleanup }, { status: 201 })
    } catch (error) {
        if (error instanceof AgentConnectionError) return NextResponse.json({ detail: error.message }, { status: error.status })
        console.error('Create Agent session error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
