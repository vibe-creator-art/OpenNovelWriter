import { randomUUID } from 'node:crypto'
import { AGENT_USER_INPUT_TIMEOUT_MS, type AgentUserInputQuestion, type AgentUserInputRequest, type AgentUserInputResponse } from '@/lib/agent-user-input'

/**
 * Questions the agent is waiting on (request_user_input). The tool call waits until the author
 * answers or skips in the question panel (or replies in the message box), the novel turns
 * questions off, the run is stopped, or the wait times out.
 */
type PendingQuestion = {
    request: AgentUserInputRequest
    novelId: string
    resolve: (response: AgentUserInputResponse) => void
}

/** A run's SSE stream, told when a question appears or goes away. */
export type AgentUserInputListener = {
    onRequest: (request: AgentUserInputRequest) => void
    onResolved: (id: string) => void
}

type BridgeState = {
    pending: Map<string, PendingQuestion>
    listeners: Map<string, Set<AgentUserInputListener>>
}

const stateKey = Symbol.for('openNovelWriter.agentUserInput')
const globalState = globalThis as typeof globalThis & { [stateKey]?: BridgeState }
const state: BridgeState = (globalState[stateKey] ??= { pending: new Map(), listeners: new Map() })

export class AgentUserInputCancelledError extends Error {
    constructor() {
        super('The question was cancelled because the run stopped.')
    }
}

export function createAgentUserInputRequest(sessionId: string, questions: Array<Omit<AgentUserInputQuestion, 'id'>>): AgentUserInputRequest {
    return {
        id: randomUUID(),
        sessionId,
        questions: questions.map((question, index) => ({ ...question, id: `q${index + 1}` })),
    }
}

/**
 * Show the request in the session's question panel and wait for the answer. Rejects when `signal`
 * aborts. After `timeoutMs` without an answer it resolves as `{ answers: {}, timedOut: true }`, so
 * a question nobody sees cannot hold the run forever.
 */
export function waitForAgentUserInput(request: AgentUserInputRequest, novelId: string, signal?: AbortSignal, timeoutMs = AGENT_USER_INPUT_TIMEOUT_MS) {
    return new Promise<AgentUserInputResponse>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new AgentUserInputCancelledError())
            return
        }
        const onAbort = () => {
            if (!settle(request.id)) return
            clearTimeout(timer)
            reject(new AgentUserInputCancelledError())
        }
        const entry: PendingQuestion = {
            request,
            novelId,
            resolve: (response) => {
                signal?.removeEventListener('abort', onAbort)
                clearTimeout(timer)
                resolve(response)
            },
        }
        const timer = setTimeout(() => {
            if (settle(request.id)) entry.resolve({ answers: {}, timedOut: true })
        }, timeoutMs)
        timer.unref?.()
        state.pending.set(request.id, entry)
        signal?.addEventListener('abort', onAbort, { once: true })
        notify(request.sessionId, (listener) => listener.onRequest(request))
    })
}

/** Remove a pending question and tell listeners. False when it was no longer pending. */
function settle(id: string) {
    const entry = state.pending.get(id)
    if (!entry) return false
    state.pending.delete(id)
    notify(entry.request.sessionId, (listener) => listener.onResolved(id))
    return true
}

function notify(sessionId: string, call: (listener: AgentUserInputListener) => void) {
    for (const listener of state.listeners.get(sessionId) ?? []) {
        try {
            call(listener)
        } catch (error) {
            console.error('Question listener failed:', error)
        }
    }
}

export function subscribeAgentUserInput(sessionId: string, listener: AgentUserInputListener) {
    let listeners = state.listeners.get(sessionId)
    if (!listeners) {
        listeners = new Set()
        state.listeners.set(sessionId, listeners)
    }
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && state.listeners.get(sessionId) === listeners) state.listeners.delete(sessionId)
    }
}

export function listAgentUserInputRequests(sessionId: string) {
    return [...state.pending.values()].filter((item) => item.request.sessionId === sessionId).map((item) => item.request)
}

/**
 * Answer a pending question. `{ answers: {} }` skips it; `{ answers: {}, reply }` answers all of
 * its questions with what the author wrote in the message box.
 */
export function resolveAgentUserInput(sessionId: string, id: string, value: unknown) {
    const entry = state.pending.get(id)
    if (!entry || entry.request.sessionId !== sessionId) return { ok: false as const, status: 409, detail: 'Question is no longer pending.' }
    const answers = value && typeof value === 'object' ? (value as Record<string, unknown>).answers : null
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
        return { ok: false as const, status: 400, detail: 'Invalid question answers.' }
    }
    const reply = (value as Record<string, unknown>).reply
    if (reply !== undefined && (typeof reply !== 'string' || !reply.trim() || Object.keys(answers).length > 0)) {
        return { ok: false as const, status: 400, detail: 'Invalid question answers.' }
    }
    const ids = new Set(entry.request.questions.map((question) => question.id))
    const response: AgentUserInputResponse = typeof reply === 'string' ? { answers: {}, reply: reply.trim() } : { answers: {} }
    for (const [questionId, value] of Object.entries(answers)) {
        const strings = value && typeof value === 'object' ? (value as Record<string, unknown>).answers : null
        if (!ids.has(questionId) || !Array.isArray(strings) || strings.some((answer) => typeof answer !== 'string')) {
            return { ok: false as const, status: 400, detail: 'Invalid question answers.' }
        }
        Object.defineProperty(response.answers, questionId, { value: { answers: strings }, enumerable: true })
    }
    settle(id)
    entry.resolve(response)
    return { ok: true as const }
}

/** The novel turned questions off: skip every question its sessions are waiting on. */
export function skipAgentUserInputForNovel(novelId: string) {
    for (const [id, entry] of state.pending) {
        if (entry.novelId !== novelId) continue
        settle(id)
        entry.resolve({ answers: {} })
    }
}
