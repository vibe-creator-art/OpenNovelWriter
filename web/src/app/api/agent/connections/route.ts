import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import {
    createAgentConnection,
    getAgentCatalogs,
    serializeAgentConnection,
} from '@/lib/server/agent/connection-admin'
import { getAgentDefaultModels } from '@/lib/server/agent/connections'
import { agentErrorResponse, notAuthenticated } from '@/lib/server/agent/http'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

/** Every connection of the user, Pi's catalogs for the built-in types, and the new-session default of each category. */
export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    try {
        const [connections, defaultModels] = await Promise.all([
            prisma.agentConnection.findMany({ where: { ownerId: user.userId }, orderBy: { createdAt: 'asc' } }),
            getAgentDefaultModels(user.userId),
        ])
        return NextResponse.json({
            connections: connections.map(serializeAgentConnection),
            catalogs: getAgentCatalogs(),
            defaultModels,
        })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to list connections')
    }
}

export async function POST(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    try {
        const connection = await createAgentConnection(user.userId, await request.json())
        return NextResponse.json({ connection: serializeAgentConnection(connection) })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to create the connection')
    }
}
