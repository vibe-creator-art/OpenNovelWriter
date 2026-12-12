const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { NextResponse } = require('next/server')
const { createJiti } = require('jiti')
const { createLoader } = require('./agent/tools/test-harness.cjs')
const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') } })

const MESSAGES_ROUTE = 'app/api/agent/sessions/[id]/messages/route.ts'
const COMPACT_ROUTE = 'app/api/agent/sessions/[id]/compact/route.ts'
const HEARTBEAT_MS = 15000
const CREATED_AT = '2026-12-09T00:00:00.000Z'
const CONTEXT_WINDOW = { usedTokens: 2600, totalTokens: 10000, usagePercent: 26, remainingTokens: 7400, lastTokenUsage: null, totalTokenUsage: null }

/** Captures the stream heartbeat's interval so a test can fire it and see it cleared; other timers run as usual. */
function spyHeartbeat(t) {
    const heartbeats = []
    const realSetInterval = globalThis.setInterval
    const realClearInterval = globalThis.clearInterval
    t.mock.method(globalThis, 'setInterval', (callback, ms, ...args) => {
        if (ms !== HEARTBEAT_MS) return realSetInterval(callback, ms, ...args)
        const heartbeat = { tick: callback, cleared: false }
        heartbeats.push(heartbeat)
        return heartbeat
    })
    t.mock.method(globalThis, 'clearInterval', (timer) => {
        if (heartbeats.includes(timer)) timer.cleared = true
        else realClearInterval(timer)
    })
    return heartbeats
}

function sessionRow(messages) {
    const at = new Date(CREATED_AT)
    return {
        id: 'session-1', ownerId: 'owner-1', novelId: 'novel-1', continuationPanelId: null, category: 'general',
        title: null, titleManuallyEdited: false, modelId: 'model-1', reasoningEffort: 'high', connectionId: 'conn-1',
        draftContent: '', draftAttachmentsJson: '[]', draftArtifactsJson: '[]', status: 'idle', lastError: null,
        unreadCompletionAt: null, createdAt: at, updatedAt: at, messagesJson: JSON.stringify(messages),
    }
}

/** A stream route with its session row in memory and the Agent runtime replaced by `runtime`. */
function loadStreamRoute(file, row, runtime, mocks = {}) {
    let finished
    const runFinished = new Promise((resolve) => { finished = resolve })
    const load = createLoader({
        mocks: {
            '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner-1' }) },
            '@/lib/db': {
                getPrismaClient: () => ({
                    agentSession: {
                        findFirst: async () => row,
                        updateMany: async () => ({ count: 1 }),
                        update: async ({ data }) => Object.assign(row, data),
                    },
                }),
            },
            '@/lib/server/agent-live-messages': { registerLiveAgentMessages: () => () => {} },
            '@/lib/server/agent/runtime': {
                AgentRunStoppedError: class AgentRunStoppedError extends Error {},
                reserveAgentRun: () => ({}),
                finishAgentRun: () => finished(),
                ...runtime,
            },
            '@/lib/server/storage': { normalizeManagedAttachmentUrls: () => [], resolveManagedUploadPath: () => null },
            '@/lib/server/agent/resources': { expandAgentSkillReferences: async (text) => text },
            '@/lib/server/agent-session-skills': {
                AgentSkillUnavailableError: class AgentSkillUnavailableError extends Error {},
                resolveAgentSessionSkillReferences: async () => [],
            },
            '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: () => path.join(__dirname, 'no-workspace') },
            ...mocks,
        },
        real: ['@/lib/server/agent/sse-heartbeat', '@/lib/server/agent-session', '@/lib/agent-artifacts', '@/lib/agent-response-annotations', '@/lib/server/agent-artifact-files', '@/lib/server/agent/retry'],
    })
    return { route: load(file), runFinished }
}

const post = (route, body = {}) => route.POST({ json: async () => body }, { params: Promise.resolve({ id: 'session-1' }) })
const decode = (chunk) => new TextDecoder().decode(chunk)

async function readRest(reader) {
    let text = ''
    for (;;) {
        const { value, done } = await reader.read()
        if (done) return text
        text += decode(value)
    }
}

