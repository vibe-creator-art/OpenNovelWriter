import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { readChatGptUsage } from '@/lib/server/agent/chatgpt-backend'
import { agentErrorResponse, notAuthenticated, notFound } from '@/lib/server/agent/http'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

/** ChatGPT plan, 5-hour and weekly usage, and credits (F36). `?fresh=1` skips the one-minute cache. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    const { id } = await context.params
    const connection = await prisma.agentConnection.findFirst({
        where: { id, ownerId: user.userId, providerType: 'chatgpt', authStatus: 'authenticated' },
        select: { id: true },
    })
    if (!connection) return notFound()
    try {
        const fresh = request.nextUrl.searchParams.get('fresh') === '1'
        return NextResponse.json({ usage: await readChatGptUsage(user.userId, connection.id, { fresh }) })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to read ChatGPT usage')
    }
}
