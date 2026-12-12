import { getLiveAgentMessages } from '@/lib/server/agent-live-messages'
import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { AgentConnectionError, checkAgentModelChoice } from '@/lib/server/agent/connection-admin'
import { getActiveAgentRun } from '@/lib/server/agent/runtime'
import {
    normalizeAgentString,
    normalizeAgentStringId,
    parseAgentDraftArtifacts,
    parseAgentDraftAttachments,
    serializeAgentSession,
} from '@/lib/server/agent-session'
import { deleteAgentSession } from '@/lib/server/agent-session-deletion'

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
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const id = await getRouteId(params)
    const session = await prisma.agentSession.findFirst({ where: { id, ownerId: user.userId } })
    if (!session) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
    return NextResponse.json({ session: serializeAgentSession(session, getLiveAgentMessages(id)) })
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const id = await getRouteId(params)
        const existing = await prisma.agentSession.findFirst({
            where: { id, ownerId: user.userId },
            select: { id: true, modelId: true, reasoningEffort: true, connectionId: true },
        })
        if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })

        const body = await request.json().catch(() => null)
        const data: {
            title?: string | null
            titleManuallyEdited?: boolean
            connectionId?: string
            modelId?: string
            reasoningEffort?: string
            draftContent?: string
            draftAttachmentsJson?: string
            draftArtifactsJson?: string
            updatedAt: Date
        } = { updatedAt: new Date() }

        if (body && Object.hasOwn(body, 'title')) {
            data.title = normalizeAgentStringId(body.title)
        }
        if (body && Object.hasOwn(body, 'titleManuallyEdited')) {
            data.titleManuallyEdited = body.titleManuallyEdited === true
        }
        // Connection, model and thinking level change together; the result is checked as a whole.
        // A switch applies from the next message, so it is refused while a run is going.
        if (body && ['connectionId', 'modelId', 'reasoningEffort'].some((key) => Object.hasOwn(body, key))) {
            if (getActiveAgentRun(id)) {
                return NextResponse.json({ detail: 'Wait for the current reply to finish before changing the model.' }, { status: 409 })
            }
            const choice = await checkAgentModelChoice(
                user.userId,
                Object.hasOwn(body, 'connectionId') ? body.connectionId : existing.connectionId,
                Object.hasOwn(body, 'modelId') ? body.modelId : existing.modelId,
                Object.hasOwn(body, 'reasoningEffort') ? body.reasoningEffort : existing.reasoningEffort,
            )
            data.connectionId = choice.connectionId
            data.modelId = choice.modelId
            data.reasoningEffort = choice.thinkingLevel
        }
        if (body && Object.hasOwn(body, 'draftContent')) {
            data.draftContent = normalizeAgentString(body.draftContent)
        }
        if (body && Object.hasOwn(body, 'draftAttachments')) {
            data.draftAttachmentsJson = JSON.stringify(
                parseAgentDraftAttachments(JSON.stringify(body.draftAttachments))
            )
        }
        if (body && Object.hasOwn(body, 'draftArtifacts')) {
            data.draftArtifactsJson = JSON.stringify(
                parseAgentDraftArtifacts(JSON.stringify(body.draftArtifacts))
            )
        }

        const session = await prisma.agentSession.update({
            where: { id },
            data,
        })

        return NextResponse.json({ session: serializeAgentSession(session) })
    } catch (error) {
        if (error instanceof AgentConnectionError) return NextResponse.json({ detail: error.message }, { status: error.status })
        console.error('Update Agent session error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const id = await getRouteId(params)
        const existing = await prisma.agentSession.findFirst({
            where: { id, ownerId: user.userId },
            select: { id: true },
        })
        if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })

        // The manuscript changes it left for review are undone; the answer has the chapters that
        // rewrote, and how many changes the author had rewritten since and stay for review.
        const deleted = await deleteAgentSession(user.userId, id)
        return NextResponse.json({
            ok: true,
            undoneEdits: deleted?.undoneEdits ?? 0,
            keptEdits: deleted?.keptEdits ?? 0,
            chapters: deleted?.chapters ?? [],
        })
    } catch (error) {
        console.error('Delete Agent session error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