/** The JSON data of each SSE event in `text`, by event name. */
function sseEvents(text) {
    return text.split('\n\n').filter((block) => block.startsWith('event: ')).map((block) => {
        const [eventLine, dataLine] = block.split('\n')
        return { event: eventLine.slice('event: '.length), data: JSON.parse(dataLine.slice('data: '.length)) }
    })
}

test('tool detail endpoint enforces session ownership and serves live or stored results', async () => {
    const { parseAgentSessionMessages } = await jiti.import('./agent-session.ts')
    const file = path.resolve(__dirname, '../../app/api/agent/sessions/[id]/messages/[messageId]/route.ts')
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
    let user = null
    let row = null
    let live
    const queries = []
    const modules = {
        'next/server': { NextResponse },
        '@/lib/auth': { getCurrentUser: async () => user },
        '@/lib/db': { getPrismaClient: () => ({ agentSession: { findFirst: async (query) => { queries.push(query); return row } } }) },
        '@/lib/server/agent-live-messages': { getLiveAgentMessages: () => live },
        '@/lib/server/agent-session': { parseAgentSessionMessages },
    }
    const exports = {}
    new Function('require', 'exports', source)((id) => {
        assert.ok(modules[id], `Unexpected dependency ${id}`)
        return modules[id]
    }, exports)
    const get = (messageId = 'tool-1') => exports.GET({}, { params: Promise.resolve({ id: 'session-1', messageId }) })
    assert.equal((await get()).status, 401)
    assert.equal(queries.length, 0)
    user = { userId: 'owner-1' }
    assert.equal((await get()).status, 404)
    assert.deepEqual(queries[0].where, { id: 'session-1', ownerId: 'owner-1' })
    const message = { id: 'tool-1', role: 'event', kind: 'tool', content: 'Read\n\nStored output', createdAt: '2026-09-11T00:00:00.000Z' }
    row = { messagesJson: JSON.stringify([message]) }
    assert.equal((await get('another-session-message')).status, 404)
    assert.equal((await (await get()).json()).message.content, message.content)
    live = [{ ...message, content: 'Read\n\nLive output' }]
    assert.equal((await (await get()).json()).message.content, live[0].content)
})

test('a turn of tool calls stores no invented reply, its context window stays on the turn, and the stream pings while quiet', async (t) => {
    const heartbeats = spyHeartbeat(t)
    const row = sessionRow([
        { id: 'user-1', role: 'user', content: 'Read the outline.', createdAt: CREATED_AT },
        { id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: CREATED_AT },
    ])
    let finishPrompt
    const { route } = loadStreamRoute(MESSAGES_ROUTE, row, {
        runAgentPrompt: async (input) => {
            input.messages.push({ id: 'agent_tool_t1', role: 'event', kind: 'tool', workStatus: 'completed', content: 'read: novel/outline.md', createdAt: CREATED_AT })
            await new Promise((resolve) => { finishPrompt = resolve })
            return { recorder: { contextWindow: CONTEXT_WINDOW }, connectionId: 'conn-1' }
        },
    })
    const response = await post(route, { messageId: 'user-2', content: 'Check chapter two.' })
    assert.equal(response.status, 200)
    const reader = response.body.getReader()

    assert.equal(heartbeats.length, 1)
    heartbeats[0].tick()
    assert.equal(decode((await reader.read()).value), ': ping\n\n')
    assert.equal(heartbeats[0].cleared, false)

    finishPrompt()
    const events = sseEvents(await readRest(reader))
    assert.deepEqual(events.map((item) => item.event), ['done'])
    assert.equal(heartbeats[0].cleared, true)
    heartbeats[0].tick()

    const stored = JSON.parse(row.messagesJson)
    assert.deepEqual(stored.map((message) => message.id), ['user-1', 'reply-1', 'user-2', 'agent_tool_t1'])
    assert.equal(stored[1].contextWindow, null)
    assert.deepEqual(stored[3].contextWindow, CONTEXT_WINDOW)
    // With no reply of its own, the turn previews as the author's message.
    assert.equal(events[0].data.session.previewText, 'Check chapter two.')
})

