/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./tools/test-harness.cjs')

const levels = ['off', 'low', 'medium', 'high', 'xhigh']
const model = (id, thinkingLevels = levels, shown = true) => ({ id, name: id, contextWindow: 400000, thinkingLevels, imageInput: false, shown })
const group = (connectionId, providerType, models, extra = {}) => ({
    connectionId, name: connectionId, providerType, ready: true, models, ...extra,
})

function loadConnections() {
    const load = createLoader({
        mocks: {
            '@earendil-works/pi-ai': {},
            '@earendil-works/pi-ai/providers/all': { builtinProviders: () => [] },
            '@/lib/db': { getPrismaClient: () => ({}) },
        },
        real: ['@/lib/agent-models'],
    })
    return load('lib/server/agent/connections.ts')
}

test('new sessions start on the saved default while its connection is ready, else the first ready connection', () => {
    const { chooseNewSessionModel } = loadConnections()
    const chatgpt = group('gpt', 'chatgpt', [model('gpt-6.2-astra'), model('gpt-6.2-sol')])
    const deepseek = group('ds', 'deepseek', [model('deepseek-v4', ['off', 'high', 'max']), model('deepseek-v4-flash')])
    const saved = { connectionId: 'ds', modelId: 'deepseek-v4-flash', thinkingLevel: 'xhigh' }

    assert.deepEqual(chooseNewSessionModel([chatgpt, deepseek], saved), { connectionId: 'ds', modelId: 'deepseek-v4-flash', thinkingLevel: 'xhigh' })
    assert.deepEqual(
        chooseNewSessionModel([chatgpt, deepseek], { ...saved, modelId: 'gone' }),
        { connectionId: 'ds', modelId: 'deepseek-v4', thinkingLevel: 'max' },
        'a removed model falls back to the connection\'s first model; the level moves to the closest higher one',
    )
    assert.deepEqual(
        chooseNewSessionModel([chatgpt, { ...deepseek, ready: false }], saved),
        { connectionId: 'gpt', modelId: 'gpt-6.2-astra', thinkingLevel: 'medium' },
        'a signed-out default gives way to the first ready connection and the built-in default model',
    )
    assert.equal(chooseNewSessionModel([{ ...chatgpt, ready: false }], saved), null)
})

test('without a saved default, a connection starts on its type\'s fallback model rather than one wrong for chat', () => {
    const { chooseNewSessionModel } = loadConnections()
    const none = null
    const google = group('g', 'google', [model('deep-research-max-preview-04-2026'), model('gemini-2.5-flash'), model('gemini-3.5-flash')])
    assert.equal(chooseNewSessionModel([google], none).modelId, 'gemini-3.5-flash')
    const custom = group('c', 'custom', [model('my-model'), model('gemini-3.5-flash')])
    assert.equal(chooseNewSessionModel([custom], none).modelId, 'my-model', 'custom connections use their first model')
})

test('new sessions start on shown models only; a hidden default counts as gone', () => {
    const { chooseNewSessionModel } = loadConnections()
    const deepseek = group('ds', 'deepseek', [model('deepseek-v4', ['off', 'high'], false), model('deepseek-v4-flash', levels, false), model('deepseek-v5')])
    const saved = { connectionId: 'ds', modelId: 'deepseek-v4', thinkingLevel: 'high' }
    assert.deepEqual(
        chooseNewSessionModel([deepseek], saved),
        { connectionId: 'ds', modelId: 'deepseek-v5', thinkingLevel: 'high' },
        'the connection\'s first shown model takes over',
    )
    const google = group('g', 'google', [model('gemini-3.5-flash', levels, false), model('gemini-3.8-pro')])
    assert.equal(chooseNewSessionModel([google], null).modelId, 'gemini-3.8-pro', 'a hidden fallback model is skipped')

    const allHidden = group('gpt', 'chatgpt', [model('gpt-6.2-astra', levels, false)])
    assert.deepEqual(
        chooseNewSessionModel([allHidden, deepseek], { connectionId: 'gpt', modelId: 'gpt-6.2-astra', thinkingLevel: 'low' }),
        { connectionId: 'ds', modelId: 'deepseek-v5', thinkingLevel: 'medium' },
        'a connection with nothing shown is passed over',
    )
    assert.equal(chooseNewSessionModel([allHidden], null), null)
})

