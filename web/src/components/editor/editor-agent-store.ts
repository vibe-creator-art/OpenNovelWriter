'use client'

import { ONW_WRITE_TOOL_NAMES, agentToolNameFromTitle } from '@/lib/agent-tools'
import { flushContinuationPanel } from '@/lib/continuation-panel-sync'
import { requestManuscriptFlush } from '@/lib/manuscript-flush-events'

import { useAgentWorkDetailsStore } from '@/components/editor/agent-work-details-store'

import { create, type StoreApi } from 'zustand'
import type { AgentUserInputRequest, AgentUserInputResponse } from '@/lib/agent-user-input'
import {
    ApiError,
    agentConnectionApi,
    agentSessionApi,
    type AgentRunEvent,
    type AgentSessionStreamEvent,
    type AgentReasoningEffort,
    type AgentSession,
    type AgentSessionMessage,
    type AgentSessionSummary,
    type AgentSessionCategory,
    type AgentSessionCleanupResult,
    type AgentContextWindow,
    type AgentDraftArtifact,
    type AgentRateLimits,
    type ManuscriptEditChapterContent,
} from '@/lib/api'
import { getLatestContextWindowFromMessages } from '@/lib/agent-context-window'
import type { PendingImageAttachment } from '@/components/image/use-image-attachments'
import { dispatchNovelRefreshRequested } from '@/lib/novel-refresh-events'
import { dispatchPetsChanged } from '@/lib/pet-events'
import { emitManuscriptEditsChanged } from '@/components/editor/manuscript-edit-events'
import { mergeRefreshedSession, mergeServerSession, mergeSessionSummary } from '@/components/editor/agent-session-merge'
import {
    completionReadAtOnDraftChange,
    completionReadAtOnInteraction,
} from '@/components/editor/agent-completion-read'
import type { AgentResponseAnnotation } from '@/lib/agent-response-annotations'
import { readAgentQueue, writeAgentQueue, type QueuedAgentMessage } from '@/components/editor/agent-queue-storage'

export type { QueuedAgentMessage }

export const EDITOR_AGENT_FALLBACK_NOVEL_ID = '__default__'

type AgentNovelSessionState = {
    selectedSessionId: string | null
    sessions: AgentSession[]
    loaded: boolean
    loading: boolean
    error: string | null
}

/** A run waiting to try the provider again. `retryAt` is the epoch ms when the next attempt starts. */
export type AgentRetryNotice = { attempt: number; maxAttempts: number; retryAt: number; detail: string }

export class AgentSendError extends Error {
    constructor(error: unknown, readonly accepted: boolean) {
        super(error instanceof Error ? error.message : String(error), { cause: error })
        this.name = 'AgentSendError'
    }
}

type DraftSessionPatch = Partial<Pick<AgentSession, 'draftContent' | 'draftAttachments' | 'draftArtifacts'>>

type AgentStoreState = {
    sessionsByNovel: Record<string, AgentNovelSessionState>
    historyRequestsBySession: Record<string, { loading: boolean; error: string | null }>
    loadSession: (novelId: string | null | undefined, sessionId: string, options?: { force?: boolean }) => Promise<void>
    userInputRequestsBySession: Record<string, AgentUserInputRequest[]>
    refreshUserInputRequests: (sessionId: string) => Promise<void>
    answerUserInput: (sessionId: string, requestId: string, response: AgentUserInputResponse) => Promise<void>
    imageAttachmentsBySession: Record<string, PendingImageAttachment[]>
    artifactUploadingBySession: Record<string, boolean>
    queuedMessagesBySession: Record<string, QueuedAgentMessage[]>
    /** Absent means enabled. */
    queueingEnabledBySession: Record<string, boolean>
    queuePausedBySession: Record<string, boolean>
    /** The error that paused the queue; absent when it was paused by hand or is not paused. */
    queuePauseReasonBySession: Record<string, string>
    optimisticSteerMessagesBySession: Record<string, AgentSession['messages']>
    liveContextWindowBySession: Record<string, AgentContextWindow>
    retryBySession: Record<string, AgentRetryNotice>
    /** ChatGPT usage per connection, read when the panel opens and after each run. */
    usageByConnection: Record<string, AgentRateLimits>
    loadConnectionUsage: (connectionId: string, options?: { fresh?: boolean }) => Promise<void>
    loadSessions: (novelId?: string | null, options?: { force?: boolean }) => Promise<void>
    /**
     * `draft` reads what the message box holds while no session is selected. The session takes
     * that text over in the same update that selects it, so the box never shows an empty draft
     * in between.
     */
    createSession: (novelId?: string | null, options?: { draft?: () => string }) => Promise<string | null>
    createChapterOperationSkillSession: (
        novelId: string | null | undefined,
        input: { skillId: string; draftContent: string; title?: string | null }
    ) => Promise<string | null>
    createContinuationSession: (
        novelId: string | null | undefined,
        input: { panelId: string; title?: string | null }
    ) => Promise<string | null>
    selectSession: (novelId: string | null | undefined, sessionId: string) => void
    markSessionRead: (novelId: string | null | undefined, sessionId: string) => void
    updateDraft: (novelId: string | null | undefined, sessionId: string, draftContent: string) => void
    updateImageAttachments: (
        novelId: string | null | undefined,
        sessionId: string,
        items: PendingImageAttachment[]
    ) => void
    updateDraftArtifacts: (
        novelId: string | null | undefined,
        sessionId: string,
        artifacts: AgentDraftArtifact[]
    ) => void
    setArtifactUploading: (sessionId: string, uploading: boolean) => void
    setQueuedMessages: (
        sessionId: string,
        updater: (current: QueuedAgentMessage[]) => QueuedAgentMessage[]
    ) => void
    setQueueingEnabled: (sessionId: string, enabled: boolean) => void
    /** `reason` is kept only while paused. */
    setQueuePaused: (sessionId: string, paused: boolean, reason?: string) => void
    /**
     * Sends the head of the session's queue as a normal turn when nothing else is running for it.
     * A refused message goes back to the head; any failure pauses the queue with the error as its reason.
     */
    processQueue: (novelId: string | null | undefined, sessionId: string) => Promise<void>
    setOptimisticSteerMessages: (
        sessionId: string,
        updater: (current: AgentSession['messages']) => AgentSession['messages']
    ) => void
    updateModelSettings: (
        novelId: string | null | undefined,
        sessionId: string,
        settings: Partial<Pick<AgentSession, 'connectionId' | 'modelId' | 'reasoningEffort'>>
    ) => Promise<void>
    renameSession: (novelId: string | null | undefined, sessionId: string, title: string) => Promise<void>
    deleteSession: (novelId: string | null | undefined, sessionId: string) => Promise<void>
    /** Drop a session the server deleted with something else; `chapters` are the ones the undo of its pending changes rewrote. */
    removeDeletedSession: (novelId: string | null | undefined, sessionId: string, chapters?: ManuscriptEditChapterContent[]) => void
    stop: (novelId: string | null | undefined, sessionId: string) => Promise<void>
    sendMessage: (
        novelId: string | null | undefined,
        sessionId: string,
        content: string,
        options?: {
            preserveComposer?: boolean
            skillIds?: string[]
            attachments?: string[]
            artifactFiles?: string[]
            responseAnnotations?: AgentResponseAnnotation[]
        }
    ) => Promise<void>
    compact: (novelId: string | null | undefined, sessionId: string) => Promise<void>
    /** Run the turn the session ended on with a failure again, without sending its message twice. */
    retryTurn: (novelId: string | null | undefined, sessionId: string) => Promise<void>
}

const draftSaveTimers = new Map<string, ReturnType<typeof setTimeout>>()
const pendingDraftPatches = new Map<string, DraftSessionPatch>()
const sessionLoadPromises = new Map<string, Promise<void>>()
const historyLoadPromises = new Map<string, Promise<void>>()
const sessionCreatePromises = new Map<string, Promise<string | null>>()
// Per novel, while its session is being created: reads the text the new session takes over.
const sessionCreateDrafts = new Map<string, () => string>()
const deletedSessionIds = new Set<string>()
const deletingSessionIds = new Set<string>()
const activeRunControllers = new Map<string, AbortController>()
const userInputRevisions = new Map<string, number>()
/** Per session, the number of its latest model-settings request; an older request's answer is dropped. */
const modelSettingsRequests = new Map<string, number>()
/** Sessions whose `processQueue` is sending a queued message. */
const queueRuns = new Set<string>()
/**
 * The options object of each `sendMessage` call made by `processQueue`, so that call can tell
 * whether its run started (another run may have taken the session first).
 */