test('a run that adds no message keeps its context window on the author\'s message', async (t) => {
    spyHeartbeat(t)
    const row = sessionRow([{ id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: CREATED_AT }])
    const { route } = loadStreamRoute(MESSAGES_ROUTE, row, {
        runAgentPrompt: async () => ({ recorder: { contextWindow: CONTEXT_WINDOW }, connectionId: 'conn-1' }),
    })
    await readRest((await post(route, { messageId: 'user-2', content: 'Anything?' })).body.getReader())
    const stored = JSON.parse(row.messagesJson)
    assert.deepEqual(stored.map((message) => message.role), ['assistant', 'user'])
    assert.equal(stored[0].contextWindow, null)
    assert.deepEqual(stored[1].contextWindow, CONTEXT_WINDOW)
})

test('the heartbeat stops when a run fails', async (t) => {
    t.mock.method(console, 'error', () => {})
    const heartbeats = spyHeartbeat(t)
    const row = sessionRow([])
    const { route } = loadStreamRoute(MESSAGES_ROUTE, row, {
        runAgentPrompt: async () => { throw new Error('429 Too Many Requests') },
    })
    const events = sseEvents(await readRest((await post(route, { messageId: 'user-1', content: 'Hello' })).body.getReader()))
    assert.deepEqual(events.map((item) => [item.event, item.data.detail]), [['error', '429 Too Many Requests']])
    assert.equal(heartbeats.length, 1)
    assert.equal(heartbeats[0].cleared, true)
    assert.equal(row.lastError, '429 Too Many Requests')
})

test('a retry runs the failed turn again without storing or sending its message a second time', async (t) => {
    t.mock.method(console, 'error', () => {})
    spyHeartbeat(t)
    const failedTurn = [
        { id: 'user-1', role: 'user', content: 'Redo the pet.', attachments: ['/uploads/pet.png'], jsonArtifacts: [], createdAt: CREATED_AT },
        { id: 'agent_tool_t1', role: 'event', kind: 'tool', workStatus: 'completed', content: 'read: SKILL.md', createdAt: CREATED_AT },
        { id: 'error-1', role: 'event', kind: 'error', content: 'Stream ended without finish_reason', createdAt: CREATED_AT },
    ]
    const failedRow = () => Object.assign(sessionRow(failedTurn), {
        status: 'error', lastError: 'Stream ended without finish_reason', draftContent: 'Typed meanwhile',
    })
    const storage = { normalizeManagedAttachmentUrls: (urls) => urls ?? [], resolveManagedUploadPath: () => null }

    const row = failedRow()
    let retried
    let storedAtStart
    const before = Date.now()
    const { route } = loadStreamRoute(MESSAGES_ROUTE, row, {
        runAgentPrompt: async () => assert.fail('a retry sends no new message'),
        runAgentRetry: async (input) => {
            retried = input
            storedAtStart = JSON.parse(row.messagesJson)
            input.messages.push({ id: 'agent_reply', role: 'assistant', content: 'Done.', createdAt: CREATED_AT })
            return { recorder: { contextWindow: null }, connectionId: 'conn-1' }
        },
    }, { '@/lib/server/storage': storage })
    const events = sseEvents(await readRest((await post(route, { retry: true })).body.getReader()))
    assert.deepEqual(events.map((item) => item.event), ['done'])
    assert.equal(retried.turnStartedAt, Date.parse(CREATED_AT))
    // Built again only when the agent never got it: the stored message, as the author sent it.
    assert.deepEqual(await retried.buildPrompt(), { text: 'Redo the pet.', imageUrls: ['/uploads/pet.png'] })
    assert.deepEqual(JSON.parse(row.messagesJson).map((message) => message.id), ['user-1', 'agent_tool_t1', 'error-1', 'agent_reply'])
    // The failure records when it was retried, stored before the run starts.
    const stamp = storedAtStart.find((message) => message.id === 'error-1').retriedAt
    assert.ok(Date.parse(stamp) >= before && Date.parse(stamp) <= Date.now(), stamp)
    assert.equal(JSON.parse(row.messagesJson).find((message) => message.id === 'error-1').retriedAt, stamp)
    assert.equal(row.status, 'idle')
    assert.equal(row.lastError, null)
    assert.equal(row.draftContent, 'Typed meanwhile')

    // A retry that fails again is recorded after the first failure.
    const again = failedRow()
    const failing = loadStreamRoute(MESSAGES_ROUTE, again, {
        runAgentRetry: async () => { throw new Error('503 Service Unavailable') },
    }, { '@/lib/server/storage': storage })
    const failedEvents = sseEvents(await readRest((await post(failing.route, { retry: true })).body.getReader()))
    assert.deepEqual(failedEvents.map((item) => [item.event, item.data.detail]), [['error', '503 Service Unavailable']])
    assert.deepEqual(JSON.parse(again.messagesJson).map((message) => message.kind ?? message.role), ['user', 'tool', 'error', 'error'])
    assert.deepEqual(JSON.parse(again.messagesJson).slice(2).map((message) => typeof message.retriedAt), ['string', 'undefined'])
    assert.equal(again.lastError, '503 Service Unavailable')
    assert.equal(again.draftContent, 'Typed meanwhile')

    // A retry that was stopped left a step after the failure: the next retry is marked there.
    const stopped = sessionRow([...failedTurn, { id: 'agent_tool_t2', role: 'event', kind: 'tool', workStatus: 'completed', content: 'grep: pet', createdAt: CREATED_AT }])
    Object.assign(stopped, { status: 'idle', lastError: null })
    const resumed = loadStreamRoute(MESSAGES_ROUTE, stopped, {
        runAgentRetry: async () => ({ recorder: { contextWindow: null }, connectionId: 'conn-1' }),
    }, { '@/lib/server/storage': storage })
    await readRest((await post(resumed.route, { retry: true })).body.getReader())
    assert.deepEqual(JSON.parse(stopped.messagesJson).map((message) => typeof message.retriedAt), ['undefined', 'undefined', 'undefined', 'string'])

    // A session whose last turn was answered has nothing to retry.
    const answered = sessionRow([failedTurn[0], { id: 'reply-1', role: 'assistant', content: 'Done.', createdAt: CREATED_AT }])
    const refused = await post(loadStreamRoute(MESSAGES_ROUTE, answered, {
        runAgentRetry: async () => assert.fail('nothing to retry'),
    }).route, { retry: true })
    assert.equal(refused.status, 400)
    assert.equal((await refused.json()).detail, 'This session has no failed turn to retry.')
})