function loadRoute({ choose = async () => null, check } = {}) {
    const created = []
    const calls = { check: [], resolve: [] }
    class AgentConnectionError extends Error {
        constructor(message, status = 400) {
            super(message)
            this.status = status
        }
    }
    const load = createLoader({
        mocks: {
            '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
            '@/lib/db': {
                getPrismaClient: () => ({
                    novel: { findFirst: async () => ({ id: 'novel', agentSessionAutoCleanup: false }) },
                    continuationDraft: { findFirst: async () => ({ panelId: 'panel' }), update: async () => ({}) },
                    agentSession: {
                        create: async ({ data }) => {
                            created.push(data)
                            return { ...data, id: 'session', messagesJson: '[]', createdAt: new Date(0), updatedAt: new Date(0) }
                        },
                    },
                }),
            },
            '@/lib/server/agent/connection-admin': {
                AgentConnectionError,
                checkAgentModelChoice: async (...args) => {
                    calls.check.push(args)
                    return check(...args)
                },
            },
            '@/lib/server/agent/connections': {
                resolveNewSessionModel: async (...args) => {
                    calls.resolve.push(args)
                    return choose(...args)
                },
            },
        },
        real: ['@/lib/server/agent-session', '@/lib/agent-models'],
    })
    const route = load('app/api/novels/[id]/agent/sessions/route.ts')
    const post = (body) => route.POST(
        new Request('http://localhost/sessions', { method: 'POST', body: JSON.stringify(body) }),
        { params: Promise.resolve({ id: 'novel' }) },
    )
    return { post, created, calls, AgentConnectionError }
}

test('a new session takes the picked model, else the new-session default for its category', async () => {
    const picked = { connectionId: 'ds', modelId: 'deepseek-v4', thinkingLevel: 'max' }
    const route = loadRoute({
        choose: async (_owner, category) => ({ connectionId: 'gpt', modelId: category === 'chapter_operation' ? 'gpt-6.2-sol' : 'gpt-6.2-astra', thinkingLevel: 'high' }),
        check: async () => picked,
    })

    const explicit = await route.post({ connectionId: 'ds', modelId: 'deepseek-v4', reasoningEffort: 'xhigh' })
    assert.equal(explicit.status, 201)
    assert.deepEqual(route.calls.check[0], ['owner', 'ds', 'deepseek-v4', 'xhigh'])
    assert.equal(route.created[0].connectionId, 'ds')
    assert.equal(route.created[0].reasoningEffort, 'max', 'the server-narrowed level is stored')

    const chapter = await route.post({ category: 'chapter_operation' })
    assert.equal(chapter.status, 201)
    assert.deepEqual(route.calls.resolve.at(-1), ['owner', 'chapter_operation'])
    assert.equal(route.created[1].modelId, 'gpt-6.2-sol')
    assert.equal((await chapter.json()).session.connectionId, 'gpt')
})

test('without a usable connection the session starts with no model; an unusable pick is refused', async () => {
    const route = loadRoute({
        check: async () => {
            throw new route.AgentConnectionError('Sign in first.')
        },
    })
    const empty = await route.post({})
    assert.equal(empty.status, 201)
    assert.equal(route.created[0].connectionId, null)
    assert.equal('modelId' in route.created[0], false)

    const refused = await route.post({ connectionId: 'gpt', modelId: 'gpt-6.2-astra', reasoningEffort: 'high' })
    assert.equal(refused.status, 400)
    assert.equal((await refused.json()).detail, 'Sign in first.')
    assert.equal(route.created.length, 1)
})