const queueSends = new WeakMap<object, { started: boolean }>()

type BufferedStreamText = { role: 'assistant' | 'reasoning'; text: string; createdAt: string }
type StreamTextDelta = Extract<AgentSessionStreamEvent, { type: 'assistant_delta' | 'reasoning_delta' }>

/**
 * Per session, text deltas not yet in the store, by message id in arrival order. They are applied in
 * one store update per frame instead of one per token.
 */
const streamTextBuffers = new Map<string, { novelKey: string; messages: Map<string, BufferedStreamText> }>()
let cancelScheduledStreamText: (() => void) | null = null

function bumpUserInputRevision(sessionId: string) {
    userInputRevisions.set(sessionId, (userInputRevisions.get(sessionId) ?? 0) + 1)
}

function withoutSession<T>(record: Record<string, T>, sessionId: string) {
    if (!Object.hasOwn(record, sessionId)) return record
    const next = { ...record }
    delete next[sessionId]
    return next
}

function findSessionNovelKey(state: AgentStoreState, sessionId: string) {
    for (const [novelKey, novel] of Object.entries(state.sessionsByNovel)) {
        if (novel.sessions.some((session) => session.id === sessionId)) return novelKey
    }
    return null
}

/** Sends the session's next queued message if it can go now. */
function continueQueue(sessionId: string) {
    const state = useEditorAgentStore.getState()
    const novelKey = findSessionNovelKey(state, sessionId)
    if (novelKey) void state.processQueue(novelKey, sessionId)
}

/**
 * A failed run stops the queue so later messages do not go out on top of the failure. A queue that
 * is already paused keeps the reason it has.
 */
function pauseQueueAfterFailure(sessionId: string, error: unknown) {
    const state = useEditorAgentStore.getState()
    if ((state.queuedMessagesBySession[sessionId]?.length ?? 0) === 0 || state.queuePausedBySession[sessionId]) return
    state.setQueuePaused(sessionId, true, error instanceof Error ? error.message : String(error))
}

/**
 * After the server's copy of a session arrives: a run that ended while nobody watched its stream
 * (another tab, or before a reload) lets its queue go on, unless it ended in a failure.
 */
function settleQueueAfterLoad(novelKey: string, session: AgentSession) {
    const state = useEditorAgentStore.getState()
    if (session.status === 'running' || (state.queuedMessagesBySession[session.id]?.length ?? 0) === 0) return
    // A queued message already on its way out loads the session itself; that is not an unseen run.
    if (state.queuePausedBySession[session.id] || queueRuns.has(session.id)) return
    if (session.status === 'error') {
        state.setQueuePaused(session.id, true, session.lastError ?? undefined)
        return
    }
    void state.processQueue(novelKey, session.id)
}

/** The failed turn's messages with the last marked as retried at `at`, as the server marks it when the retry starts. */
function markTurnRetried(messages: AgentSessionMessage[], at: string) {
    const last = messages.at(-1)
    return last ? [...messages.slice(0, -1), { ...last, retriedAt: at }] : messages
}

function clearRetryNotice(sessionId: string) {
    useEditorAgentStore.setState((state) => {
        const retryBySession = withoutSession(state.retryBySession, sessionId)
        return retryBySession === state.retryBySession ? state : { retryBySession }
    })
}

function applyStreamText(session: AgentSession, messages: Map<string, BufferedStreamText>) {
    let next = session
    messages.forEach((delta, id) => {
        const existing = next.messages.find((message) => message.id === id)
        const content = `${existing?.content ?? ''}${delta.text}`
        const createdAt = existing?.createdAt ?? delta.createdAt
        next = upsertMessage(next, delta.role === 'assistant'
            ? { id, role: 'assistant', content, createdAt }
            : { id, role: 'event', kind: 'reasoning', workStatus: 'running', content, createdAt })
    })
    return next
}

function cancelStreamTextFlush() {
    cancelScheduledStreamText?.()
    cancelScheduledStreamText = null
}

/** Applies the buffered text of these sessions in one store update. */
function flushStreamText(sessionIds: Iterable<string>) {
    const pending: { sessionId: string; novelKey: string; messages: Map<string, BufferedStreamText> }[] = []
    for (const sessionId of sessionIds) {
        const buffer = streamTextBuffers.get(sessionId)
        if (!buffer) continue
        streamTextBuffers.delete(sessionId)
        pending.push({ sessionId, ...buffer })
    }
    if (streamTextBuffers.size === 0) cancelStreamTextFlush()
    if (pending.length === 0) return
    useEditorAgentStore.setState((state) => {
        let sessionsByNovel = state.sessionsByNovel
        pending.forEach(({ sessionId, novelKey, messages }) => {
            const current = sessionsByNovel[novelKey]
            if (deletedSessionIds.has(sessionId) || !current?.sessions.some((session) => session.id === sessionId)) return
            sessionsByNovel = {
                ...sessionsByNovel,
                [novelKey]: {
                    ...current,
                    sessions: current.sessions.map((session) =>
                        session.id === sessionId ? applyStreamText(session, messages) : session
                    ),
                },
            }
        })
        return sessionsByNovel === state.sessionsByNovel ? state : { sessionsByNovel }
    })
}

function flushNovelStreamText(novelKey: string) {
    flushStreamText([...streamTextBuffers].flatMap(([sessionId, buffer]) => buffer.novelKey === novelKey ? [sessionId] : []))
}

function dropStreamText(sessionId: string) {
    streamTextBuffers.delete(sessionId)
    if (streamTextBuffers.size === 0) cancelStreamTextFlush()
}

/** Applies every buffered stream delta now, for callers that need the latest text at once. */
export function flushAgentStreamBuffers() {
    cancelStreamTextFlush()
    flushStreamText([...streamTextBuffers.keys()])
}

function scheduleStreamTextFlush() {
    if (cancelScheduledStreamText) return
    const run = () => {
        cancelScheduledStreamText = null
        flushAgentStreamBuffers()
    }
    // Animation frames do not fire in a hidden tab (and Node has none): a timer keeps the text moving there.
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && typeof requestAnimationFrame === 'function') {
        const frame = requestAnimationFrame(run)
        cancelScheduledStreamText = () => cancelAnimationFrame(frame)
        return
    }
    const timer = setTimeout(run, 100)
    cancelScheduledStreamText = () => clearTimeout(timer)
}

function bufferStreamText(novelKey: string, sessionId: string, event: StreamTextDelta) {
    let buffer = streamTextBuffers.get(sessionId)
    if (!buffer) {
        buffer = { novelKey, messages: new Map() }
        streamTextBuffers.set(sessionId, buffer)
    }
    const role = event.type === 'assistant_delta' ? 'assistant' : 'reasoning'
    const pending = buffer.messages.get(event.id)
    if (pending) {
        pending.role = role
        pending.text += event.delta
    } else {
        buffer.messages.set(event.id, { role, text: event.delta, createdAt: event.createdAt })
    }
    scheduleStreamTextFlush()
}

/** True while this tab holds the live stream for the session. */
export function isAgentRunStreaming(sessionId: string) {
    return activeRunControllers.has(sessionId)
}

function getNovelKey(novelId?: string | null) {
    const normalized = novelId?.trim()
    return normalized ? normalized : EDITOR_AGENT_FALLBACK_NOVEL_ID
}

function getEmptySession(): AgentNovelSessionState {
    return {
        selectedSessionId: null,
        sessions: [],
        loaded: false,
        loading: false,
        error: null,
    }
}

type SessionRunMaps = Pick<
    AgentStoreState,
    'queuedMessagesBySession' | 'queueingEnabledBySession' | 'queuePausedBySession' | 'queuePauseReasonBySession' | 'retryBySession'
>

/** The maps without the session's queue and retry entries (which also drops it from the saved queue). */
function withoutSessionRunState(maps: SessionRunMaps, sessionId: string): SessionRunMaps {
    return {
        queuedMessagesBySession: withoutSession(maps.queuedMessagesBySession, sessionId),
        queueingEnabledBySession: withoutSession(maps.queueingEnabledBySession, sessionId),
        queuePausedBySession: withoutSession(maps.queuePausedBySession, sessionId),
        queuePauseReasonBySession: withoutSession(maps.queuePauseReasonBySession, sessionId),
        retryBySession: withoutSession(maps.retryBySession, sessionId),
    }
}

