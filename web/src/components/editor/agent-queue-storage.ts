import {
    normalizeAgentResponseAnnotations,
    type AgentResponseAnnotation,
} from '@/lib/agent-response-annotations'

export type QueuedAgentMessage = {
    id: string
    content: string
    attachments: string[]
    artifactFiles: string[]
    responseAnnotations: AgentResponseAnnotation[]
    createdAt: string
}

/** The Agent store's queue maps, which outlive a reload. */
export type AgentQueueState = {
    queuedMessagesBySession: Record<string, QueuedAgentMessage[]>
    queueingEnabledBySession: Record<string, boolean>
    queuePausedBySession: Record<string, boolean>
    queuePauseReasonBySession: Record<string, string>
}

export type AgentQueueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type StoredAgentQueue = {
    version: 1
    sessions: Record<string, {
        messages: QueuedAgentMessage[]
        queueingEnabled?: false
        paused?: true
        pauseReason?: string
    }>
}

export const AGENT_QUEUE_STORAGE_KEY = 'onw-agent-queue'

export function emptyAgentQueue(): AgentQueueState {
    return {
        queuedMessagesBySession: {},
        queueingEnabledBySession: {},
        queuePausedBySession: {},
        queuePauseReasonBySession: {},
    }
}

function browserStorage(): AgentQueueStorage | null {
    if (typeof window === 'undefined') return null
    try {
        return window.localStorage ?? null
    } catch {
        // Storage can be blocked by the browser's privacy settings.
        return null
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function readMessage(value: unknown): QueuedAgentMessage | null {
    if (!isRecord(value)) return null
    const { id, content, attachments, artifactFiles, responseAnnotations, createdAt } = value
    if (typeof id !== 'string' || typeof content !== 'string' || typeof createdAt !== 'string') return null
    if (!isStringArray(attachments) || !isStringArray(artifactFiles) || !Array.isArray(responseAnnotations)) return null
    return {
        id,
        content,
        attachments,
        artifactFiles,
        responseAnnotations: normalizeAgentResponseAnnotations(responseAnnotations),
        createdAt,
    }
}

/** Reads the saved queues; anything missing or unreadable starts empty. */
export function readAgentQueue(storage: AgentQueueStorage | null = browserStorage()): AgentQueueState {
    const queue = emptyAgentQueue()
    if (!storage) return queue
    let stored: unknown
    try {
        const raw = storage.getItem(AGENT_QUEUE_STORAGE_KEY)
        if (!raw) return queue
        stored = JSON.parse(raw)
    } catch {
        return queue
    }
    if (!isRecord(stored) || stored.version !== 1 || !isRecord(stored.sessions)) return queue

    Object.entries(stored.sessions).forEach(([sessionId, entry]) => {
        if (!isRecord(entry)) return
        const messages = Array.isArray(entry.messages)
            ? entry.messages.map(readMessage).filter((message): message is QueuedAgentMessage => message !== null)
            : []
        if (messages.length > 0) queue.queuedMessagesBySession[sessionId] = messages
        if (entry.queueingEnabled === false) queue.queueingEnabledBySession[sessionId] = false
        if (entry.paused === true) {
            queue.queuePausedBySession[sessionId] = true
            if (typeof entry.pauseReason === 'string' && entry.pauseReason) {
                queue.queuePauseReasonBySession[sessionId] = entry.pauseReason
            }
        }
    })
    return queue
}

/** Saves the sessions whose queue holds something other than the defaults (empty, enabled, running). */
export function writeAgentQueue(state: AgentQueueState, storage: AgentQueueStorage | null = browserStorage()) {
    if (!storage) return
    const sessionIds = new Set([
        ...Object.keys(state.queuedMessagesBySession),
        ...Object.keys(state.queueingEnabledBySession),
        ...Object.keys(state.queuePausedBySession),
        ...Object.keys(state.queuePauseReasonBySession),
    ])
    const sessions: StoredAgentQueue['sessions'] = {}
    sessionIds.forEach((sessionId) => {
        const messages = state.queuedMessagesBySession[sessionId] ?? []
        const disabled = state.queueingEnabledBySession[sessionId] === false
        const paused = state.queuePausedBySession[sessionId] === true
        if (messages.length === 0 && !disabled && !paused) return
        const reason = paused ? state.queuePauseReasonBySession[sessionId] : undefined
        sessions[sessionId] = {
            messages,
            ...(disabled ? { queueingEnabled: false } : {}),
            ...(paused ? { paused: true } : {}),
            ...(reason ? { pauseReason: reason } : {}),
        }
    })
    try {
        if (Object.keys(sessions).length === 0) {
            storage.removeItem(AGENT_QUEUE_STORAGE_KEY)
        } else {
            const stored: StoredAgentQueue = { version: 1, sessions }
            storage.setItem(AGENT_QUEUE_STORAGE_KEY, JSON.stringify(stored))
        }
    } catch (error) {
        // A full or blocked storage keeps the queue for this page only.
        console.error('Failed to save the Agent queue:', error)
    }
}
