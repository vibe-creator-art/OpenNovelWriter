import { NextResponse } from 'next/server'

import { AgentConnectionError } from '@/lib/server/agent/connection-admin'
import { ChatGptNotSignedInError } from '@/lib/server/agent/chatgpt-backend'

/** JSON error response for the agent connection routes; unexpected errors are logged. */
export function agentErrorResponse(error: unknown, fallback: string) {
    if (error instanceof AgentConnectionError) return NextResponse.json({ detail: error.message }, { status: error.status })
    if (error instanceof ChatGptNotSignedInError) return NextResponse.json({ detail: error.message }, { status: 409 })
    if (error instanceof SyntaxError) return NextResponse.json({ detail: 'Invalid request body.' }, { status: 400 })
    console.error(`${fallback}:`, error)
    const detail = error instanceof Error && error.message ? error.message : fallback
    return NextResponse.json({ detail }, { status: 500 })
}

export function notAuthenticated() {
    return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
}

export function notFound() {
    return NextResponse.json({ detail: 'Not found' }, { status: 404 })
}