function removeSessionFromState(state: AgentStoreState, novelKey: string, sessionId: string) {
    useAgentWorkDetailsStore.getState().clear(sessionId)
    dropStreamText(sessionId)
    const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
    const sessions = current.sessions.filter((session) => session.id !== sessionId)
    const historyRequestsBySession = { ...state.historyRequestsBySession }
    delete historyRequestsBySession[sessionId]
    const userInputRequestsBySession = { ...state.userInputRequestsBySession }
    const imageAttachmentsBySession = { ...state.imageAttachmentsBySession }
    const artifactUploadingBySession = { ...state.artifactUploadingBySession }
    const optimisticSteerMessagesBySession = { ...state.optimisticSteerMessagesBySession }
    const liveContextWindowBySession = { ...state.liveContextWindowBySession }
    delete userInputRequestsBySession[sessionId]
    bumpUserInputRevision(sessionId)
    delete imageAttachmentsBySession[sessionId]
    delete artifactUploadingBySession[sessionId]
    delete optimisticSteerMessagesBySession[sessionId]
    delete liveContextWindowBySession[sessionId]
    return {
        historyRequestsBySession,
        userInputRequestsBySession,
        imageAttachmentsBySession,
        artifactUploadingBySession,
        ...withoutSessionRunState(state, sessionId),
        optimisticSteerMessagesBySession,
        liveContextWindowBySession,
        sessionsByNovel: {
            ...state.sessionsByNovel,
            [novelKey]: {
                ...current,
                sessions,
                selectedSessionId:
                    current.selectedSessionId === sessionId ? sessions[0]?.id ?? null : current.selectedSessionId,
            },
        },
    }
}

function beginClientRun(sessionId: string) {
    if (deletingSessionIds.has(sessionId) || deletedSessionIds.has(sessionId)) {
        throw new Error('Agent session is being deleted.')
    }
    if (activeRunControllers.has(sessionId)) return null
    const controller = new AbortController()
    activeRunControllers.set(sessionId, controller)
    return controller
}

function finishClientRun(sessionId: string, controller: AbortController) {
    if (activeRunControllers.get(sessionId) === controller) {
        activeRunControllers.delete(sessionId)
    }
}

