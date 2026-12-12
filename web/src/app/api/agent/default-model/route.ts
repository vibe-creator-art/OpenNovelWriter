import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { setAgentDefaultModel } from '@/lib/server/agent/connection-admin'
import { agentErrorResponse, notAuthenticated } from '@/lib/server/agent/http'

/**
 * Set the model new sessions of one category start on:
 * `{ category, choice: { connectionId, modelId, thinkingLevel } }`, or `choice: null` for a chapter category to follow general.
 */
export async function PUT(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return notAuthenticated()
    try {
        return NextResponse.json({ defaultModels: await setAgentDefaultModel(user.userId, await request.json()) })
    } catch (error) {
        return agentErrorResponse(error, 'Failed to set the default model')
    }
}
