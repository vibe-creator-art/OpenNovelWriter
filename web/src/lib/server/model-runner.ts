/**
 * Runs one model once (chapter continuation, the Agent's run_llm),
 * streaming, on the user's Pi model runtime. No fallback, no sampling settings: thinking is "high"
 * where the model has it (D20), output is the model's limit (D21), and temperature is never sent (D19).
 */

import type { Api, AssistantMessage, Context, Message, Model, Usage } from '@earendil-works/pi-ai'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'

import { clampThinkingLevel } from '@/lib/agent-models'
import { encodeModelRefToken, formatModelLabel, type ModelRef } from '@/lib/model-refs'
import {
    AgentModelUnavailableError,
    getModelThinkingLevels,
    isConnectionReady,
    listAgentModelGroups,
    resolveAgentModel,
} from '@/lib/server/agent/connections'

/** One turn as the editor and run_llm send it. */
export type RunModelMessage = {
    role: 'system' | 'user' | 'assistant'
    content: string
}

export type ModelRunUsage = { inputTokens: number; outputTokens: number; totalTokens: number }

export type ModelRunResult = {
    text: string
    reasoningText?: string
    usage?: ModelRunUsage
    /** The reply stopped at the model's output limit; `text` holds what arrived. */
    truncated: boolean
}

/** A model resolved for a run: the user's runtime, Pi's model and the names to show. */
export type RunnableModel = {
    runtime: Pick<ModelRuntime, 'streamSimple'>
    model: Model<Api>
    modelName: string
    connectionName: string
}

export type ModelRunErrorCode = 'MODEL_NOT_FOUND' | 'MODEL_RUN_FAILED'

export class ModelRunError extends Error {
    readonly code: ModelRunErrorCode

    constructor(code: ModelRunErrorCode, message: string) {
        super(message)
        this.name = 'ModelRunError'
        this.code = code
    }
}

/** The model a ref names, on a ready connection. Throws ModelRunError('MODEL_NOT_FOUND') otherwise. */
export async function loadRunnableModel(ownerId: string, ref: ModelRef): Promise<RunnableModel> {
    let resolved: Awaited<ReturnType<typeof resolveAgentModel>>
    try {
        resolved = await resolveAgentModel({ ownerId, connectionId: ref.connectionId, modelId: ref.modelId })
    } catch (error) {
        if (error instanceof AgentModelUnavailableError) throw new ModelRunError('MODEL_NOT_FOUND', error.message)
        throw error
    }
    const { runtime, connection, model } = resolved
    if (!isConnectionReady(connection)) {
        throw new ModelRunError('MODEL_NOT_FOUND', `Connection "${connection.name}" is not signed in or has no API key.`)
    }
    return { runtime, model, modelName: model.name || model.id, connectionName: connection.name }
}

export async function runModel(target: RunnableModel, input: {
    /** Always set: OpenCode routes a conversation by it, and providers key prompt caching on it. */
    sessionId: string
    messages: RunModelMessage[]
    signal?: AbortSignal
    onTextDelta?: (delta: string) => Promise<void> | void
    onReasoningDelta?: (delta: string) => Promise<void> | void
}): Promise<ModelRunResult> {
    const { model } = target
    if (input.signal?.aborted) throw abortError()
    const context = toPiContext(model, input.messages)
    const level = clampThinkingLevel(getModelThinkingLevels(model), 'high')
    // maxTokens is left out: Pi's streamSimple then sends the model's output limit, fitted to the
    // context window, on every protocol.
    const stream = target.runtime.streamSimple(model, context, {
        sessionId: input.sessionId,
        signal: input.signal,
        // run_llm shares the Agent session's id; a one-off call must not replace that conversation's
        // server-side continuation state (Anthropic message threads).
        disableContinuation: true,
        ...(level === 'off' ? {} : { reasoning: level }),
    })
    for await (const event of stream) {
        if (event.type === 'text_delta' && event.delta) await input.onTextDelta?.(event.delta)
        else if (event.type === 'thinking_delta' && event.delta) await input.onReasoningDelta?.(event.delta)
    }
    const message = await stream.result()

    // Pi reports failures in the message instead of throwing.
    if (message.stopReason === 'aborted' && input.signal?.aborted) throw abortError()
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
        throw new ModelRunError('MODEL_RUN_FAILED', message.errorMessage || 'The model request failed.')
    }
    const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    const reasoning = message.content.flatMap((block) => (block.type === 'thinking' && !block.redacted ? [block.thinking] : [])).join('')
    return {
        text,
        ...(reasoning.trim() ? { reasoningText: reasoning } : {}),
        ...toRunUsage(message.usage),
        truncated: message.stopReason === 'length',
    }
}

