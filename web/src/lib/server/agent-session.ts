import { isAgentArtifactFileName } from '@/lib/agent-artifacts'
import { projectAgentMessage } from '@/lib/server/agent-message-projection'
import { getAgentSessionPreviewTitle, getAgentSessionPreviewText } from '@/lib/agent-message-preview'
import { getLastTurnTimerStart } from '@/lib/agent-turn-timing'
import type { AgentWorkMetadata } from '@/lib/agent-work-events'
import type { Prisma } from '@/generated/prisma/client'
import { DEFAULT_AGENT_CHAT_MODEL, isAgentSessionCategory, isAgentThinkingLevel, type AgentSessionCategory, type AgentThinkingLevel } from '@/lib/agent-models'
import { normalizeAgentResponseAnnotations, type AgentResponseAnnotation } from '@/lib/agent-response-annotations'

export type { AgentSessionCategory }
export type AgentSessionStatus = 'idle' | 'running' | 'error'
export type AgentSessionMessageRole = 'user' | 'assistant' | 'event'
export type AgentReasoningEffort = AgentThinkingLevel
export const DEFAULT_AGENT_REASONING_EFFORT: AgentReasoningEffort = 'high'

export type AgentSessionMessage = AgentWorkMetadata & {
    id: string
    role: AgentSessionMessageRole
    content: string
    kind?: string | null
    contextWindow?: AgentContextWindow | null
    /** Managed `/uploads/...` image URLs attached to this message. */
    attachments?: string[]
    /** Document and JSON file names attached to this message's Agent turn. */
    jsonArtifacts?: string[]
    /** Text selected from earlier Agent replies and attached as turn context. */
    responseAnnotations?: AgentResponseAnnotation[]
    /**
     * On the last message of a failed turn (its error, or what a stopped retry left after it): when the
     * author retried the turn from there. The wait before is not work.
     */
    retriedAt?: string
    createdAt: string
}

export type AgentDraftArtifact = {
    fileName: string
    originalName: string
    size: number
}

export type AgentTokenUsage = {
    inputTokens: number
    cachedInputTokens: number
    outputTokens: number
    reasoningOutputTokens: number
    totalTokens: number
}

/**
 * What fills the context, part by part. The parts are estimates, fitted so that the first six
 * come to the window's `usedTokens`.
 */
export type AgentContextBreakdown = {
    messages: number
    /** Definitions of the tools declared to the model. */
    tools: number
    /** ONW's opening and the working directory. */
    systemPrompt: number
    /** The list of skills the model can read. */
    skills: number
    /** ONW's built-in rules. */
    rules: number
    /** The author's enabled Agent. */
    agent: number
    /** Tokens kept free at the end of the window: automatic compaction starts once the rest is used. */
    compactionReserve: number
    /** What the definitions of the tools not loaded yet would take. */
    deferredTools: number
    toolCount: number
    deferredToolCount: number
    skillCount: number
}

export type AgentContextWindow = {
    usedTokens: number
    totalTokens: number
    usagePercent: number
    remainingTokens: number
    lastTokenUsage: AgentTokenUsage | null
    totalTokenUsage: AgentTokenUsage | null
    /** Absent on a window recorded before the parts were kept. */
    breakdown?: AgentContextBreakdown
}

export type AgentSessionRecord = Prisma.AgentSessionGetPayload<object>

export function normalizeAgentSessionCategory(value: unknown): AgentSessionCategory | null {
    return isAgentSessionCategory(value) ? value : null
}

export function normalizeAgentSessionStatus(value: string): AgentSessionStatus {
    return value === 'running' || value === 'error' ? value : 'idle'
}

export function normalizeAgentReasoningEffort(value: unknown): AgentReasoningEffort | null {
    return isAgentThinkingLevel(value) ? value : null
}

export function normalizeAgentString(value: unknown) {
    return typeof value === 'string' ? value : ''
}

