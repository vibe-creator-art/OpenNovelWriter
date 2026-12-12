import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { normalizeModelRef } from '@/lib/model-refs'
import { isAbortError } from '@/lib/server/abort-error'
import { loadRunnableModel, ModelRunError, runModel, type RunModelMessage } from '@/lib/server/model-runner'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ROLES = new Set<RunModelMessage['role']>(['system', 'user', 'assistant'])

/** The request's turns, or the reason they are invalid. */
function parseMessages(value: unknown): RunModelMessage[] | string {
    if (!Array.isArray(value) || value.length === 0) return 'messages must be a non-empty array.'
    const messages: RunModelMessage[] = []
    for (const item of value) {
        const role = item?.role
        if (!ROLES.has(role) || typeof item?.content !== 'string') {
            return 'Each message needs a role (system, user or assistant) and string content.'
        }
        messages.push({ role, content: item.content })
    }
    if (!messages.some((message) => message.content.trim())) return 'Every message is empty.'
    return messages
}

/**
 * Run one model once and stream its reply as NDJSON: `text_delta` / `reasoning_delta` events, then
 * `end { text, reasoningText?, usage? }` or `error { code, message }`. An abort ends the stream
 * without an event.
 */
export async function POST(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

    const body = await request.json().catch(() => null)
    const ref = normalizeModelRef(body)
    if (!ref) return NextResponse.json({ detail: 'connectionId and modelId are required.' }, { status: 400 })
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
    if (!sessionId) return NextResponse.json({ detail: 'sessionId is required.' }, { status: 400 })
    const messages = parseMessages(body?.messages)
    if (typeof messages === 'string') return NextResponse.json({ detail: messages }, { status: 400 })

    let target: Awaited<ReturnType<typeof loadRunnableModel>>
    try {
        target = await loadRunnableModel(user.userId, ref)
    } catch (error) {
        if (error instanceof ModelRunError && error.code === 'MODEL_NOT_FOUND') {
            return NextResponse.json({ detail: error.message }, { status: 404 })
        }
        throw error
    }

    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            const isOpen = () => controller.desiredSize !== null
            const write = (event: unknown) => {
                if (!isOpen()) return
                try {
                    controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
                } catch {
                    // The client already dropped the stream.
                }
            }
            void (async () => {
                try {
                    const result = await runModel(target, {
                        sessionId,
                        messages,
                        signal: request.signal,
                        onTextDelta: (delta) => write({ type: 'text_delta', delta }),
                        onReasoningDelta: (delta) => write({ type: 'reasoning_delta', delta }),
                    })
                    write({ type: 'end', text: result.text, reasoningText: result.reasoningText, usage: result.usage })
                } catch (error) {
                    if (!isAbortError(error, request.signal)) {
                        console.error('AI model run failed:', error)
                        write({
                            type: 'error',
                            code: error instanceof ModelRunError ? error.code : 'MODEL_RUN_FAILED',
                            message: error instanceof Error ? error.message : 'Failed to run the model.',
                        })
                    }
                } finally {
                    if (isOpen()) {
                        try {
                            controller.close()
                        } catch {
                            // Already closed.
                        }
                    }
                }
            })()
        },
    })

    return new Response(stream, {
        status: 200,
        headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-store',
        },
    })
}
