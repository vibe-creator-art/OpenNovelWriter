import type { Usage } from '@earendil-works/pi-ai'
import { calculateContextTokens, type AgentSession, type AgentSessionEvent } from '@earendil-works/pi-coding-agent'

import type { AgentRunEvent } from '@/lib/api'
import type { AgentWorkStatus } from '@/lib/agent-work-events'
import { isNothingToCompact } from '@/lib/server/agent/compaction'
import { measureAgentContext } from '@/lib/server/agent/context-breakdown'
import { UPDATE_PLAN_TOOL, type PlanUpdateDetails } from '@/lib/server/agent/tools/interaction'
import { projectAgentRunEvent } from '@/lib/server/agent-message-projection'
import type { AgentContextWindow, AgentSessionMessage, AgentTokenUsage } from '@/lib/server/agent-session'

/** Text that shows nothing: white space and zero-width characters. */
const BLANK_TEXT = /^[\s\u200b\u200c\u200d\u2060\ufeff]*$/

export type AgentSseSend = (event: string, data: unknown) => void

const TOOL_UPDATE_INTERVAL_MS = 500
const TITLE_ARG_LIMIT = 200

/**
 * Turns one Pi run's events into ONW messages and SSE events (plan §5.2). The SSE shapes are the ones
 * the frontend already reads: assistant_delta, reasoning_delta, event, context_window.
 * `messages` is the session's full message list; it is mutated in place so the live-message registry
 * and the final save see the same array.
 */
export class AgentRunRecorder {
    private assistantCount = 0
    private assistantBase = ''
    private compactionCount = 0
    private readonly toolUpdateAt = new Map<string, number>()
    private readonly createdAt = new Map<string, string>()
    contextWindow: AgentContextWindow | null = null
    /** Error of the last assistant response, if it failed. Cleared by a later successful response. */
    lastError: string | null = null
    aborted = false
    /** Index of the first message this run adds; the ones before it belong to earlier turns. */
    private readonly runStart: number

    constructor(private readonly options: {
        runId: string
        session: AgentSession
        messages: AgentSessionMessage[]
        send: AgentSseSend
        /** Called after each model turn (one request plus its tool calls), to save progress. */
        onCheckpoint?: () => void
    }) {
        this.runStart = options.messages.length
    }

    handle(event: AgentSessionEvent) {
        switch (event.type) {
            case 'message_start':
                if (event.message.role === 'assistant') {
                    this.assistantCount += 1
                    this.assistantBase = `agent_${this.options.runId}_${this.assistantCount}`
                }
                return
            case 'message_update':
                this.handleAssistantStream(event.assistantMessageEvent)
                return
            case 'message_end':
                if (event.message.role === 'assistant') this.handleAssistantEnd(event.message)
                return
            case 'tool_execution_start':
                // update_plan shows as the progress card, not a tool card (plan §5.2).
                if (event.toolName === UPDATE_PLAN_TOOL) return
                this.upsertTool(event.toolCallId, event.toolName, event.args, '', 'running', true)
                return
            case 'tool_execution_update': {
                if (event.toolName === UPDATE_PLAN_TOOL) return
                const last = this.toolUpdateAt.get(event.toolCallId) ?? 0
                const now = Date.now()
                const send = now - last >= TOOL_UPDATE_INTERVAL_MS
                if (send) this.toolUpdateAt.set(event.toolCallId, now)
                this.upsertTool(event.toolCallId, event.toolName, event.args, toolResultText(event.partialResult), 'running', send)
                return
            }
            case 'tool_execution_end':
                this.toolUpdateAt.delete(event.toolCallId)
                if (event.toolName === UPDATE_PLAN_TOOL && !event.isError) {
                    this.emitPlanUpdate(event.toolCallId, event.result)
                    return
                }
                this.upsertTool(event.toolCallId, event.toolName, undefined, toolResultText(event.result), event.isError ? 'failed' : 'completed', true)
                return
            case 'turn_end':
                // Pi persists the assistant message only after message_end listeners run,
                // so session totals include it from turn_end on.
                if (event.message.role === 'assistant') this.updateContextWindow(event.message.usage)
                this.options.onCheckpoint?.()
                return
            case 'compaction_start':
                this.compactionCount += 1
                this.emitEvent({ id: this.compactionId(), kind: 'context_compaction', title: '', content: 'running' })
                return
            case 'compaction_end': {
                const skipped = isNothingToCompact(event.errorMessage)
                const failed = !event.result && !event.aborted && !skipped
                if (failed) console.warn(`[agent] compaction failed: ${event.errorMessage ?? 'unknown error'}`)
                this.emitEvent({
                    id: this.compactionId(),
                    kind: 'context_compaction',
                    title: '',
                    content: event.result ? 'done' : event.aborted ? 'cancelled' : skipped ? 'skipped' : 'failed',
                    ...(failed ? { workStatus: 'failed' as const } : {}),
                })
                if (event.result) {
                    const contextWindow = this.buildContextWindow(null)
                    if (contextWindow) this.attachContextWindow(this.compactionId(), contextWindow)
                }
                return
            }
            case 'auto_retry_start':
                console.warn(`[agent] retry ${event.attempt}/${event.maxAttempts} in ${event.delayMs}ms: ${event.errorMessage}`)
                // Shown while the run waits; nothing is stored, the retried reply replaces it.
                this.options.send('retry', {
                    attempt: event.attempt,
                    maxAttempts: event.maxAttempts,
                    delayMs: event.delayMs,
                    detail: event.errorMessage,
                })
                return
            default:
                return
        }
    }

