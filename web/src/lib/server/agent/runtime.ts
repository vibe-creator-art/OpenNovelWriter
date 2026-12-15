import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'

import type { ImageContent } from '@earendil-works/pi-ai'
import type { AgentSession } from '@earendil-works/pi-coding-agent'

import { isNothingToCompact } from '@/lib/server/agent/compaction'
import {
    getConnectionCompactionSettings,
    getProviderConnectionId,
    resolveAgentModel,
    settleAgentCredentialWrites,
    toPiThinkingLevel,
} from '@/lib/server/agent/connections'
import { AgentRunRecorder, type AgentSseSend } from '@/lib/server/agent/event-mapper'
import { AGENT_RETRY_MESSAGE_TYPE, AGENT_RETRY_NOTE, agentContextHasTurn } from '@/lib/server/agent/retry'
import {
    applyAgentCompactionSettings,
    closeOnwAgentSession,
    createOnwAgentSession,
    loadAgentSessionResources,
} from '@/lib/server/agent/session-factory'
import { applyUserInputSetting, isNovelUserInputEnabled } from '@/lib/server/agent/tools'
import { withWorkspaceIndex, workspaceIndexForRun } from '@/lib/server/agent/workspace-index-attachment'
import type { AgentRunEvent } from '@/lib/api'
import type { AgentSessionMessage } from '@/lib/server/agent-session'
import { getAgentSessionWorkspacePath, refreshAgentSessionNovelContext } from '@/lib/server/agent-session-workspace'
import { subscribeAgentUserInput } from '@/lib/server/agent-user-input-bridge'
import { managedUploadContentType, resolveManagedUploadPath } from '@/lib/server/storage'

/** A session kept in memory between runs is released after this long without use. */
const SESSION_IDLE_MS = 15 * 60 * 1000

type LiveSession = {
    sessionId: string
    ownerId: string
    session: AgentSession
    fingerprint: string
    idleTimer?: NodeJS.Timeout
}

/** A run in progress. Reserved before the stream starts, so a second send is rejected at once. */
export type AgentRun = {
    sessionId: string
    kind: 'prompt' | 'compact'
    stopped: boolean
    live: LiveSession | null
    recorder: AgentRunRecorder | null
    attached: Promise<void>
    resolveAttached: () => void
    /** Settles when the route has saved the run's result and released it. */
    finished: Promise<void>
    resolveFinished: () => void
}

type RegistryState = {
    sessions: Map<string, LiveSession>
    /** Session creation in progress, so two requests never build the same session twice. */
    pending: Map<string, Promise<LiveSession>>
    runs: Map<string, AgentRun>
    exitHooked: boolean
}

const stateKey = Symbol.for('openNovelWriter.agentRuntime')
const globalState = globalThis as typeof globalThis & { [stateKey]?: RegistryState }
const registry = globalState[stateKey] ??= {
    sessions: new Map(),
    pending: new Map(),
    runs: new Map(),
    exitHooked: false,
}

export class AgentRunStoppedError extends Error {
    constructor() {
        super('The run was stopped.')
    }
}

export function reserveAgentRun(sessionId: string, kind: AgentRun['kind']): AgentRun | null {
    if (registry.runs.has(sessionId)) return null
    let resolveAttached = () => {}
    const attached = new Promise<void>((resolve) => {
        resolveAttached = resolve
    })
    let resolveFinished = () => {}
    const finished = new Promise<void>((resolve) => {
        resolveFinished = resolve
    })
    const run: AgentRun = {
        sessionId, kind, stopped: false, live: null, recorder: null,
        attached, resolveAttached, finished, resolveFinished,
    }
    registry.runs.set(sessionId, run)
    return run
}

export function finishAgentRun(run: AgentRun) {
    if (registry.runs.get(run.sessionId) === run) registry.runs.delete(run.sessionId)
    run.resolveAttached()
    run.resolveFinished()
    if (run.live) scheduleRelease(run.live)
}

export function getActiveAgentRun(sessionId: string) {
    return registry.runs.get(sessionId) ?? null
}

function throwIfStopped(run: AgentRun) {
    if (run.stopped) throw new AgentRunStoppedError()
}

/**
 * Get the session's live Pi session, creating it from disk when needed, and point it at the
 * requested connection, model and thinking level. Switching connection or model mid-session
 * is a setModel() call; Pi converts the history for the new provider.
 */
