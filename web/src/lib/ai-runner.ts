import { ApiError } from '@/lib/api'
import { useAiRunUiStore } from '@/lib/ai-run-ui-store'
import type { ModelOption } from '@/lib/model-refs'
import { useAuthStore } from '@/lib/store'

export type RunChatMessage = {
    role: 'system' | 'user' | 'assistant'
    content: string
}

export type ModelTokenUsage = {
    inputTokens: number
    outputTokens: number
    totalTokens: number
}

export type ModelRunResult = {
    text: string
    reasoningText?: string
    usage?: ModelTokenUsage
}

type RunEvent =
    | { type: 'text_delta'; delta: string }
    | { type: 'reasoning_delta'; delta: string }
    | { type: 'end'; text?: string; reasoningText?: string; usage?: ModelTokenUsage }
    | { type: 'error'; code?: string; message?: string }

type RunCallbacks = {
    signal?: AbortSignal
    onTextDelta?: (delta: string) => Promise<void> | void
    onReasoningDelta?: (delta: string) => Promise<void> | void
}

function isAbortError(error: unknown) {
    return (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && error.name === 'AbortError')
    )
}

/** POST /api/ai/run and read its NDJSON reply. */
async function streamRun(
    body: { connectionId: string; modelId: string; sessionId: string; messages: RunChatMessage[] },
    callbacks: RunCallbacks
): Promise<ModelRunResult> {
    const token = useAuthStore.getState().token
    if (!token) {
        throw new ApiError(401, 'Not authenticated - no token available')
    }

    const response = await fetch('/api/ai/run', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: callbacks.signal,
    })

    if (!response.ok) {
        const error = await response.json().catch(() => ({ detail: 'Request failed' }))
        throw new ApiError(response.status, error.detail || 'Request failed', error)
    }

    const reader = response.body?.getReader()
    if (!reader) return { text: '' }

    const decoder = new TextDecoder()
    let buffer = ''
    let text = ''
    let reasoningText = ''
    let usage: ModelTokenUsage | undefined

    const consumeLine = async (line: string) => {
        const trimmed = line.trim()
        if (!trimmed) return
        const event = JSON.parse(trimmed) as RunEvent

        if (event.type === 'text_delta') {
            text += event.delta
            await callbacks.onTextDelta?.(event.delta)
            return
        }

        if (event.type === 'reasoning_delta') {
            reasoningText += event.delta
            await callbacks.onReasoningDelta?.(event.delta)
            return
        }

        if (event.type === 'end') {
            text = event.text ?? text
            reasoningText = event.reasoningText ?? reasoningText
            usage = event.usage
            return
        }

        if (event.type === 'error') {
            throw new Error(event.message || 'Failed to run model.')
        }
    }

    try {
        while (true) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })

            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
                await consumeLine(line)
            }
        }

        const trailing = buffer + decoder.decode()
        if (trailing.trim()) {
            await consumeLine(trailing)
        }
    } finally {
        reader.releaseLock()
    }

    return { text, reasoningText: reasoningText.trim() ? reasoningText : undefined, usage }
}

/**
 * Run one model once on `messages`, streaming its reply into the callbacks. A failure other than
 * an abort also opens the global failure dialog (ai-run-ui), then rethrows.
 */
export async function runModel(
    options: RunCallbacks & {
        model: Pick<ModelOption, 'connectionId' | 'modelId' | 'name' | 'connectionName'>
        /** Stable per conversation or panel; OpenCode routes a conversation's requests by it. */
        sessionId: string
        messages: RunChatMessage[]
    }
): Promise<ModelRunResult> {
    const { model, sessionId, messages, ...callbacks } = options
    try {
        return await streamRun({ connectionId: model.connectionId, modelId: model.modelId, sessionId, messages }, callbacks)
    } catch (error) {
        if (!isAbortError(error)) {
            useAiRunUiStore.getState().showFailure({
                model: { name: model.name, connectionName: model.connectionName },
                message: error instanceof Error ? error.message : String(error),
            })
        }
        throw error
    }
}
