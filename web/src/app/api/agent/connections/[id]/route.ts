import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import {
    deleteAgentConnection,
    serializeAgentConnection,
    updateAgentConnection,
} from '@/lib/server/agent/connection-admin'
import { agentErrorResponse, notAuthenticated, notFound } from '@/lib/server/agent/http'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

type Context = { params: Promise<{ id: string }> }

async function findConnection(ownerId: string, context: Context) {
    const { id } = await context.params
    return prisma.agentConnection.findFirst({ where: { id, ownerId } })
}

export async function PUT(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    const connection = await findConnection(user.userId, context)
    if (!connection) return notFound()
    try {
        const updated = await updateAgentConnection(connection, await request.json())
        return NextResponse.json({ connection: serializeAgentConnection(updated) })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to update the connection')
    }
}

export async function DELETE(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    const connection = await findConnection(user.userId, context)
    if (!connection) return notFound()
    try {
        await deleteAgentConnection(connection)
        return NextResponse.json({ message: 'Deleted' })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to delete the connection')
    }
}
