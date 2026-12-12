import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import {
    getOwnedContinuationDraft,
    rawDeleteContinuationDraft,
    serializeContinuationDraft,
} from '@/lib/server/continuation-draft'
import { deleteAgentSession } from '@/lib/server/agent-session-deletion'

interface RouteContext {
    params: Promise<{ panelId: string }>
}

function normalizeString(value: unknown) {
    return typeof value === 'string' ? value : ''
}

function normalizeUpdatedBy(value: unknown) {
    return value === 'agent' || value === 'model' || value === 'user' ? value : 'user'
}

export async function GET(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const { panelId } = await params
        const draft = await getOwnedContinuationDraft(user.userId, panelId)
        return NextResponse.json({ draft: draft ? serializeContinuationDraft(draft) : null })
    } catch (error) {
        console.error('Get continuation draft error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const { panelId } = await params
        if (!panelId.trim()) return NextResponse.json({ detail: 'panelId is required' }, { status: 400 })

        const body = await request.json().catch(() => null)
        const novelId = normalizeString(body?.novelId).trim()
        const chapterId = normalizeString(body?.chapterId).trim()
        if (!novelId || !chapterId) {
            return NextResponse.json({ detail: 'novelId and chapterId are required' }, { status: 400 })
        }

        const novel = await prisma.novel.findFirst({ where: { id: novelId, ownerId: user.userId }, select: { id: true } })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })

        const content = normalizeString(body?.content)
        const planning = normalizeString(body?.planning)
        const reasoning = normalizeString(body?.reasoning)
        const updatedBy = normalizeUpdatedBy(body?.updatedBy)
        const snapshot = typeof body?.promptSnapshotJson === 'string' ? body.promptSnapshotJson : undefined
        const existing = await prisma.continuationDraft.findUnique({ where: { panelId } })
        const chapter = await prisma.chapter.findFirst({ where: { id: chapterId, novelId }, select: { id: true } })
        if (!chapter || (existing && (existing.chapterId !== chapterId || existing.novelId !== novelId))) return NextResponse.json({ detail: 'Invalid panel location' }, { status: 400 })
        if (existing?.agentSessionId && snapshot !== undefined && snapshot !== existing.promptSnapshotJson) {
            return NextResponse.json({ detail: 'The continuation configuration is locked after handoff to Agent.' }, { status: 409 })
        }

        const draft = await prisma.continuationDraft.upsert({
            where: { panelId },
            create: { panelId, novelId, chapterId, content, planning, reasoning, updatedBy, promptSnapshotJson: snapshot },
            update: {
                content,
                planning,
                reasoning,
                updatedBy,
                ...(snapshot !== undefined ? { promptSnapshotJson: snapshot } : {}),
            },
        })

        return NextResponse.json({ draft: serializeContinuationDraft(draft) })
    } catch (error) {
        console.error('Save continuation draft error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const { panelId } = await params
        const draft = await getOwnedContinuationDraft(user.userId, panelId)
        // Only the caller's own draft is deleted. Without one (never saved, deleted already, or in
        // someone else's novel) there is nothing of theirs to remove, and the panel can still close.
        if (!draft) return NextResponse.json({ ok: true, deletedAgentSessionId: null, chapters: [] })

        // Tear down the paired Agent session before removing the shared draft. The manuscript
        // changes it left for review are undone; `chapters` are the ones that rewrote.
        const deleted = draft.agentSessionId ? await deleteAgentSession(user.userId, draft.agentSessionId) : null
        await rawDeleteContinuationDraft(panelId)
        return NextResponse.json({ ok: true, deletedAgentSessionId: draft.agentSessionId, chapters: deleted?.chapters ?? [] })
    } catch (error) {
        console.error('Delete continuation draft error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