export function normalizeAgentStringId(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeAgentNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function normalizeAgentTokenUsage(value: unknown): AgentTokenUsage | null {
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    const inputTokens = normalizeAgentNumber(record.inputTokens)
    const cachedInputTokens = normalizeAgentNumber(record.cachedInputTokens)
    const outputTokens = normalizeAgentNumber(record.outputTokens)
    const reasoningOutputTokens = normalizeAgentNumber(record.reasoningOutputTokens)
    const totalTokens = normalizeAgentNumber(record.totalTokens)
    if (
        inputTokens === null ||
        cachedInputTokens === null ||
        outputTokens === null ||
        reasoningOutputTokens === null ||
        totalTokens === null
    ) {
        return null
    }
    return { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens, totalTokens }
}

const CONTEXT_BREAKDOWN_KEYS = [
    'messages', 'tools', 'systemPrompt', 'skills', 'rules', 'agent',
    'compactionReserve', 'deferredTools', 'toolCount', 'deferredToolCount', 'skillCount',
] as const satisfies ReadonlyArray<keyof AgentContextBreakdown>

function normalizeAgentContextBreakdown(value: unknown): AgentContextBreakdown | null {
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    const breakdown: Partial<AgentContextBreakdown> = {}
    for (const key of CONTEXT_BREAKDOWN_KEYS) {
        const number = normalizeAgentNumber(record[key])
        if (number === null) return null
        breakdown[key] = number
    }
    return breakdown as AgentContextBreakdown
}

function normalizeAgentContextWindow(value: unknown): AgentContextWindow | null {
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    const usedTokens = normalizeAgentNumber(record.usedTokens)
    const totalTokens = normalizeAgentNumber(record.totalTokens)
    const usagePercent = normalizeAgentNumber(record.usagePercent)
    const remainingTokens = normalizeAgentNumber(record.remainingTokens)
    if (usedTokens === null || totalTokens === null || usagePercent === null || remainingTokens === null) return null
    const breakdown = normalizeAgentContextBreakdown(record.breakdown)
    return {
        usedTokens,
        totalTokens,
        usagePercent,
        remainingTokens,
        lastTokenUsage: normalizeAgentTokenUsage(record.lastTokenUsage),
        totalTokenUsage: normalizeAgentTokenUsage(record.totalTokenUsage),
        ...(breakdown ? { breakdown } : {}),
    }
}

export function createAgentMessageId(prefix = 'agent_message') {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}_${crypto.randomUUID()}`
    }
    return `${prefix}_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`
}

export function parseAgentSessionMessages(value: string | null | undefined): AgentSessionMessage[] {
    if (!value) return []

    try {
        const parsed = JSON.parse(value) as unknown
        if (!Array.isArray(parsed)) return []

        return parsed
            .map((item): AgentSessionMessage | null => {
                if (!item || typeof item !== 'object') return null
                const record = item as Record<string, unknown>
                const role = record.role
                if (role !== 'user' && role !== 'assistant' && role !== 'event') return null
                const id = normalizeAgentStringId(record.id) ?? createAgentMessageId()
                const content = normalizeAgentString(record.content)
                const createdAt = normalizeAgentStringId(record.createdAt) ?? new Date().toISOString()
                const kind = typeof record.kind === 'string' && record.kind.trim() ? record.kind.trim() : null
                const contextWindow = normalizeAgentContextWindow(record.contextWindow)
                const attachments = Array.isArray(record.attachments)
                    ? record.attachments.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
                    : []
                const jsonArtifacts = Array.isArray(record.jsonArtifacts)
                    ? record.jsonArtifacts.filter(isAgentArtifactFileName)
                    : []
                const responseAnnotations = normalizeAgentResponseAnnotations(record.responseAnnotations)
                return {
                    id,
                    role,
                    content,
                    kind,
                    contextWindow,
                    ...(record.workStatus === 'running' || record.workStatus === 'completed' || record.workStatus === 'failed' ? { workStatus: record.workStatus } : {}),
                    ...(typeof record.toolInput === 'string' ? { toolInput: record.toolInput } : {}),
                    attachments,
                    jsonArtifacts,
                    ...(responseAnnotations.length ? { responseAnnotations } : {}),
                    ...(role === 'event' && typeof record.retriedAt === 'string' && Number.isFinite(Date.parse(record.retriedAt))
                        ? { retriedAt: record.retriedAt }
                        : {}),
                    createdAt,
                }
            })
            .filter((message): message is AgentSessionMessage => message !== null)
    } catch {
        return []
    }
}

export function parseAgentDraftAttachments(value: string | null | undefined): string[] {
    if (!value) return []
    try {
        const parsed = JSON.parse(value) as unknown
        return Array.isArray(parsed)
            ? parsed.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
            : []
    } catch {
        return []
    }
}

export function parseAgentDraftArtifacts(value: string | null | undefined): AgentDraftArtifact[] {
    if (!value) return []
    try {
        const parsed = JSON.parse(value) as unknown
        if (!Array.isArray(parsed)) return []
        return parsed
            .map((item): AgentDraftArtifact | null => {
                if (!item || typeof item !== 'object') return null
                const record = item as Record<string, unknown>
                if (
                    typeof record.fileName !== 'string' ||
                    !isAgentArtifactFileName(record.fileName) ||
                    typeof record.originalName !== 'string' ||
                    typeof record.size !== 'number' ||
                    !Number.isFinite(record.size) ||
                    record.size < 0
                ) {
                    return null
                }
                return {
                    fileName: record.fileName,
                    originalName: record.originalName,
                    size: record.size,
                }
            })
            .filter((artifact): artifact is AgentDraftArtifact => artifact !== null)
    } catch {
        return []
    }
}

export function serializeAgentSessionSummary(record: AgentSessionRecord, messages = parseAgentSessionMessages(record.messagesJson)) {
    const preview = { ...record, messages }
    const status = normalizeAgentSessionStatus(record.status)
    const turnStart = status === 'running' ? getLastTurnTimerStart(messages) : null

    return {
        id: record.id,
        continuationPanelId: record.continuationPanelId,
        category: normalizeAgentSessionCategory(record.category) ?? 'general',
        title: record.title,
        titleManuallyEdited: record.titleManuallyEdited,
        modelId: normalizeAgentStringId(record.modelId) ?? DEFAULT_AGENT_CHAT_MODEL.modelId,
        reasoningEffort: normalizeAgentReasoningEffort(record.reasoningEffort) ?? DEFAULT_AGENT_REASONING_EFFORT,
        connectionId: record.connectionId,
        draftContent: record.draftContent,
        draftAttachments: parseAgentDraftAttachments(record.draftAttachmentsJson),
        draftArtifacts: parseAgentDraftArtifacts(record.draftArtifactsJson),
        status,
        lastError: record.lastError,
        unreadCompletionAt: record.unreadCompletionAt?.toISOString() ?? null,
        novelId: record.novelId,
        ownerId: record.ownerId,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
        messageCount: messages.length,
        previewTitle: getAgentSessionPreviewTitle(preview, '').slice(0, 60),
        previewText: getAgentSessionPreviewText(preview, '').slice(0, 240),
        // The list carries no messages, and a running session's timer needs its turn's start.
        turnStartedAt: turnStart === null ? null : new Date(turnStart).toISOString(),
    }
}

export function serializeAgentSession(record: AgentSessionRecord, messages = parseAgentSessionMessages(record.messagesJson)) {
    return {
        ...serializeAgentSessionSummary(record, messages),
        historyLoaded: true,
        messages: messages.map(projectAgentMessage),
    }
}

export function createAgentSessionTitle(messages: AgentSessionMessage[]) {
    const firstUserMessage = messages.find((message) => message.role === 'user' && message.content.trim())
    if (!firstUserMessage) return null

    const normalized = firstUserMessage.content.trim().replace(/\s+/g, ' ')
    const firstLine = normalized.split(/\r?\n/u)[0] ?? normalized
    const sentenceMatch = firstLine.match(/^(.+?[。！？!?\.])(?:\s|$)/u)
    const baseTitle = (sentenceMatch?.[1] ?? firstLine).trim()
    if (!baseTitle) return null
    if (baseTitle.length <= 28) return baseTitle
    return `${baseTitle.slice(0, 28).trimEnd()}...`
}
