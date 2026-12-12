/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./tools/test-harness.cjs')

const piModel = (id) => ({ id, name: id.toUpperCase(), contextWindow: 128000, reasoning: false, input: ['text'] })
const provider = (id, ids) => ({ id, getModels: () => ids.map(piModel) })
const PROVIDERS = [provider('deepseek', ['deepseek-v4', 'deepseek-v4-flash']), provider('openai-codex', ['gpt-6.2-astra'])]

const connection = (id, providerType, extra = {}) => ({
    id, ownerId: 'owner', providerType, name: id, authStatus: 'authenticated', encryptedApiKey: 'enc:k',
    modelsJson: '{"models":[],"overrides":[]}', shownModelIdsJson: '[]', updatedAt: new Date(0), createdAt: new Date(0), ...extra,
})
const definitions = (...ids) => JSON.stringify({ models: ids.map((id) => ({ id, name: id, contextWindow: 128000 })), overrides: [] })

const runtimeKey = Symbol.for('openNovelWriter.agentModelRuntimes')

/** connections.ts with a user runtime already in place: every connection registered, models per provider id. */
function loadConnections(t, { connections, modelsByProvider = {} }) {
    const prisma = { agentConnection: { findMany: async () => connections } }
    const runtime = { getModels: (providerId) => (modelsByProvider[providerId] ?? []).map(piModel) }
    const registered = new Map(connections.map((item) => [`conn-${item.id}`, item.updatedAt.getTime()]))
    const previous = globalThis[runtimeKey]
    globalThis[runtimeKey] = new Map([['owner', Promise.resolve({ runtime, registered, searchAlias: null, sync: Promise.resolve() })]])
    t.after(() => { globalThis[runtimeKey] = previous })
    const load = createLoader({
        mocks: {
            '@earendil-works/pi-ai': {},
            '@earendil-works/pi-ai/providers/all': { builtinProviders: () => PROVIDERS },
            '@/lib/db': { getPrismaClient: () => prisma },
        },
        real: ['@/lib/agent-models', '@/lib/model-refs'],
    })
    return { connections: load('lib/server/agent/connections.ts') }
}

test('the model list flags hidden models and leaves out a connection that is not ready', async (t) => {
    const { connections } = loadConnections(t, {
        connections: [
            connection('relay', 'custom', { shownModelIdsJson: '["m1",{"id":"m2","api":"openai-completions"}]' }),
            connection('ds', 'deepseek', { shownModelIdsJson: '["deepseek-v4"]' }),
            connection('gpt', 'chatgpt', { authStatus: 'unauthenticated', encryptedApiKey: null }),
        ],
        modelsByProvider: { 'conn-relay': ['m1', 'm2'], 'conn-ds': ['deepseek-v4'], 'conn-gpt': ['gpt-6.2-astra'] },
    })
    const groups = await connections.listAgentModelGroups('owner')
    assert.deepEqual(groups.map((group) => [group.connectionId, group.ready, group.models.map((model) => [model.id, model.shown])]), [
        ['relay', true, [['m1', true], ['m2', false]]],
        ['ds', true, [['deepseek-v4', true]]],
        ['gpt', false, []],
    ])
    assert.deepEqual(groups[0].models[0], { id: 'm1', name: 'M1', contextWindow: 128000, thinkingLevels: ['off'], imageInput: false, shown: true })
})

test('the model list leaves out embedding, reranker and image models, told by their id', async (t) => {
    const { connections } = loadConnections(t, {
        connections: [connection('relay', 'custom', { shownModelIdsJson: '["m1","text-embedding-3-large"]' })],
        modelsByProvider: { 'conn-relay': ['m1', 'text-embedding-3-large', 'bge-reranker-v2-m3', 'gpt-image-2.5-sunburst'] },
    })
    const groups = await connections.listAgentModelGroups('owner')
    assert.deepEqual(groups[0].models.map((model) => model.id), ['m1'])
})

test('a connection has its catalog plus the models it adds, or its own definitions', (t) => {
    const { connections } = loadConnections(t, { connections: [] })
    assert.deepEqual(connections.getConnectionModelIds({ providerType: 'custom', modelsJson: definitions('a', 'b') }), ['a', 'b'])
    assert.deepEqual(
        connections.getConnectionModelIds({ providerType: 'deepseek', modelsJson: definitions('deepseek-v5', 'deepseek-v4') }),
        ['deepseek-v4', 'deepseek-v4-flash', 'deepseek-v5'],
    )
    assert.deepEqual(connections.getConnectionModelIds({ providerType: 'chatgpt', modelsJson: definitions('extra') }), ['gpt-6.2-astra'], 'ChatGPT adds no models')
})