    private handleAssistantStream(event: Extract<AgentSessionEvent, { type: 'message_update' }>['assistantMessageEvent']) {
        switch (event.type) {
            case 'text_delta': {
                const id = `${this.assistantBase}_text_${event.contentIndex}`
                const createdAt = this.timestamp(id)
                this.appendMessageText(id, 'assistant', event.delta, createdAt)
                this.options.send('assistant_delta', { id, delta: event.delta, createdAt })
                return
            }
            case 'text_end': {
                const id = `${this.assistantBase}_text_${event.contentIndex}`
                const message = this.options.messages.find((item) => item.id === id)
                if (message && message.content !== event.content) message.content = event.content
                return
            }
            case 'thinking_delta': {
                const id = `${this.assistantBase}_thinking_${event.contentIndex}`
                const createdAt = this.timestamp(id)
                this.appendMessageText(id, 'event', event.delta, createdAt, { kind: 'reasoning', workStatus: 'running' })
                this.options.send('reasoning_delta', { id, delta: event.delta, createdAt })
                return
            }
            case 'thinking_end': {
                const id = `${this.assistantBase}_thinking_${event.contentIndex}`
                if (!event.content.trim() && !this.options.messages.some((item) => item.id === id)) return
                this.emitEvent({ id, kind: 'reasoning', title: '', content: event.content, workStatus: 'completed' })
                return
            }
            default:
                return
        }
    }

    private handleAssistantEnd(message: Extract<AgentSessionEvent, { type: 'message_end' }>['message'] & { role: 'assistant' }) {
        // A reply that shows nothing is not kept. A provider that fails partway sometimes streams only a
        // space, or a space and a zero-width space, first; Pi leaves the failed reply out of the
        // model's context and retries, and the stored conversation leaves it out too.
        for (let index = this.options.messages.length - 1; index >= this.runStart; index -= 1) {
            const item = this.options.messages[index]
            if (item.role === 'assistant' && item.id.startsWith(`${this.assistantBase}_text_`) && BLANK_TEXT.test(item.content)) {
                this.options.messages.splice(index, 1)
            }
        }
        // Close any reasoning block the stream did not end (aborted or failed responses).
        for (const item of this.options.messages) {
            if (item.kind === 'reasoning' && item.workStatus === 'running' && item.id.startsWith(`${this.assistantBase}_`)) {
                item.workStatus = 'completed'
                this.options.send('event', this.toRunEvent(item))
            }
        }
        if (message.stopReason === 'aborted') {
            this.aborted = true
        } else if (message.stopReason === 'error') {
            this.lastError = message.errorMessage || 'The model request failed.'
        } else {
            this.lastError = null
        }
    }

