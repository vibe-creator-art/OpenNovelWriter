import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { stopAgentRun } from '@/lib/server/agent/runtime'
import { serializeAgentSession } from '@/lib/server/agent-session'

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

export async function POST(request: NextRequest, { params }: RouteContext) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const id = await getRouteId(params)
        const existing = await prisma.agentSession.findFirst({
            where: { id, ownerId: user.userId },
        })
        if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
        const stopped = await stopAgentRun(id)
        if (!stopped && existing.status !== 'running') {
            return NextResponse.json({ ok: true, session: serializeAgentSession(existing) })
        }

        // The run saved its messages before releasing; only a status left behind by a crashed run remains.
        const session = await prisma.agentSession.update({
            where: { id },
            data: {
                status: 'idle',
                lastError: null,
                unreadCompletionAt: null,
                updatedAt: new Date(),
            },
        })
        return NextResponse.json({ ok: true, session: serializeAgentSession(session) })
    } catch (error) {
        console.error('Stop agent turn error:', error)
        return NextResponse.json({ detail: error instanceof Error ? error.message : 'Internal server error' }, { status: 409 })
    }
}