test('compaction accepts a session whose turns ended with tool calls, and a cancelled stream stops its heartbeat', async (t) => {
    const heartbeats = spyHeartbeat(t)
    const userOnly = sessionRow([{ id: 'user-1', role: 'user', content: 'Hello', createdAt: CREATED_AT }])
    const empty = loadStreamRoute(COMPACT_ROUTE, userOnly, { runAgentCompaction: async () => assert.fail('nothing to compact') })
    const refused = await post(empty.route)
    assert.equal(refused.status, 400)
    assert.equal((await refused.json()).detail, 'This session has nothing to compact yet.')

    const row = sessionRow([
        { id: 'user-1', role: 'user', content: 'Read the outline.', createdAt: CREATED_AT },
        { id: 'agent_tool_t1', role: 'event', kind: 'tool', workStatus: 'completed', content: 'read: novel/outline.md', createdAt: CREATED_AT },
    ])
    let finishCompaction
    const { route, runFinished } = loadStreamRoute(COMPACT_ROUTE, row, {
        runAgentCompaction: async () => {
            await new Promise((resolve) => { finishCompaction = resolve })
            return { recorder: { contextWindow: null }, connectionId: 'conn-1' }
        },
    })
    const response = await post(route)
    assert.equal(response.status, 200)
    assert.equal(heartbeats.length, 1)
    await response.body.cancel()
    assert.equal(heartbeats[0].cleared, true)
    // The run still finishes and saves; its writes to the cancelled stream are dropped.
    heartbeats[0].tick()
    finishCompaction()
    await runFinished
    assert.equal(row.status, 'idle')
})