async function acquireLiveSession(input: {
    ownerId: string
    novelId: string
    sessionId: string
    category: string
    connectionId: string | null
    modelId: string
    reasoningEffort: string
}): Promise<LiveSession> {
    const { runtime, connection, model } = await resolveAgentModel({
        ownerId: input.ownerId,
        connectionId: input.connectionId,
        modelId: input.modelId,
    })
    const thinkingLevel = toPiThinkingLevel(input.reasoningEffort)
    const resources = await loadAgentSessionResources(input.ownerId, input.category)

    let live = registry.sessions.get(input.sessionId)
    if (live && live.fingerprint !== resources.fingerprint) {
        await releaseLiveSession(live, 'reload')
        live = undefined
    }
    if (!live) {
        let pending = registry.pending.get(input.sessionId)
        if (!pending) {
            pending = createOnwAgentSession({
                ownerId: input.ownerId,
                novelId: input.novelId,
                sessionId: input.sessionId,
                runtime,
                model,
                thinkingLevel,
                resources,
            }).then((session) => {
                const created: LiveSession = {
                    sessionId: input.sessionId,
                    ownerId: input.ownerId,
                    session,
                    fingerprint: resources.fingerprint,
                }
                registry.sessions.set(input.sessionId, created)
                hookProcessExit()
                return created
            }).finally(() => registry.pending.delete(input.sessionId))
            registry.pending.set(input.sessionId, pending)
        }
        live = await pending
    }
    if (live.idleTimer) {
        clearTimeout(live.idleTimer)
        live.idleTimer = undefined
    }
    const current = live.session.model
    if (!current || current.provider !== model.provider || current.id !== model.id) {
        await live.session.setModel(model)
    }
    if (live.session.thinkingLevel !== thinkingLevel) live.session.setThinkingLevel(thinkingLevel)
    applyAgentCompactionSettings(live.session, model, getConnectionCompactionSettings(connection, model.id))
    return live
}

function scheduleRelease(live: LiveSession) {
    if (live.idleTimer) clearTimeout(live.idleTimer)
    live.idleTimer = setTimeout(() => {
        if (registry.runs.has(live.sessionId)) return
        void releaseLiveSession(live, 'quit')
    }, SESSION_IDLE_MS)
    live.idleTimer.unref?.()
}

async function releaseLiveSession(live: LiveSession, reason: 'quit' | 'reload') {
    if (live.idleTimer) clearTimeout(live.idleTimer)
    if (registry.sessions.get(live.sessionId) === live) registry.sessions.delete(live.sessionId)
    await closeOnwAgentSession(live.session, reason)
}

/** Close a session's Pi session, if live (session deleted, or its connection removed). */
export async function releaseAgentSession(sessionId: string) {
    const live = registry.sessions.get(sessionId)
    if (live) await releaseLiveSession(live, 'quit')
}

type RunSessionInput = {
    run: AgentRun
    ownerId: string
    novelId: string
    sessionId: string
    category: string
    connectionId: string | null
    modelId: string
    reasoningEffort: string
    messages: AgentSessionMessage[]
    send: AgentSseSend
    onCheckpoint?: () => void
}

export type AgentRunResult = {
    recorder: AgentRunRecorder
    /** The model and connection the run used. */
    connectionId: string
}

async function startRun(input: RunSessionInput) {
    const live = await acquireLiveSession(input)
    input.run.live = live
    const recorder = new AgentRunRecorder({
        runId: randomUUID().slice(0, 8),
        session: live.session,
        messages: input.messages,
        send: input.send,
        onCheckpoint: input.onCheckpoint,
    })
    input.run.recorder = recorder
    input.run.resolveAttached()
    throwIfStopped(input.run)
    const connectionId = getProviderConnectionId(live.session.model?.provider) ?? input.connectionId ?? ''
    return { live, recorder, connectionId }
}

/** Run one user message to completion: the reply, its tool calls, and any steering that arrives. */
export async function runAgentPrompt(input: RunSessionInput & {
    text: string
    imageUrls: string[]
}): Promise<AgentRunResult> {
    return runModelTurn(input, async (session, authorText) => {
        const images = await loadPromptImages(input.imageUrls)
        return () => session.prompt(authorText(input.text), { images, expandPromptTemplates: false })
    })
}

/**
 * Run the turn that failed again, to completion. When the agent already has the turn's message,
 * the run goes on from where it stopped: Pi leaves the failed reply out of the request, and a note
 * tells the model why it is asked again. A turn that failed before the agent took its message is
 * sent as it was.
 */
export async function runAgentRetry(input: RunSessionInput & {
    /** When the turn's author message was sent, in milliseconds. */
    turnStartedAt: number
    /** The turn's message, built again; called only when the agent never got it. */
    buildPrompt: () => Promise<{ text: string; imageUrls: string[] }>
}): Promise<AgentRunResult> {
    return runModelTurn(input, async (session, authorText) => {
        if (agentContextHasTurn(session.agent.state.messages, input.turnStartedAt)) {
            return () => session.sendCustomMessage(
                { customType: AGENT_RETRY_MESSAGE_TYPE, content: AGENT_RETRY_NOTE, display: false },
                { triggerTurn: true },
            )
        }
        const prompt = await input.buildPrompt()
        const images = await loadPromptImages(prompt.imageUrls)
        return () => session.prompt(authorText(prompt.text), { images, expandPromptTemplates: false })
    })
}

