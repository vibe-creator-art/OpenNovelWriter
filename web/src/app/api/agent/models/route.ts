import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { fetchUpstreamModels } from '@/lib/server/agent/connection-admin'
import { getAgentDefaultModels, listAgentModelGroups } from '@/lib/server/agent/connections'
import { agentErrorResponse, notAuthenticated } from '@/lib/server/agent/http'

/**
 * Every connection's models, grouped, and the new-session default of each category. Hidden models
 * come with `shown: false` (pickers leave them out); the embedding and reranker models are left out.
 */
export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    try {
        const [groups, defaultModels] = await Promise.all([listAgentModelGroups(user.userId), getAgentDefaultModels(user.userId)])
        return NextResponse.json({ groups, defaultModels })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to list models')
    }
}

/** Models the upstream service offers, for adding the ones Pi's catalog lacks (F45). */
export async function POST(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    try {
        return NextResponse.json({ models: await fetchUpstreamModels(user.userId, await request.json()) })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to fetch models')
    }
}