function createId(prefix: string) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}_${crypto.randomUUID()}`
    }
    return `${prefix}_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`
}

function applySession(
    state: AgentNovelSessionState,
    session: AgentSession,
    options?: { select?: boolean; front?: boolean }
) {
    if (deletedSessionIds.has(session.id)) return state
    const existing = state.sessions.filter((item) => item.id !== session.id)
    const sessions = options?.front === false
        ? state.sessions.map((item) => (item.id === session.id ? session : item))
        : [session, ...existing]
    return {
        ...state,
        selectedSessionId: options?.select ? session.id : state.selectedSessionId,
        sessions,
    }
}

function removePrunedSessions(state: AgentNovelSessionState, cleanup: AgentSessionCleanupResult) {
    if (cleanup.deletedSessionIds.length === 0) return state
    const deletedIds = new Set(cleanup.deletedSessionIds)
    const sessions = state.sessions.filter((session) => !deletedIds.has(session.id))
    return {
        ...state,
        sessions,
        selectedSessionId:
            state.selectedSessionId && deletedIds.has(state.selectedSessionId)
                ? sessions[0]?.id ?? null
                : state.selectedSessionId,
    }
}

function finishSessionCleanup(cleanup: AgentSessionCleanupResult) {
    cleanup.deletedSessionIds.forEach((id) => {
        clearDraftSave(id)
        useAgentWorkDetailsStore.getState().clear(id)
    })
}

function scheduleDraftSave(sessionId: string, patch: DraftSessionPatch) {
    const existing = draftSaveTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    pendingDraftPatches.set(sessionId, { ...pendingDraftPatches.get(sessionId), ...patch })

    const timer = setTimeout(() => {
        draftSaveTimers.delete(sessionId)
        const pendingPatch = pendingDraftPatches.get(sessionId)
        pendingDraftPatches.delete(sessionId)
        if (!pendingPatch) return
        void agentSessionApi.update(sessionId, pendingPatch).catch((error) => {
            console.error('Failed to save Agent draft:', error)
        })
    }, 500)
    draftSaveTimers.set(sessionId, timer)
}

function clearDraftSave(sessionId: string) {
    const pendingPatch = pendingDraftPatches.get(sessionId)
    const existing = draftSaveTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    draftSaveTimers.delete(sessionId)
    pendingDraftPatches.delete(sessionId)
    return pendingPatch
}

function restoreDraftImageAttachments(session: AgentSession): PendingImageAttachment[] {
    return session.draftAttachments.map((url, index) => ({
        id: `agent_draft_attachment_${session.id}_${index}`,
        status: 'ready',
        url,
        previewUrl: url,
    }))
}

function mergeSessionPreservingComposer(
    current: AgentNovelSessionState,
    session: AgentSession,
    options?: { preserveRunning?: boolean }
) {
    const local = current.sessions.find((item) => item.id === session.id)
    return mergeServerSession(local, session, options)
}

function categoryRank(category: AgentSessionCategory) {
    if (category === 'general') return 0
    if (category === 'chapter_operation') return 1
    return 2
}

function sortSessions(sessions: AgentSession[]) {
    return [...sessions].sort((left, right) => {
        const leftRank = categoryRank(left.category)
        const rightRank = categoryRank(right.category)
        if (leftRank !== rightRank) return leftRank - rightRank
        if (left.updatedAt === right.updatedAt) return 0
        return left.updatedAt < right.updatedAt ? 1 : -1
    })
}

function eventToMessage(event: AgentRunEvent): AgentSession['messages'][number] {
    return {
        id: event.id,
        role: 'event',
        kind: event.kind,
        workStatus: event.workStatus,
        toolInput: event.toolInput,
        detailVersion: event.detailVersion,
        manuscriptEdit: event.manuscriptEdit,
        content: [event.title, event.content].filter(Boolean).join('\n\n'),
        attachments: event.attachments,
        jsonArtifacts: event.jsonArtifacts,
        responseAnnotations: event.responseAnnotations,
        createdAt: event.createdAt,
    }
}

function upsertMessage(session: AgentSession, message: AgentSession['messages'][number]) {
    const exists = session.messages.some((item) => item.id === message.id)
    return {
        ...session,
        messageCount: exists ? session.messages.length : session.messages.length + 1,
        messages: exists
            ? session.messages.map((item) => (item.id === message.id ? message : item))
            : [...session.messages, message],
    }
}

/**
 * The window goes on the session's latest message, as the server stores it: the reply, a tool call
 * when the turn wrote no text, or the author's own message. Never on an earlier turn's reply.
 */
function attachContextWindow(session: AgentSession, event: { contextWindow: AgentSession['messages'][number]['contextWindow'] }) {
    const index = session.messages.length - 1
    if (index < 0) return session
    return {
        ...session,
        messages: session.messages.map((item, itemIndex) =>
            itemIndex === index ? { ...item, contextWindow: event.contextWindow } : item
        ),
    }
}

function completedToolName(event: AgentRunEvent) {
    return event.kind === 'tool' && event.workStatus === 'completed' ? agentToolNameFromTitle(event.title) : null
}

function persistCompletionRead(sessionId: string, completedAt: string) {
    void agentSessionApi.markCompletionRead(sessionId, completedAt).catch((error) => {
        console.error('Failed to mark Agent completion as read:', error)
    })
}

/**
 * Reduce a single Agent SSE event into store state. Shared by `sendMessage` and `compact` so both
 * streams handle done/error/deltas/events identically. Text deltas wait in a buffer for the next
 * frame; any other event applies them first, so the order of the stream is kept. Returns the error
 * detail when the event is an `error` (so the caller can rethrow once the stream ends), otherwise null.
 */
function applyAgentStreamEvent(
    set: StoreApi<AgentStoreState>['setState'],
    novelKey: string,
    sessionId: string,
    event: AgentSessionStreamEvent
): string | null {
    if (deletedSessionIds.has(sessionId)) {
        dropStreamText(sessionId)
        return null
    }

    if (event.type === 'assistant_delta' || event.type === 'reasoning_delta') {
        bufferStreamText(novelKey, sessionId, event)
        clearRetryNotice(sessionId)
        return null
    }

    flushStreamText([sessionId])

    if (event.type === 'retry') {
        set((state) => ({ retryBySession: { ...state.retryBySession, [sessionId]: {
            attempt: event.attempt,
            maxAttempts: event.maxAttempts,
            retryAt: Date.now() + event.delayMs,
            detail: event.detail,
        } } }))
        return null
    }

    if (event.type === 'done') {
        bumpUserInputRevision(sessionId)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            const session = mergeSessionPreservingComposer(current, event.session, { preserveRunning: false })
            const liveContextWindowBySession = { ...state.liveContextWindowBySession }
            if (getLatestContextWindowFromMessages(session.messages)) {
                delete liveContextWindowBySession[sessionId]
            }
            return {
                userInputRequestsBySession: { ...state.userInputRequestsBySession, [sessionId]: [] },
                liveContextWindowBySession,
                retryBySession: withoutSession(state.retryBySession, sessionId),
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(current, session),
                },
            }
        })
        return null
    }

    if (event.type === 'error') {
        bumpUserInputRevision(sessionId)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            const session = event.session
                ? mergeSessionPreservingComposer(current, event.session, { preserveRunning: false })
                : null
            return {
                userInputRequestsBySession: { ...state.userInputRequestsBySession, [sessionId]: [] },
                retryBySession: withoutSession(state.retryBySession, sessionId),
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: session
                        ? applySession(current, session)
                        : {
                            ...current,
                            sessions: current.sessions.map((item) =>
                                item.id === sessionId
                                    ? { ...item, status: 'error', lastError: event.detail }
                                    : item
                            ),
                        },
                },
            }
        })
        return event.detail
    }

    if (event.type === 'user_input_request' || event.type === 'user_input_resolved') {
        bumpUserInputRevision(sessionId)
        set((state) => {
            const requests = state.userInputRequestsBySession[sessionId] ?? []
            const id = event.type === 'user_input_request' ? event.request.id : event.id
            return { userInputRequestsBySession: {
                ...state.userInputRequestsBySession,
                [sessionId]: event.type === 'user_input_request'
                    ? [...requests.filter((request) => request.id !== id), event.request]
                    : requests.filter((request) => request.id !== id),
            } }
        })
        return null
    }

    if (event.type === 'event') {
        const tool = completedToolName(event.event)
        if (tool && ONW_WRITE_TOOL_NAMES.has(tool)) dispatchNovelRefreshRequested({ novelId: novelKey, source: 'agent' })
        if (tool === 'install_pet') dispatchPetsChanged()
    }

    set((state) => {
        const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
        return {
            sessionsByNovel: {
                ...state.sessionsByNovel,
                [novelKey]: {
                    ...current,
                    sessions: current.sessions.map((session) => {
                        if (session.id !== sessionId) return session
                        if (event.type === 'context_window') return attachContextWindow(session, event)
                        return upsertMessage(session, eventToMessage(event.event))
                    }),
                },
            },
            liveContextWindowBySession: event.type === 'context_window'
                ? { ...state.liveContextWindowBySession, [sessionId]: event.contextWindow }
                : state.liveContextWindowBySession,
            retryBySession: event.type === 'event'
                ? withoutSession(state.retryBySession, sessionId)
                : state.retryBySession,
        }
    })
    return null
}

// Queues outlive a reload: read once when the store is created in a page.
const restoredQueue = readAgentQueue()

export const useEditorAgentStore = create<AgentStoreState>()((set, get) => ({
    sessionsByNovel: {},
    historyRequestsBySession: {},
    userInputRequestsBySession: {},
    refreshUserInputRequests: async (sessionId) => {
        const revision = userInputRevisions.get(sessionId) ?? 0
        const { requests } = await agentSessionApi.listUserInputRequests(sessionId)
        if ((userInputRevisions.get(sessionId) ?? 0) !== revision || deletedSessionIds.has(sessionId)) return
        set((state) => ({ userInputRequestsBySession: { ...state.userInputRequestsBySession, [sessionId]: requests } }))
    },
    answerUserInput: async (sessionId, requestId, response) => {
        await agentSessionApi.answerUserInput(sessionId, requestId, response)
        bumpUserInputRevision(sessionId)
        set((state) => ({ userInputRequestsBySession: {
            ...state.userInputRequestsBySession,
            [sessionId]: (state.userInputRequestsBySession[sessionId] ?? []).filter((request) => request.id !== requestId),
        } }))
    },
    imageAttachmentsBySession: {},
    artifactUploadingBySession: {},
    ...restoredQueue,
    optimisticSteerMessagesBySession: {},
    liveContextWindowBySession: {},
    retryBySession: {},
    usageByConnection: {},
    loadConnectionUsage: async (connectionId, options) => {
        try {
            const { usage } = await agentConnectionApi.getUsage(connectionId, options)
            set((state) => ({ usageByConnection: { ...state.usageByConnection, [connectionId]: usage } }))
        } catch (error) {
            set((state) => {
                if (!(connectionId in state.usageByConnection)) return state
                const usageByConnection = { ...state.usageByConnection }
                delete usageByConnection[connectionId]
                return { usageByConnection }
            })
            throw error
        }
    },
    loadSessions: async (novelId, options) => {
        const novelKey = getNovelKey(novelId)
        if (novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID) return
        if (!options?.force && get().sessionsByNovel[novelKey]?.loaded) return
        const pendingLoad = sessionLoadPromises.get(novelKey)
        if (pendingLoad) return pendingLoad

        flushNovelStreamText(novelKey)
        const sessionsAtStart = new Map(
            (get().sessionsByNovel[novelKey]?.sessions ?? []).map((session) => [session.id, session])
        )
        const loadPromise = (async () => {
            set((state) => {
                const session = state.sessionsByNovel[novelKey] ?? getEmptySession()
                return {
                    sessionsByNovel: {
                        ...state.sessionsByNovel,
                        [novelKey]: { ...session, loading: true, error: null },
                    },
                }
            })

            try {
                const result = await agentSessionApi.list(novelKey)
                const recoveredRuns = new Map<string, AbortController>()
                flushNovelStreamText(novelKey)
                set((state) => {
                    const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                    const currentById = new Map(current.sessions.map((session) => [session.id, session]))
                    const serverSessions = result.sessions.filter((session) => !deletedSessionIds.has(session.id))
                    const serverIds = new Set(serverSessions.map((session) => session.id))
                    // Sessions deleted elsewhere leave the list here: their queues go with them.
                    const vanishedIds = [...sessionsAtStart.keys()].filter((sessionId) => !serverIds.has(sessionId))
                    vanishedIds.forEach(dropStreamText)
                    const runState = vanishedIds.reduce<SessionRunMaps | null>(
                        (maps, sessionId) => withoutSessionRunState(maps ?? state, sessionId),
                        null
                    )
                    const sessions = sortSessions([
                        ...serverSessions.map((session) => mergeSessionSummary(
                            currentById.get(session.id),
                            session,
                            sessionsAtStart.get(session.id),
                            activeRunControllers.has(session.id)
                        )),
                        ...current.sessions.filter(
                            (session) => !serverIds.has(session.id) && !sessionsAtStart.has(session.id)
                        ),
                    ])
                    const selectedSessionId =
                        current.selectedSessionId && sessions.some((session) => session.id === current.selectedSessionId)
                            ? current.selectedSessionId
                            : sessions[0]?.id ?? null
                    const userInputRequestsBySession = { ...state.userInputRequestsBySession }
                    sessions.forEach((session) => {
                        if (session.status === 'running') return
                        userInputRequestsBySession[session.id] = []
                        bumpUserInputRevision(session.id)
                        const controller = activeRunControllers.get(session.id)
                        if (controller) recoveredRuns.set(session.id, controller)
                    })
                    const imageAttachmentsBySession = { ...state.imageAttachmentsBySession }
                    sessions.forEach((session) => {
                        if (!Object.hasOwn(imageAttachmentsBySession, session.id)) {
                            imageAttachmentsBySession[session.id] = restoreDraftImageAttachments(session)
                        }
                    })
                    return {
                        ...runState,
                        userInputRequestsBySession,
                        imageAttachmentsBySession,
                        sessionsByNovel: {
                            ...state.sessionsByNovel,
                            [novelKey]: {
                                ...current,
                                selectedSessionId,
                                sessions,
                                loaded: true,
                                loading: false,
                                error: null,
                            },
                        },
                    }
                })
                recoveredRuns.forEach((controller, sessionId) => {
                    finishClientRun(sessionId, controller)
                    controller.abort()
                    dropStreamText(sessionId)
                })
                get().sessionsByNovel[novelKey]?.sessions.forEach((session) => settleQueueAfterLoad(novelKey, session))
            } catch (error) {
                console.error('Failed to load Agent sessions:', error)
                set((state) => {
                    const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                    return {
                        sessionsByNovel: {
                            ...state.sessionsByNovel,
                            [novelKey]: {
                                ...current,
                                loaded: true,
                                loading: false,
                                error: error instanceof Error ? error.message : String(error),
                            },
                        },
                    }
                })
            }
        })()
        sessionLoadPromises.set(novelKey, loadPromise)
        try {
            await loadPromise
        } finally {
            sessionLoadPromises.delete(novelKey)
        }
    },
    loadSession: async (novelId, sessionId, options) => {
        const novelKey = getNovelKey(novelId)
        flushStreamText([sessionId])
        const atStart = get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        if (!atStart || activeRunControllers.has(sessionId) || (!options?.force && atStart.historyLoaded)) return
        const pending = historyLoadPromises.get(sessionId)
        if (pending) return pending
        const request = (async () => {
            set((state) => ({ historyRequestsBySession: {
                ...state.historyRequestsBySession, [sessionId]: { loading: true, error: null },
            } }))
            try {
                const { session } = await agentSessionApi.get(sessionId)
                flushStreamText([sessionId])
                set((state) => {
                    const current = state.sessionsByNovel[novelKey]
                    const local = current?.sessions.find((item) => item.id === sessionId)
                    if (!current || !local || deletedSessionIds.has(sessionId)) return state
                    return {
                        sessionsByNovel: { ...state.sessionsByNovel, [novelKey]: applySession(
                            current,
                            mergeRefreshedSession(local, session, atStart, activeRunControllers.has(sessionId)),
                            { front: false }
                        ) },
                        historyRequestsBySession: { ...state.historyRequestsBySession, [sessionId]: { loading: false, error: null } },
                    }
                })
                const merged = get().sessionsByNovel[novelKey]?.sessions.find((item) => item.id === sessionId)
                if (merged) settleQueueAfterLoad(novelKey, merged)
            } catch (error) {
                if (deletedSessionIds.has(sessionId)) return
                set((state) => ({ historyRequestsBySession: {
                    ...state.historyRequestsBySession,
                    [sessionId]: { loading: false, error: error instanceof Error ? error.message : String(error) },
                } }))
            }
        })()
        historyLoadPromises.set(sessionId, request)
        try { await request } finally { historyLoadPromises.delete(sessionId) }
    },
    createSession: async (novelId, options) => {
        const novelKey = getNovelKey(novelId)
        if (novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID) return null
        // Kept even when a creation is already under way: that one reads it when it lands.
        if (options?.draft) sessionCreateDrafts.set(novelKey, options.draft)
        const pendingCreate = sessionCreatePromises.get(novelKey)
        if (pendingCreate) return pendingCreate

        // The author may have typed while the session was on its way: it starts with that text.
        const withTypedDraft = (session: AgentSession) => {
            const typed = sessionCreateDrafts.get(novelKey)?.() ?? ''
            return typed ? { ...session, draftContent: `${session.draftContent}${typed}` } : session
        }
        const createPromise = (async () => {
            await get().loadSessions(novelKey)
            const reusableDraft = get().sessionsByNovel[novelKey]?.sessions.find(
                (session) => session.category === 'general' && session.messageCount === 0
            )
            if (reusableDraft) {
                const adopted = withTypedDraft(reusableDraft)
                if (adopted !== reusableDraft) {
                    set((state) => ({
                        sessionsByNovel: {
                            ...state.sessionsByNovel,
                            [novelKey]: applySession(
                                state.sessionsByNovel[novelKey] ?? getEmptySession(),
                                adopted,
                                { select: true, front: false }
                            ),
                        },
                    }))
                    scheduleDraftSave(adopted.id, { draftContent: adopted.draftContent })
                }
                get().selectSession(novelKey, reusableDraft.id)
                return reusableDraft.id
            }

            const result = await agentSessionApi.create(novelKey, {
                category: 'general',
            })
            const created = withTypedDraft(result.session)
            set((state) => {
                const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                const cleaned = removePrunedSessions(current, result.agentSessionCleanup)
                return {
                    imageAttachmentsBySession: {
                        ...state.imageAttachmentsBySession,
                        [created.id]: restoreDraftImageAttachments(created),
                    },
                    sessionsByNovel: {
                        ...state.sessionsByNovel,
                        [novelKey]: applySession(cleaned, created, { select: true, front: true }),
                    },
                }
            })
            if (created !== result.session) scheduleDraftSave(created.id, { draftContent: created.draftContent })
            finishSessionCleanup(result.agentSessionCleanup)
            return created.id
        })()
        sessionCreatePromises.set(novelKey, createPromise)
        try {
            return await createPromise
        } finally {
            sessionCreatePromises.delete(novelKey)
            sessionCreateDrafts.delete(novelKey)
        }
    },
    createChapterOperationSkillSession: async (novelId, input) => {
        const novelKey = getNovelKey(novelId)
        if (novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID) return null
        const result = await agentSessionApi.create(novelKey, {
            category: 'chapter_operation',
            skillId: input.skillId,
            title: input.title ?? null,
            titleManuallyEdited: Boolean(input.title),
        })
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            const cleaned = removePrunedSessions(current, result.agentSessionCleanup)
            return {
                imageAttachmentsBySession: {
                    ...state.imageAttachmentsBySession,
                    [result.session.id]: restoreDraftImageAttachments(result.session),
                },
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(cleaned, result.session, { select: true, front: true }),
                },
            }
        })
        finishSessionCleanup(result.agentSessionCleanup)

        void get()
            .sendMessage(novelKey, result.session.id, input.draftContent, { skillIds: [input.skillId] })
            .catch((error) => console.error('Failed to send chapter operation message:', error))
        return result.session.id
    },
    createContinuationSession: async (novelId, input) => {
        const novelKey = getNovelKey(novelId)
        if (novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID) return null
        const result = await agentSessionApi.create(novelKey, {
            category: 'chapter_continuation',
            panelId: input.panelId,
            title: input.title ?? null,
            titleManuallyEdited: Boolean(input.title),
        })
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            const cleaned = removePrunedSessions(current, result.agentSessionCleanup)
            return {
                imageAttachmentsBySession: {
                    ...state.imageAttachmentsBySession,
                    [result.session.id]: restoreDraftImageAttachments(result.session),
                },
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(cleaned, result.session, { select: true, front: true }),
                },
            }
        })
        finishSessionCleanup(result.agentSessionCleanup)

        return result.session.id
    },
    selectSession: (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        selectedSessionId: sessionId,
                    },
                },
            }
        })
        get().markSessionRead(novelId, sessionId)
    },
    markSessionRead: (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        const completedAt = completionReadAtOnInteraction(
            get().sessionsByNovel[novelKey] ?? getEmptySession(),
            sessionId
        )
        if (!completedAt) return
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        sessions: current.sessions.map((session) =>
                            session.id === sessionId ? { ...session, unreadCompletionAt: null } : session
                        ),
                    },
                },
            }
        })
        persistCompletionRead(sessionId, completedAt)
    },
    updateDraft: (novelId, sessionId, draftContent) => {
        const novelKey = getNovelKey(novelId)
        const completedAt = completionReadAtOnDraftChange(
            get().sessionsByNovel[novelKey] ?? getEmptySession(),
            sessionId,
            draftContent
        )
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        sessions: current.sessions.map((session) =>
                            session.id === sessionId
                                ? {
                                    ...session,
                                    draftContent,
                                }
                                : session
                        ),
                    },
                },
            }
        })
        if (completedAt) get().markSessionRead(novelId, sessionId)
        if (novelKey !== EDITOR_AGENT_FALLBACK_NOVEL_ID) {
            scheduleDraftSave(sessionId, { draftContent })
        }
    },
    updateImageAttachments: (novelId, sessionId, items) => {
        const novelKey = getNovelKey(novelId)
        const draftAttachments = items
            .filter((item): item is PendingImageAttachment & { url: string } =>
                item.status === 'ready' && item.url !== null
            )
            .map((item) => item.url)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                imageAttachmentsBySession: {
                    ...state.imageAttachmentsBySession,
                    [sessionId]: items,
                },
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        sessions: current.sessions.map((session) =>
                            session.id === sessionId ? { ...session, draftAttachments } : session
                        ),
                    },
                },
            }
        })
        if (novelKey !== EDITOR_AGENT_FALLBACK_NOVEL_ID) {
            scheduleDraftSave(sessionId, { draftAttachments })
        }
    },
    updateDraftArtifacts: (novelId, sessionId, draftArtifacts) => {
        const novelKey = getNovelKey(novelId)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        sessions: current.sessions.map((session) =>
                            session.id === sessionId ? { ...session, draftArtifacts } : session
                        ),
                    },
                },
            }
        })
        if (novelKey !== EDITOR_AGENT_FALLBACK_NOVEL_ID) {
            scheduleDraftSave(sessionId, { draftArtifacts })
        }
    },
    setArtifactUploading: (sessionId, uploading) => {
        set((state) => ({
            artifactUploadingBySession: {
                ...state.artifactUploadingBySession,
                [sessionId]: uploading,
            },
        }))
    },
    setQueuedMessages: (sessionId, updater) => {
        set((state) => ({
            queuedMessagesBySession: {
                ...state.queuedMessagesBySession,
                [sessionId]: updater(state.queuedMessagesBySession[sessionId] ?? []),
            },
        }))
        if ((get().queuedMessagesBySession[sessionId]?.length ?? 0) > 0) continueQueue(sessionId)
    },
    setQueueingEnabled: (sessionId, enabled) => {
        set((state) => ({
            queueingEnabledBySession: {
                ...state.queueingEnabledBySession,
                [sessionId]: enabled,
            },
        }))
    },
    setQueuePaused: (sessionId, paused, reason) => {
        set((state) => ({
            queuePausedBySession: { ...state.queuePausedBySession, [sessionId]: paused },
            queuePauseReasonBySession: paused && reason
                ? { ...state.queuePauseReasonBySession, [sessionId]: reason }
                : withoutSession(state.queuePauseReasonBySession, sessionId),
        }))
        if (!paused) continueQueue(sessionId)
    },
    processQueue: async (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        const state = get()
        const message = state.queuedMessagesBySession[sessionId]?.[0]
        const session = state.sessionsByNovel[novelKey]?.sessions.find((item) => item.id === sessionId)
        if (!message || !session || session.status === 'running' || state.queuePausedBySession[sessionId]
            || activeRunControllers.has(sessionId) || queueRuns.has(sessionId)
            || deletingSessionIds.has(sessionId) || deletedSessionIds.has(sessionId)) return

        queueRuns.add(sessionId)
        set((current) => ({ queuedMessagesBySession: {
            ...current.queuedMessagesBySession,
            [sessionId]: (current.queuedMessagesBySession[sessionId] ?? []).filter((item) => item.id !== message.id),
        } }))
        // The composer holds something else (perhaps the next message being typed): it is left alone.
        const options = {
            preserveComposer: true,
            attachments: message.attachments,
            artifactFiles: message.artifactFiles,
            responseAnnotations: message.responseAnnotations,
        }
        const send = { started: false }
        queueSends.set(options, send)
        // Back at the head of the queue, unless the session went away meanwhile.
        const requeue = (current: AgentStoreState) => ({ queuedMessagesBySession: {
            ...current.queuedMessagesBySession,
            [sessionId]: [message, ...(current.queuedMessagesBySession[sessionId] ?? [])],
        } })
        const sessionGone = (current: AgentStoreState) =>
            deletedSessionIds.has(sessionId) || !findSessionNovelKey(current, sessionId)
        let sent = false
        try {
            await get().sendMessage(novelKey, sessionId, message.content.trim(), options)
            sent = send.started
            // Another run took the session first: this message waits for that one to end.
            if (!sent) set((current) => sessionGone(current) ? current : requeue(current))
        } catch (error) {
            // A message the server took is not sent twice; one it refused waits at the head.
            const accepted = error instanceof AgentSendError && error.accepted
            set((current) => sessionGone(current) ? current : {
                ...(accepted ? {} : requeue(current)),
                queuePausedBySession: { ...current.queuePausedBySession, [sessionId]: true },
                queuePauseReasonBySession: {
                    ...current.queuePauseReasonBySession,
                    [sessionId]: error instanceof Error ? error.message : String(error),
                },
            })
        } finally {
            queueRuns.delete(sessionId)
        }
        // The run has ended: the next message can go.
        if (sent) void get().processQueue(novelKey, sessionId)
    },
    setOptimisticSteerMessages: (sessionId, updater) => {
        set((state) => ({
            optimisticSteerMessagesBySession: {
                ...state.optimisticSteerMessagesBySession,
                [sessionId]: updater(state.optimisticSteerMessagesBySession[sessionId] ?? []),
            },
        }))
    },
    updateModelSettings: async (novelId, sessionId, settings) => {
        const novelKey = getNovelKey(novelId)
        const patch: Partial<{
            connectionId: string
            modelId: string
            reasoningEffort: AgentReasoningEffort
        }> = {}
        if (settings.connectionId) patch.connectionId = settings.connectionId
        if (settings.modelId) patch.modelId = settings.modelId
        if (settings.reasoningEffort) patch.reasoningEffort = settings.reasoningEffort

        const previous = get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        const patchSession = (values: Partial<Pick<AgentSession, 'connectionId' | 'modelId' | 'reasoningEffort'>>) => set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: {
                        ...current,
                        sessions: current.sessions.map((session) =>
                            session.id === sessionId ? { ...session, ...values } : session
                        ),
                    },
                },
            }
        })
        patchSession(patch)
        // Settings changed again while this request was out (stepping through thinking levels): the newer request decides.
        const request = (modelSettingsRequests.get(sessionId) ?? 0) + 1
        modelSettingsRequests.set(sessionId, request)
        const isLatest = () => modelSettingsRequests.get(sessionId) === request

        let result: Awaited<ReturnType<typeof agentSessionApi.update>>
        try {
            result = await agentSessionApi.update(sessionId, patch)
        } catch (error) {
            // The server refused the model (running, or no longer available): show the session's real model again.
            if (previous && isLatest()) {
                patchSession({
                    connectionId: previous.connectionId,
                    modelId: previous.modelId,
                    reasoningEffort: previous.reasoningEffort,
                })
            }
            throw error
        }
        if (!isLatest()) return
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(
                        current,
                        mergeSessionPreservingComposer(current, result.session),
                        { front: false }
                    ),
                },
            }
        })
    },
    renameSession: async (novelId, sessionId, title) => {
        const novelKey = getNovelKey(novelId)
        const normalizedTitle = title.trim()
        if (!normalizedTitle) return
        const result = await agentSessionApi.update(sessionId, {
            title: normalizedTitle,
            titleManuallyEdited: true,
        })
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(current, mergeSessionPreservingComposer(current, result.session)),
                },
            }
        })
    },
    deleteSession: async (novelId, sessionId) => {
        if (deletingSessionIds.has(sessionId) || deletedSessionIds.has(sessionId)) return
        const novelKey = getNovelKey(novelId)
        deletingSessionIds.add(sessionId)
        const pendingDraftPatch = clearDraftSave(sessionId)
        let rewrittenChapters: ManuscriptEditChapterContent[] = []

        try {
            if (novelKey !== EDITOR_AGENT_FALLBACK_NOVEL_ID) {
                rewrittenChapters = (await agentSessionApi.delete(sessionId)).chapters
            }
            deletedSessionIds.add(sessionId)
            set((state) => removeSessionFromState(state, novelKey, sessionId))
        } catch (error) {
            let serverSession: AgentSessionSummary | null = null
            let sessionListLoaded = false
            if (novelKey !== EDITOR_AGENT_FALLBACK_NOVEL_ID) {
                try {
                    const result = await agentSessionApi.list(novelKey)
                    sessionListLoaded = true
                    serverSession = result.sessions.find((session) => session.id === sessionId) ?? null
                } catch {
                    sessionListLoaded = false
                }
            }

            if (sessionListLoaded && !serverSession) {
                deletedSessionIds.add(sessionId)
                set((state) => removeSessionFromState(state, novelKey, sessionId))
                // Its pending changes were undone, in chapters the lost answer would have named.
                emitManuscriptEditsChanged(novelKey, { reload: true })
                return
            }

            if (pendingDraftPatch) scheduleDraftSave(sessionId, pendingDraftPatch)
            if (serverSession) {
                set((state) => {
                    const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                    return {
                        sessionsByNovel: {
                            ...state.sessionsByNovel,
                            [novelKey]: applySession(
                                current,
                                mergeSessionSummary(current.sessions.find((item) => item.id === sessionId), serverSession, current.sessions.find((item) => item.id === sessionId), activeRunControllers.has(sessionId)),
                                { front: false }
                            ),
                        },
                    }
                })
            }
            throw error
        } finally {
            deletingSessionIds.delete(sessionId)
        }

        // The server undid this session's pending manuscript edits: the chapters they were in come
        // back as stored now, and the edits it could not undo stay in the review list.
        emitManuscriptEditsChanged(novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID ? undefined : novelKey, { chapters: rewrittenChapters })
    },
    removeDeletedSession: (novelId, sessionId, chapters = []) => {
        const novelKey = getNovelKey(novelId)
        deletingSessionIds.delete(sessionId)
        deletedSessionIds.add(sessionId)
        clearDraftSave(sessionId)
        set((state) => removeSessionFromState(state, novelKey, sessionId))
        emitManuscriptEditsChanged(novelKey === EDITOR_AGENT_FALLBACK_NOVEL_ID ? undefined : novelKey, { chapters })
    },
    stop: async (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        activeRunControllers.get(sessionId)?.abort()
        // The text streamed so far stays in view while the server settles the run.
        flushStreamText([sessionId])
        const result = await agentSessionApi.stop(sessionId)
        // The stream was aborted above, so its done event never arrives; stopping cancels the questions.
        bumpUserInputRevision(sessionId)
        dropStreamText(sessionId)
        set((state) => {
            const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
            return {
                userInputRequestsBySession: { ...state.userInputRequestsBySession, [sessionId]: [] },
                retryBySession: withoutSession(state.retryBySession, sessionId),
                sessionsByNovel: {
                    ...state.sessionsByNovel,
                    [novelKey]: applySession(
                        current,
                        mergeSessionPreservingComposer(current, result.session, { preserveRunning: false }),
                        { front: false }
                    ),
                },
            }
        })
        void get().processQueue(novelKey, sessionId)
    },
    sendMessage: async (novelId, sessionId, content, options) => {
        const novelKey = getNovelKey(novelId)
        if (!get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)?.historyLoaded) {
            await get().loadSession(novelKey, sessionId)
            if (!get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)?.historyLoaded) {
                throw new Error(get().historyRequestsBySession[sessionId]?.error || 'Could not load Agent session.')
            }
        }
        const originalSession = get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        if (!originalSession) return
        // Agent reads the stored manuscript: save what the author has typed before it starts. A
        // failed save throws here, before anything is sent or cleared: the message box keeps the
        // message, and `processQueue` puts a queued one back at the head.
        const saving = requestManuscriptFlush()
        if (saving) await saving
        if (originalSession.continuationPanelId) await flushContinuationPanel(originalSession.continuationPanelId)
        const originalImages = get().imageAttachmentsBySession[sessionId] ?? []
        const controller = beginClientRun(sessionId)
        if (!controller) return
        const queueSend = options ? queueSends.get(options) : undefined
        if (queueSend) queueSend.started = true
        const messageId = createId('agent_user')
        let receivedEvent = false
        let composerChanged = false
        let finished = false
        let unsubscribeComposer: (() => void) | undefined
        try {
            clearDraftSave(sessionId)
            // Text still buffered from the previous run lands before the new message.
            flushStreamText([sessionId])
            set((state) => {
                const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                const now = new Date().toISOString()
                return {
                    imageAttachmentsBySession: {
                        ...state.imageAttachmentsBySession,
                        [sessionId]: options?.preserveComposer ? originalImages : [],
                    },
                    sessionsByNovel: {
                        ...state.sessionsByNovel,
                        [novelKey]: {
                            ...current,
                            sessions: current.sessions.map((session) =>
                                session.id === sessionId
                                    ? {
                                        ...session,
                                        status: 'running',
                                        unreadCompletionAt: null,
                                        draftContent: options?.preserveComposer ? session.draftContent : '',
                                        draftAttachments: options?.preserveComposer ? session.draftAttachments : [],
                                        draftArtifacts: options?.preserveComposer ? session.draftArtifacts : [],
                                        messageCount: session.messages.length + 1,
                                        messages: [
                                            ...session.messages,
                                            {
                                                id: messageId,
                                                role: 'user',
                                                content,
                                                attachments: options?.attachments,
                                                jsonArtifacts: options?.artifactFiles,
                                                responseAnnotations: options?.responseAnnotations,
                                                createdAt: now,
                                            },
                                        ],
                                    }
                                    : session
                            ),
                        },
                    },
                }
            })

            unsubscribeComposer = useEditorAgentStore.subscribe((state, previous) => {
                const before = previous.sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
                const after = state.sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
                if (before?.draftContent !== after?.draftContent
                    || before?.draftAttachments !== after?.draftAttachments
                    || before?.draftArtifacts !== after?.draftArtifacts
                    || previous.imageAttachmentsBySession[sessionId] !== state.imageAttachmentsBySession[sessionId]) {
                    composerChanged = true
                }
            })

            let streamError: string | null = null
            await agentSessionApi.streamMessage(sessionId, content, {
                messageId,
                signal: controller.signal,
                skillIds: options?.skillIds,
                attachments: options?.attachments,
                artifactFiles: options?.artifactFiles,
                responseAnnotations: options?.responseAnnotations,
                onEvent: (event) => {
                    if (activeRunControllers.get(sessionId) !== controller || controller.signal.aborted) return
                    receivedEvent = true
                    if (event.type === 'done' || event.type === 'error') {
                        finishClientRun(sessionId, controller)
                    }
                    const detail = applyAgentStreamEvent(set, novelKey, sessionId, event)
                    if (detail) streamError = detail
                },
            })
            if (streamError) throw new Error(streamError)
            finished = !controller.signal.aborted
        } catch (error) {
            if (controller.signal.aborted) return
            let accepted = receivedEvent
            if (!receivedEvent && !deletedSessionIds.has(sessionId)) {
                const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500
                let serverSession: AgentSession | undefined
                let fetchedSessions = false
                try {
                    const result = await agentSessionApi.get(sessionId)
                    serverSession = result.session
                    fetchedSessions = true
                } catch (recoveryError) {
                    if (recoveryError instanceof ApiError && recoveryError.status === 404) fetchedSessions = true
                    // Keep the submitted inputs available when the server cannot be reached.
                }
                if (controller.signal.aborted || deletedSessionIds.has(sessionId)) return
                accepted = !rejected && (serverSession?.messages.some((message) => message.id === messageId) ?? false)
                unsubscribeComposer?.()
                if (fetchedSessions && !serverSession) {
                    set((state) => removeSessionFromState(state, novelKey, sessionId))
                } else {
                    // A composer that was kept as it was has nothing to get back.
                    const restoreComposer = !accepted && !composerChanged && !options?.preserveComposer
                    set((state) => {
                        const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                        return {
                            ...(restoreComposer ? {
                                imageAttachmentsBySession: { ...state.imageAttachmentsBySession, [sessionId]: originalImages },
                            } : {}),
                            sessionsByNovel: {
                                ...state.sessionsByNovel,
                                [novelKey]: {
                                    ...current,
                                    sessions: current.sessions.map((session) => session.id !== sessionId ? session : {
                                        ...session,
                                        ...(serverSession ?? {
                                            status: rejected ? originalSession.status : 'error' as const,
                                            messages: session.messages.filter((message) => message.id !== messageId),
                                            lastError: error instanceof Error ? error.message : String(error),
                                        }),
                                        draftContent: restoreComposer ? originalSession.draftContent : session.draftContent,
                                        draftAttachments: restoreComposer ? originalSession.draftAttachments : session.draftAttachments,
                                        draftArtifacts: restoreComposer ? originalSession.draftArtifacts : session.draftArtifacts,
                                    }),
                                },
                            },
                        }
                    })
                    if (restoreComposer) scheduleDraftSave(sessionId, {
                        draftContent: originalSession.draftContent,
                        draftAttachments: originalSession.draftAttachments,
                        draftArtifacts: originalSession.draftArtifacts,
                    })
                }
            }
            // `processQueue` settles its own message; any other failed run stops the queue.
            if (!queueSend) pauseQueueAfterFailure(sessionId, error)
            throw new AgentSendError(error, accepted)
        } finally {
            unsubscribeComposer?.()
            if (options?.preserveComposer && !deletedSessionIds.has(sessionId)) {
                const session = get().sessionsByNovel[novelKey]?.sessions.find((item) => item.id === sessionId)
                if (session) scheduleDraftSave(sessionId, {
                    draftContent: session.draftContent,
                    draftAttachments: session.draftAttachments,
                    draftArtifacts: session.draftArtifacts,
                })
            }
            finishClientRun(sessionId, controller)
            clearRetryNotice(sessionId)
        }
        if (finished) void get().processQueue(novelKey, sessionId)
    },
    compact: async (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        if (!get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)?.historyLoaded) {
            await get().loadSession(novelKey, sessionId)
            if (!get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)?.historyLoaded) {
                throw new Error(get().historyRequestsBySession[sessionId]?.error || 'Could not load Agent session.')
            }
        }
        const originalSession = get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        if (!originalSession) return
        const controller = beginClientRun(sessionId)
        if (!controller) return
        let receivedEvent = false
        let finished = false
        try {
            flushStreamText([sessionId])
            const pendingPatch = clearDraftSave(sessionId)
            if (pendingPatch?.draftAttachments || pendingPatch?.draftArtifacts) {
                await agentSessionApi.update(sessionId, {
                    ...(pendingPatch.draftAttachments ? { draftAttachments: pendingPatch.draftAttachments } : {}),
                    ...(pendingPatch.draftArtifacts ? { draftArtifacts: pendingPatch.draftArtifacts } : {}),
                })
            }
            // Optimistically flip to running so the composer shows the working (stop) state and clears
            // the `/compact` draft immediately, before the first stream event lands.
            set((state) => {
                const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                return {
                    sessionsByNovel: {
                        ...state.sessionsByNovel,
                        [novelKey]: {
                            ...current,
                            sessions: current.sessions.map((session) =>
                                session.id === sessionId
                                    ? { ...session, status: 'running', unreadCompletionAt: null, draftContent: '' }
                                    : session
                            ),
                        },
                    },
                }
            })

            let streamError: string | null = null
            await agentSessionApi.streamCompaction(sessionId, {
                signal: controller.signal,
                onEvent: (event) => {
                    if (activeRunControllers.get(sessionId) !== controller || controller.signal.aborted) return
                    receivedEvent = true
                    if (event.type === 'done' || event.type === 'error') {
                        finishClientRun(sessionId, controller)
                    }
                    const detail = applyAgentStreamEvent(set, novelKey, sessionId, event)
                    if (detail) streamError = detail
                },
            })
            if (streamError) throw new Error(streamError)
            finished = !controller.signal.aborted
        } catch (error) {
            if (controller.signal.aborted) return
            // The request failed before the stream said anything (nothing to compact yet, already
            // running, server unreachable), so no event will end the optimistic running state. Take
            // the session back to what the server has, or to what it was, and return the draft.
            if (!receivedEvent && !deletedSessionIds.has(sessionId)) {
                let serverSession: AgentSession | undefined
                let sessionGone = false
                try {
                    serverSession = (await agentSessionApi.get(sessionId)).session
                } catch (recoveryError) {
                    sessionGone = recoveryError instanceof ApiError && recoveryError.status === 404
                }
                if (controller.signal.aborted || deletedSessionIds.has(sessionId)) return
                if (sessionGone) {
                    set((state) => removeSessionFromState(state, novelKey, sessionId))
                } else {
                    const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500
                    // Only a composer still empty since the optimistic clear gets the draft back.
                    const restoreDraft = get().sessionsByNovel[novelKey]?.sessions
                        .find((session) => session.id === sessionId)?.draftContent === ''
                    set((state) => {
                        const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                        return {
                            sessionsByNovel: {
                                ...state.sessionsByNovel,
                                [novelKey]: {
                                    ...current,
                                    sessions: current.sessions.map((session) => session.id !== sessionId ? session : {
                                        ...session,
                                        ...(serverSession ?? {
                                            status: rejected ? originalSession.status : 'error' as const,
                                            lastError: rejected
                                                ? originalSession.lastError
                                                : error instanceof Error ? error.message : String(error),
                                        }),
                                        draftContent: restoreDraft ? originalSession.draftContent : session.draftContent,
                                        draftAttachments: session.draftAttachments,
                                        draftArtifacts: session.draftArtifacts,
                                    }),
                                },
                            },
                        }
                    })
                    if (restoreDraft && originalSession.draftContent) {
                        scheduleDraftSave(sessionId, { draftContent: originalSession.draftContent })
                    }
                }
            }
            pauseQueueAfterFailure(sessionId, error)
            throw error
        } finally {
            finishClientRun(sessionId, controller)
            clearRetryNotice(sessionId)
        }
        if (finished) void get().processQueue(novelKey, sessionId)
    },
    retryTurn: async (novelId, sessionId) => {
        const novelKey = getNovelKey(novelId)
        const originalSession = get().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        if (!originalSession) return
        // Agent reads the stored manuscript: save what the author has typed before it starts. A
        // failed save throws here, before the failed turn is touched.
        const saving = requestManuscriptFlush()
        if (saving) await saving
        if (originalSession.continuationPanelId) await flushContinuationPanel(originalSession.continuationPanelId)
        const controller = beginClientRun(sessionId)
        if (!controller) return
        let receivedEvent = false
        let finished = false
        try {
            flushStreamText([sessionId])
            // The message box is the author's: a retry leaves what is typed there alone.
            set((state) => {
                const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                return {
                    sessionsByNovel: {
                        ...state.sessionsByNovel,
                        [novelKey]: {
                            ...current,
                            sessions: current.sessions.map((session) =>
                                session.id === sessionId
                                    ? { ...session, status: 'running', unreadCompletionAt: null, messages: markTurnRetried(session.messages, new Date().toISOString()) }
                                    : session
                            ),
                        },
                    },
                }
            })

            let streamError: string | null = null
            await agentSessionApi.streamRetry(sessionId, {
                signal: controller.signal,
                onEvent: (event) => {
                    if (activeRunControllers.get(sessionId) !== controller || controller.signal.aborted) return
                    receivedEvent = true
                    if (event.type === 'done' || event.type === 'error') {
                        finishClientRun(sessionId, controller)
                    }
                    const detail = applyAgentStreamEvent(set, novelKey, sessionId, event)
                    if (detail) streamError = detail
                },
            })
            if (streamError) throw new Error(streamError)
            finished = !controller.signal.aborted
        } catch (error) {
            if (controller.signal.aborted) return
            // The request failed before the stream said anything (nothing to retry, already running,
            // server unreachable), so no event ends the optimistic running state. Take the session
            // back to what the server has, or to what it was.
            if (!receivedEvent && !deletedSessionIds.has(sessionId)) {
                let serverSession: AgentSession | undefined
                let sessionGone = false
                try {
                    serverSession = (await agentSessionApi.get(sessionId)).session
                } catch (recoveryError) {
                    sessionGone = recoveryError instanceof ApiError && recoveryError.status === 404
                }
                if (controller.signal.aborted || deletedSessionIds.has(sessionId)) return
                if (sessionGone) {
                    set((state) => removeSessionFromState(state, novelKey, sessionId))
                } else {
                    const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500
                    set((state) => {
                        const current = state.sessionsByNovel[novelKey] ?? getEmptySession()
                        const restored = serverSession
                            ? mergeSessionPreservingComposer(current, serverSession, { preserveRunning: false })
                            : current.sessions.find((session) => session.id === sessionId)
                        if (!restored) return state
                        return {
                            sessionsByNovel: {
                                ...state.sessionsByNovel,
                                [novelKey]: applySession(current, serverSession ? restored : {
                                    ...restored,
                                    // Nothing was retried: the failure is as it was.
                                    messages: originalSession.messages,
                                    status: rejected ? originalSession.status : 'error',
                                    lastError: rejected
                                        ? originalSession.lastError
                                        : error instanceof Error ? error.message : String(error),
                                }, { front: false }),
                            },
                        }
                    })
                }
            }
            pauseQueueAfterFailure(sessionId, error)
            throw error
        } finally {
            finishClientRun(sessionId, controller)
            clearRetryNotice(sessionId)
        }
        if (finished) void get().processQueue(novelKey, sessionId)
    },
}))

// The queues are saved whenever one of their maps changes.
useEditorAgentStore.subscribe((state, previous) => {
    if (state.queuedMessagesBySession === previous.queuedMessagesBySession
        && state.queueingEnabledBySession === previous.queueingEnabledBySession
        && state.queuePausedBySession === previous.queuePausedBySession
        && state.queuePauseReasonBySession === previous.queuePauseReasonBySession) return
    writeAgentQueue(state)
})