    private updateContextWindow(usage: Usage) {
        // A request that failed before the model answered reports no usage.
        if (calculateContextTokens(usage) === 0) return
        const contextWindow = this.buildContextWindow(usage)
        if (!contextWindow) return
        this.contextWindow = contextWindow
        // The window goes on the run's latest message (a reply, or a tool call when the turn wrote no
        // text), never on an earlier turn's. A run that added nothing leaves placing it to the route.
        const index = this.options.messages.length - 1
        if (index >= this.runStart) this.options.messages[index] = { ...this.options.messages[index], contextWindow }
        this.options.send('context_window', { contextWindow })
    }

    private buildContextWindow(usage: Usage | null): AgentContextWindow | null {
        const session = this.options.session
        const totalTokens = session.model?.contextWindow ?? 0
        if (!totalTokens) return null
        const reportedTokens = usage ? calculateContextTokens(usage) : (session.getContextUsage()?.tokens ?? null)
        const { usedTokens, breakdown } = measureAgentContext(session, reportedTokens)
        const stats = session.getSessionStats().tokens
        return {
            usedTokens,
            totalTokens,
            usagePercent: Math.min(100, Math.round((usedTokens / totalTokens) * 1000) / 10),
            remainingTokens: Math.max(0, totalTokens - usedTokens),
            lastTokenUsage: usage ? toTokenUsage(usage.input, usage.cacheRead, usage.cacheWrite, usage.output, usage.reasoning ?? 0) : null,
            totalTokenUsage: toTokenUsage(stats.input, stats.cacheRead, stats.cacheWrite, stats.output, 0),
            breakdown,
        }
    }

    private upsertTool(toolCallId: string, toolName: string, args: unknown, output: string, workStatus: AgentWorkStatus, send: boolean) {
        const id = `agent_tool_${toolCallId}`
        const existing = this.options.messages.find((item) => item.id === id)
        const toolInput = args === undefined ? existing?.toolInput : JSON.stringify(args, null, 2)
        const title = existing ? (existing.content.split('\n\n')[0] ?? toolName) : toolTitle(toolName, args)
        const message: AgentSessionMessage = {
            id,
            role: 'event',
            kind: 'tool',
            workStatus,
            ...(toolInput ? { toolInput } : {}),
            content: [title, output].filter(Boolean).join('\n\n'),
            createdAt: existing?.createdAt ?? this.timestamp(id),
        }
        this.upsertMessage(message)
        if (send) this.options.send('event', this.toRunEvent(message))
    }

    /** The plan progress card reads the latest plan_update event: `Updated Plan` + the plan as JSON. */
    private emitPlanUpdate(toolCallId: string, result: unknown) {
        const details = (result as { details?: PlanUpdateDetails } | null)?.details
        if (!details?.plan) return
        this.emitEvent({
            id: `agent_plan_${toolCallId}`,
            kind: 'plan_update',
            title: 'Updated Plan',
            content: JSON.stringify({ explanation: details.explanation, plan: details.plan }, null, 2),
        })
    }

    private emitEvent(input: { id: string; kind: string; title: string; content: string; workStatus?: AgentWorkStatus }) {
        const existing = this.options.messages.find((item) => item.id === input.id)
        const message: AgentSessionMessage = {
            ...(existing ?? {}),
            id: input.id,
            role: 'event',
            kind: input.kind,
            ...(input.workStatus ? { workStatus: input.workStatus } : {}),
            content: [input.title, input.content].filter(Boolean).join('\n\n'),
            createdAt: existing?.createdAt ?? this.timestamp(input.id),
        }
        this.upsertMessage(message)
        this.options.send('event', this.toRunEvent(message))
    }

    /** Add an event message from outside the Pi stream, such as a steering message. */
    addEvent(event: AgentRunEvent) {
        const message: AgentSessionMessage = {
            id: event.id,
            role: 'event',
            kind: event.kind,
            ...(event.workStatus ? { workStatus: event.workStatus } : {}),
            content: [event.title, event.content].filter(Boolean).join('\n\n'),
            ...(event.attachments ? { attachments: event.attachments } : {}),
            ...(event.jsonArtifacts?.length ? { jsonArtifacts: event.jsonArtifacts } : {}),
            ...(event.responseAnnotations ? { responseAnnotations: event.responseAnnotations } : {}),
            createdAt: event.createdAt,
        }
        this.upsertMessage(message)
        this.options.send('event', projectAgentRunEvent(event))
    }

