import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import {
    cancelChatGptLogin,
    getChatGptLogin,
    signOutChatGpt,
    startChatGptLogin,
    submitChatGptLoginCode,
} from '@/lib/server/agent/chatgpt-login'
import { AgentConnectionError, serializeAgentConnection } from '@/lib/server/agent/connection-admin'
import { agentErrorResponse, notAuthenticated, notFound } from '@/lib/server/agent/http'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

type Context = { params: Promise<{ id: string }> }

async function findChatGptConnection(ownerId: string, context: Context) {
    const { id } = await context.params
    return prisma.agentConnection.findFirst({ where: { id, ownerId, providerType: 'chatgpt' } })
}

async function respond(connectionId: string) {
    const connection = await prisma.agentConnection.findUniqueOrThrow({ where: { id: connectionId } })
    return NextResponse.json({ connection: serializeAgentConnection(connection), login: getChatGptLogin(connectionId) })
}

/** The connection's sign-in state and its current or last login (polled while a login runs). */
export async function GET(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    const connection = await findChatGptConnection(user.userId, context)
    if (!connection) return notFound()
    return respond(connection.id)
}

/**
 * Sign-in actions:
 * - `{ action: 'start', method: 'device_code' | 'browser' }`
 * - `{ action: 'code', code }`: the redirected URL (or code) pasted back in the browser flow
 * - `{ action: 'cancel' }`, `{ action: 'signout' }`
 */
export async function POST(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    const connection = await findChatGptConnection(user.userId, context)
    if (!connection) return notFound()
    try {
        const body = await request.json() as Record<string, unknown>
        if (body.action === 'start') {
            if (body.method !== 'device_code' && body.method !== 'browser') throw new AgentConnectionError('Choose a sign-in method.')
            await startChatGptLogin({ ownerId: user.userId, connectionId: connection.id, method: body.method })
        } else if (body.action === 'code') {
            const code = typeof body.code === 'string' ? body.code.trim() : ''
            if (!code) throw new AgentConnectionError('Paste the address the browser was redirected to.')
            if (!submitChatGptLoginCode(connection.id, code)) throw new AgentConnectionError('This sign-in is no longer waiting for a code. Start again.', 409)
        } else if (body.action === 'cancel') {
            cancelChatGptLogin(connection.id)
        } else if (body.action === 'signout') {
            await signOutChatGpt(user.userId, connection.id)
        } else {
            throw new AgentConnectionError('Unknown action.')
        }
        return respond(connection.id)
    } catch (error) {
        return agentErrorResponse(error, 'ChatGPT sign-in failed')
    }
}