function abortError() {
    return new DOMException('Aborted', 'AbortError')
}

/** Pi's `input` leaves out cache reads and writes; the prompt size is all three. */
function toRunUsage(usage: Usage | undefined): { usage?: ModelRunUsage } {
    if (!usage) return {}
    const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite
    const outputTokens = usage.output
    const totalTokens = usage.totalTokens || inputTokens + outputTokens
    // All zero: the service reported no usage.
    if (inputTokens === 0 && outputTokens === 0 && totalTokens === 0) return {}
    return { usage: { inputTokens, outputTokens, totalTokens } }
}

/**
 * Pi's request context for the turns. Leading system turns become the system prompt. Later system
 * turns stay system messages only where Pi sends them in place; elsewhere Pi would fold them into
 * the system prompt, so they become user turns to keep their position.
 */
function toPiContext(model: Model<Api>, turns: RunModelMessage[]): Context {
    const kept = turns.filter((turn) => turn.content.trim())
    const firstNonSystem = kept.findIndex((turn) => turn.role !== 'system')
    const leading = (firstNonSystem < 0 ? kept : kept.slice(0, firstNonSystem)).map((turn) => turn.content).join('\n\n')
    // A prompt of system turns only: providers need a user turn, so the text goes as one.
    if (firstNonSystem < 0) return { messages: leading ? [{ role: 'user', content: leading, timestamp: Date.now() }] : [] }

    const systemInPlace = keepsLaterSystemMessages(model)
    const messages: Message[] = []
    for (const turn of kept.slice(firstNonSystem)) {
        const timestamp = Date.now()
        if (turn.role === 'system') {
            messages.push(systemInPlace ? { role: 'system', content: turn.content, timestamp } : { role: 'user', content: turn.content, timestamp })
        } else if (turn.role === 'user') {
            messages.push({ role: 'user', content: turn.content, timestamp })
        } else {
            messages.push(earlierReply(model, turn.content, timestamp))
        }
    }
    return { ...(leading ? { systemPrompt: leading } : {}), messages }
}

/** APIs that send a later system message in place when the model's compat flag allows it. Gemini never does. */
const IN_PLACE_SYSTEM_APIS = new Set<string>([
    'openai-completions',
    'openai-responses',
    'openai-codex-responses',
    'azure-openai-responses',
    'anthropic-messages',
    'mistral-conversations',
])

function keepsLaterSystemMessages(model: Model<Api>) {
    const compat = model.compat as { supportsMidConvoSystemMessages?: boolean } | undefined
    return IN_PLACE_SYSTEM_APIS.has(model.api) && compat?.supportsMidConvoSystemMessages === true
}

/** An earlier assistant turn, as a finished reply of this model. */
function earlierReply(model: Model<Api>, text: string, timestamp: number): AssistantMessage {
    return {
        role: 'assistant',
        content: [{ type: 'text', text }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp,
    }
}

/** A bound model as the Agent sees it: `model` is the run_llm TOKEN, `name` is "模型名（连接名）". */
export type BoundModel = { model: string; name: string }

/**
 * The prompt-bound models a run can offer, in binding order: those on a ready connection that are
 * shown in pickers. Others are left out.
 */
export async function describeBoundModels(ownerId: string, refs: ModelRef[]): Promise<BoundModel[]> {
    if (refs.length === 0) return []
    const groups = await listAgentModelGroups(ownerId)
    return refs.flatMap((ref) => {
        const group = groups.find((item) => item.connectionId === ref.connectionId && item.ready)
        const model = group?.models.find((item) => item.id === ref.modelId && item.shown)
        return group && model ? [{ model: encodeModelRefToken(ref), name: formatModelLabel(model.name, group.name) }] : []
    })
}
