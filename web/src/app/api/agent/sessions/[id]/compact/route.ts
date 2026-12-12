import { registerLiveAgentMessages } from '@/lib/server/agent-live-messages'
import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { AgentRunStoppedError, finishAgentRun, reserveAgentRun, runAgentCompaction } from '@/lib/server/agent/runtime'
import { startSseHeartbeat } from '@/lib/server/agent/sse-heartbeat'
import { parseAgentSessionMessages, serializeAgentSession, type AgentSessionMessage } from '@/lib/server/agent-session'

interface RouteContext {
    params: Promise<unknown>
}

const prisma = getPrismaClient({ ensureModel: 'agentSession' })
const encoder = new TextEncoder()

async function getRouteId(params: Promise<unknown>) {
    const resolved = await params
    return typeof resolved === 'object' && resolved !== null && typeof (resolved as { id?: unknown }).id === 'string'
        ? (resolved as { id: string }).id
        : ''
}

function encodeSse(event: string, data: unknown) {
    return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

/** Something the model produced: a reply, its reasoning or a tool call. A turn may end with no text. */
function isModelOutput(message: AgentSessionMessage) {
    return message.role === 'assistant' || (message.role === 'event' && (message.kind === 'tool' || message.kind === 'reasoning'))
}

// Manually compact the session's context (the `/compact` slash command) with the novel summary.
// Same SSE shape as the message route, minus the user message; the "Context compacted" divider is
// persisted so it survives a reload.
export async function POST(request: NextRequest, { params }: RouteContext) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    const id = await getRouteId(params)
    const existing = await prisma.agentSession.findFirst({
        where: { id, ownerId: user.userId },
    })
    if (!existing) return NextResponse.json({ detail: 'Agent session not found' }, { status: 404 })
    const now = new Date()
    const currentMessages = parseAgentSessionMessages(existing.messagesJson)
    if (!currentMessages.some(isModelOutput)) {
        return NextResponse.json({ detail: 'This session has nothing to compact yet.' }, { status: 400 })
    }
    const activeRun = reserveAgentRun(id, 'compact')
    if (!activeRun) {
        return NextResponse.json({ detail: 'Agent session is already running.' }, { status: 409 })
    }

    let claimResult: { count: number }
    try {
        claimResult = await prisma.agentSession.updateMany({
            where: existing.status === 'running'
                ? { id, ownerId: user.userId, status: 'running', updatedAt: existing.updatedAt }
                : { id, ownerId: user.userId, status: existing.status },
            data: {
                draftContent: '',
                status: 'running',
                lastError: null,
                unreadCompletionAt: null,
                updatedAt: now,
            },
        })
    } catch (error) {
        finishAgentRun(activeRun)
        throw error
    }
    if (claimResult.count !== 1) {
        finishAgentRun(activeRun)
        return NextResponse.json({ detail: 'Agent session is already running.' }, { status: 409 })
    }

    const streamState = { closed: false, stopHeartbeat: () => {} }
    const bodyStream = new ReadableStream<Uint8Array>({
        async start(controller) {
            const write = (chunk: Uint8Array) => {
                if (streamState.closed) return
                try {
                    controller.enqueue(chunk)
                } catch {
                    streamState.closed = true
                }
            }
            const send = (event: string, data: unknown) => write(encodeSse(event, data))
            const close = () => {
                streamState.stopHeartbeat()
                if (streamState.closed) return
                streamState.closed = true
                try {
                    controller.close()
                } catch {
                    return
                }
            }
            const streamedMessages = [...currentMessages]
            const releaseLiveMessages = registerLiveAgentMessages(id, streamedMessages)

            streamState.stopHeartbeat = startSseHeartbeat(write)
            try {
                const result = await runAgentCompaction({
                    run: activeRun,
                    ownerId: user.userId,
                    novelId: existing.novelId,
                    sessionId: existing.id,
                    category: existing.category,
                    connectionId: existing.connectionId,
                    modelId: existing.modelId,
                    reasoningEffort: existing.reasoningEffort,
                    messages: streamedMessages,
                    send,
                })
                const session = await prisma.agentSession.update({
                    where: { id },
                    data: {
                        connectionId: result.connectionId || existing.connectionId,
                        messagesJson: JSON.stringify(streamedMessages),
                        status: 'idle',
                        lastError: null,
                        updatedAt: new Date(),
                    },
                })

                send('done', { session: serializeAgentSession(session) })
            } catch (error) {
                if (error instanceof AgentRunStoppedError) {
                    const session = await prisma.agentSession.update({
                        where: { id },
                        data: {
                            messagesJson: JSON.stringify(streamedMessages),
                            status: 'idle',
                            lastError: null,
                            updatedAt: new Date(),
                        },
                    })
                    send('done', { session: serializeAgentSession(session) })
                    return
                }
                console.error('Agent compaction failed:', error)
                const message = error instanceof Error ? error.message : 'Compaction failed.'
                const failedAt = new Date()
                const session = await prisma.agentSession.update({
                    where: { id },
                    data: {
                        messagesJson: JSON.stringify(streamedMessages),
                        status: 'error',
                        lastError: message,
                        unreadCompletionAt: failedAt,
                        updatedAt: failedAt,
                    },
                })

                send('error', { session: serializeAgentSession(session), detail: message })
            } finally {
                releaseLiveMessages()
                finishAgentRun(activeRun)
                close()
            }
        },
        cancel() {
            streamState.closed = true
            streamState.stopHeartbeat()
        },
    })

    return new Response(bodyStream, {
        status: 200,
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
        },
    })
}