    private toRunEvent(message: AgentSessionMessage): AgentRunEvent {
        const separator = message.content.indexOf('\n\n')
        return projectAgentRunEvent({
            id: message.id,
            kind: message.kind ?? 'tool',
            title: separator < 0 ? message.content : message.content.slice(0, separator),
            content: separator < 0 ? '' : message.content.slice(separator + 2),
            ...(message.workStatus ? { workStatus: message.workStatus } : {}),
            ...(message.toolInput ? { toolInput: message.toolInput } : {}),
            createdAt: message.createdAt,
        })
    }

    private attachContextWindow(id: string, contextWindow: AgentContextWindow) {
        const index = this.options.messages.findIndex((item) => item.id === id)
        if (index >= 0) this.options.messages[index] = { ...this.options.messages[index], contextWindow }
        this.contextWindow = contextWindow
        this.options.send('context_window', { contextWindow })
    }

    private appendMessageText(
        id: string,
        role: 'assistant' | 'event',
        delta: string,
        createdAt: string,
        extra: Partial<AgentSessionMessage> = {},
    ) {
        const existing = this.options.messages.find((item) => item.id === id)
        if (existing) {
            existing.content += delta
            return
        }
        this.options.messages.push({ id, role, content: delta, createdAt, ...extra })
    }

    private upsertMessage(message: AgentSessionMessage) {
        const index = this.options.messages.findIndex((item) => item.id === message.id)
        if (index >= 0) this.options.messages[index] = message
        else this.options.messages.push(message)
    }

    private compactionId() {
        return `agent_${this.options.runId}_compaction_${this.compactionCount}`
    }

    private timestamp(id: string) {
        let value = this.createdAt.get(id)
        if (!value) {
            value = new Date().toISOString()
            this.createdAt.set(id, value)
        }
        return value
    }
}

function toTokenUsage(input: number, cacheRead: number, cacheWrite: number, output: number, reasoning: number): AgentTokenUsage {
    const inputTokens = input + cacheRead + cacheWrite
    return {
        inputTokens,
        cachedInputTokens: cacheRead,
        outputTokens: output,
        reasoningOutputTokens: reasoning,
        totalTokens: inputTokens + output,
    }
}

/** Tool title: name plus its key argument, e.g. `bash: ls -la`, `read: novel/terms/林月.md`. */
function toolTitle(toolName: string, args: unknown) {
    const record = args && typeof args === 'object' ? args as Record<string, unknown> : {}
    const names = Array.isArray(record.names) ? record.names.filter((name) => typeof name === 'string').join('、') : undefined
    const key = [...['command', 'path', 'pattern', 'query', 'url', 'name', 'focus'].map((field) => record[field]), names]
        .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    if (!key) return toolName
    const firstLine = key.trim().split('\n')[0] ?? ''
    const short = firstLine.length > TITLE_ARG_LIMIT ? `${firstLine.slice(0, TITLE_ARG_LIMIT)}…` : firstLine
    return `${toolName}: ${short}${firstLine !== key.trim() ? ' …' : ''}`
}

/**
 * Text of a Pi tool result (or partial result); images become a placeholder, edit diffs are appended.
 * A result whose details carry displayText (request_user_input, with secret answers hidden) shows that instead.
 */
function toolResultText(result: unknown) {
    if (!result || typeof result !== 'object') return typeof result === 'string' ? result : ''
    const record = result as { content?: unknown; details?: unknown }
    const displayText = record.details && typeof record.details === 'object' ? (record.details as { displayText?: unknown }).displayText : undefined
    if (typeof displayText === 'string') return displayText
    const parts: string[] = []
    if (Array.isArray(record.content)) {
        for (const block of record.content) {
            if (!block || typeof block !== 'object') continue
            const item = block as { type?: unknown; text?: unknown; mimeType?: unknown }
            if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text)
            else if (item.type === 'image') parts.push(`[image${typeof item.mimeType === 'string' ? ` ${item.mimeType}` : ''}]`)
        }
    }
    const details = record.details && typeof record.details === 'object' ? record.details as { diff?: unknown } : null
    if (typeof details?.diff === 'string' && details.diff.trim()) parts.push(details.diff)
    return parts.join('\n\n')
}
