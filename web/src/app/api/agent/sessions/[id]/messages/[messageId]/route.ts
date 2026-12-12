import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { getLiveAgentMessages } from '@/lib/server/agent-live-messages'
import { parseAgentSessionMessages } from '@/lib/server/agent-session'

const prisma = getPrismaClient({ ensureModel: 'agentSession' })

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; messageId: string }> }) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const { id, messageId } = await params
    const session = await prisma.agentSession.findFirst({
        where: { id, ownerId: user.userId },
        select: { messagesJson: true },
    })
    if (!session) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
    const messages = getLiveAgentMessages(id) ?? parseAgentSessionMessages(session.messagesJson)
    const message = messages.find((item) => item.id === messageId)
    if (!message) return NextResponse.json({ detail: 'Agent message not found' }, { status: 404 })
    return NextResponse.json({ message })
}