/**
 * A run that asks the model for a reply. `prepare` gets what the request needs and returns how to
 * send it; the run's events are recorded from the moment it is sent. `authorText` is what an
 * author message is sent as: with the workspace index at its head when the context lacks it. A run
 * that starts with the retry note sends no author message, so the next one carries the index.
 */
async function runModelTurn(
    input: RunSessionInput,
    prepare: (session: AgentSession, authorText: (text: string) => string) => Promise<() => Promise<void>>,
): Promise<AgentRunResult> {
    const { live, recorder, connectionId } = await startRun(input)
    // The author may have added or removed chapters, terms or snippets since the last turn.
    await refreshAgentSessionNovelContext(input)
    // The workspace index, read after the refresh wrote it again, goes at the head of the author's
    // message: a message of its own would come before Pi's system prompt on a session's first run,
    // and later would make two user messages in a row (workspace-index-attachment.ts).
    const index = await workspaceIndexForRun(live.session, getAgentSessionWorkspacePath(input.ownerId, input.sessionId))
    applyUserInputSetting(live.session, await isNovelUserInputEnabled(input.ownerId, input.novelId))
    const send = await prepare(live.session, (text) => withWorkspaceIndex(text, index))
    throwIfStopped(input.run)
    const unsubscribe = live.session.subscribe((event) => recorder.handle(event))
    // request_user_input waits in the question bridge; the panel learns about it through this stream.
    const unsubscribeQuestions = subscribeAgentUserInput(input.sessionId, {
        onRequest: (request) => input.send('user_input_request', { request }),
        onResolved: (id) => input.send('user_input_resolved', { id }),
    })
    try {
        await send()
    } catch (error) {
        if (input.run.stopped) throw new AgentRunStoppedError()
        throw error
    } finally {
        unsubscribe()
        unsubscribeQuestions()
    }
    if (input.run.stopped || recorder.aborted) throw new AgentRunStoppedError()
    if (recorder.lastError) throw new Error(recorder.lastError)
    return { recorder, connectionId }
}

/** Compact the session's context with the novel summary (manual /compact). */
export async function runAgentCompaction(input: RunSessionInput): Promise<AgentRunResult> {
    const { live, recorder, connectionId } = await startRun(input)
    const unsubscribe = live.session.subscribe((event) => recorder.handle(event))
    try {
        await live.session.compact()
    } catch (error) {
        if (input.run.stopped) throw new AgentRunStoppedError()
        if (!(error instanceof Error && isNothingToCompact(error.message))) throw error
    } finally {
        unsubscribe()
    }
    return { recorder, connectionId }
}

/**
 * Queue a message into the running turn. Pi delivers it after the current tool calls finish,
 * before the next model request.
 */
export async function steerAgentRun(input: {
    sessionId: string
    text: string
    imageUrls: string[]
    event: AgentRunEvent
}) {
    const run = registry.runs.get(input.sessionId)
    if (!run || run.kind !== 'prompt' || run.stopped) return false
    await run.attached
    if (!run.live || !run.recorder || run.stopped || registry.runs.get(input.sessionId) !== run) return false
    if (!run.live.session.isStreaming) return false
    const images = await loadPromptImages(input.imageUrls)
    await run.live.session.steer(input.text, images)
    run.recorder.addEvent(input.event)
    return true
}

/** Stop the session's run and wait until its result is saved. */
export async function stopAgentRun(sessionId: string) {
    const run = registry.runs.get(sessionId)
    if (!run) return false
    run.stopped = true
    const live = run.live
    if (live) {
        if (run.kind === 'compact') live.session.abortCompaction()
        await live.session.abort()
    }
    await run.finished
    return true
}

async function loadPromptImages(imageUrls: string[]): Promise<ImageContent[]> {
    return Promise.all(imageUrls.map(async (url) => {
        const filePath = resolveManagedUploadPath(url)
        if (!filePath) throw new Error(`Image is not a managed upload: ${url}`)
        const data = await fs.readFile(filePath)
        return { type: 'image' as const, data: data.toString('base64'), mimeType: managedUploadContentType(filePath) ?? 'image/png' }
    }))
}

/** On exit, close every live session in Pi's shutdown order so extensions can clean up. */
function hookProcessExit() {
    if (registry.exitHooked) return
    registry.exitHooked = true
    let closing = false
    const shutdown = async (signal: NodeJS.Signals) => {
        if (closing) return
        closing = true
        const sessions = [...registry.sessions.values()]
        await Promise.allSettled(sessions.map((live) => releaseLiveSession(live, 'quit')))
        await settleAgentCredentialWrites()
        process.kill(process.pid, signal)
    }
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.once(signal, () => void shutdown(signal))
    }
}
