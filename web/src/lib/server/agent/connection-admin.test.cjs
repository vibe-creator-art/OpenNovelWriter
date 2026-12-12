/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./tools/test-harness.cjs')

const CATALOGS = {
    chatgpt: [{ id: 'gpt-6.2-astra', name: 'GPT-6.2 Astra', api: 'openai-codex-responses', contextWindow: 400000, maxTokens: 128000, input: ['text', 'image'], reasoning: true }],
    deepseek: [{ id: 'deepseek-v4', name: 'DeepSeek V4', api: 'openai-completions', contextWindow: 1000000, maxTokens: 384000, input: ['text'], reasoning: true }],
    'opencode-go': [{ id: 'glm-5', name: 'GLM 5', api: 'openai-completions', contextWindow: 200000, maxTokens: 32000, input: ['text'], reasoning: true }],
}

function setup({ connections = [], sessions = [], groups = [], running = [], piCatalog = {} } = {}) {
    const state = { connections: [...connections], sessions: [...sessions], defaults: {}, released: [], forgotten: [], lookups: [], pruned: [], purposesCleared: [] }
    const prisma = {
        $transaction: async (fn) => fn(prisma),
        agentConnection: {
            create: async ({ data }) => {
                const row = { id: `c${state.connections.length + 1}`, createdAt: new Date(0), updatedAt: new Date(0), note: null, accountEmail: null, accountPlan: null, lastAuthError: null, ...data }
                state.connections.push(row)
                return row
            },
            update: async ({ where, data }) => {
                const row = state.connections.find((item) => item.id === where.id)
                for (const [key, value] of Object.entries(data)) if (value !== undefined) row[key] = value
                return row
            },
            delete: async ({ where }) => {
                state.connections = state.connections.filter((item) => item.id !== where.id)
            },
            findFirst: async ({ where }) => state.connections.find((item) => item.id === where.id && item.ownerId === where.ownerId) ?? null,
        },
        modelPurpose: {
            deleteMany: async ({ where }) => {
                state.purposesCleared.push(where)
            },
        },
        agentSession: {
            findMany: async ({ where }) => state.sessions.filter((item) => item.connectionId === where.connectionId),
            updateMany: async ({ where, data }) => {
                for (const session of state.sessions) if (where.id.in.includes(session.id)) Object.assign(session, data)
            },
        },
        agentDefaultModel: {
            upsert: async ({ where, create, update }) => {
                const { category } = where.ownerId_category
                state.defaults[category] = state.defaults[category] ? { ...state.defaults[category], ...update } : create
            },
            deleteMany: async ({ where }) => {
                delete state.defaults[where.category]
            },
        },
    }
    const load = createLoader({
        mocks: {
            '@/lib/db': { getPrismaClient: () => prisma },
            '@/lib/server/ai-credentials': { encryptApiKey: (key) => `enc:${key}`, decryptApiKey: (value) => value.slice(4) },
            '@/lib/server/agent/chatgpt-login': { forgetChatGptLogin: async (_owner, id) => state.forgotten.push(id) },
            '@/lib/server/agent/runtime': {
                reserveAgentRun: (sessionId) => (running.includes(sessionId) ? null : { sessionId }),
                finishAgentRun: (run) => state.released.push(run.sessionId),
            },
            '@/lib/server/agent/connections': {
                getBuiltinCatalog: (type) => CATALOGS[type] ?? [],
                getConnectionModelIds: (connection) => {
                    const defined = (JSON.parse(connection.modelsJson || '{}').models ?? []).map((model) => model.id)
                    if (connection.providerType === 'custom') return defined
                    const catalog = (CATALOGS[connection.providerType] ?? []).map((model) => model.id)
                    return connection.providerType === 'chatgpt' ? catalog : [...catalog, ...defined.filter((id) => !catalog.includes(id))]
                },
                getConnectionType: (connection) => connection.providerType,
                getModelThinkingLevels: () => ['low', 'medium', 'high'],
                findPiCatalogModel: (id, api) => {
                    state.lookups.push([id, api])
                    return piCatalog[id]
                },
                listAgentModelGroups: async () => groups,
                getAgentDefaultModels: async () => ({ general: null, chapter_operation: null, chapter_continuation: null, ...state.defaults }),
                resolveNewSessionModel: async (_owner, category) => (state.connections.length > 0
                    ? { connectionId: state.connections[0].id, modelId: category === 'chapter_continuation' ? 'deepseek-v4-flash' : 'deepseek-v4', thinkingLevel: 'high' }
                    : null),
            },
            '@/lib/server/prompt-model-binding-sync': {
                removeModelsFromBindings: async (db, ownerId, removed) => {
                    assert.equal(db, prisma)
                    // Recorded with the connection as stored when pruning: it must still have the models.
                    const connection = state.connections.find((item) => item.id === removed.connectionId)
                    state.pruned.push({ ownerId, ...removed, stored: Boolean(connection), storedModelsJson: connection?.modelsJson ?? null })
                },
            },
        },
        real: ['@/lib/agent-models'],
    })
    return { admin: load('lib/server/agent/connection-admin.ts'), state }
}

const definition = (id, extra = {}) => ({ id, name: id, contextWindow: 128000, thinkingLevels: ['low', 'high'], ...extra })

test('a custom connection needs an endpoint, a protocol, models and a key', async () => {
    const { admin } = setup()
    const base = { providerType: 'custom', name: 'Relay', baseUrl: 'https://relay.example/v1/', api: 'openai-completions', apiKey: 'sk', models: { models: [definition('m1'), definition('m2')] } }
    const created = await admin.createAgentConnection('owner', base)
    assert.equal(created.baseUrl, 'https://relay.example/v1')
    assert.equal(created.upstreamFormat, 'openai-completions')
    assert.equal(created.encryptedApiKey, 'enc:sk')
    assert.equal(created.authStatus, 'authenticated')
    const summary = admin.serializeAgentConnection(created)
    assert.equal(summary.api, 'openai-completions')
    assert.equal(summary.hasApiKey, true)
    assert.equal('encryptedApiKey' in summary, false)

    await assert.rejects(admin.createAgentConnection('owner', { ...base, name: 'b', apiKey: '' }), /API key/)
    await assert.rejects(admin.createAgentConnection('owner', { ...base, name: 'c', baseUrl: 'relay.example' }), /endpoint URL/)
    await assert.rejects(admin.createAgentConnection('owner', { ...base, name: 'd', api: 'responses' }), /protocol/)
    const empty = await admin.createAgentConnection('owner', { ...base, name: 'e', models: { models: [] } })
    assert.deepEqual(admin.serializeAgentConnection(empty).models.models, [])
    await assert.rejects(
        admin.createAgentConnection('owner', { ...base, name: 'g', models: { models: [definition('m1', { compactionReserveTokens: 200000 })] } }),
        /smaller than its context window/,
    )
})

test('ChatGPT connections keep only overrides that lower catalog limits', async () => {
    const { admin } = setup()
    const created = await admin.createAgentConnection('owner', {
        providerType: 'chatgpt',
        name: 'ChatGPT',
        apiKey: 'ignored',
        models: {
            models: [definition('extra')],
            overrides: [{ id: 'gpt-6.2-astra', contextWindow: 272000 }, { id: 'retired-model', contextWindow: 1000 }],
        },
    })
    assert.equal(created.authStatus, 'unauthenticated')
    assert.equal(created.encryptedApiKey, null)
    const models = JSON.parse(created.modelsJson)
    assert.deepEqual(models.models, [])
    assert.deepEqual(models.overrides.map((item) => [item.id, item.contextWindow]), [['gpt-6.2-astra', 272000]])
    await assert.rejects(
        admin.createAgentConnection('owner', { providerType: 'chatgpt', name: 'Too big', models: { overrides: [{ id: 'gpt-6.2-astra', contextWindow: 500000 }] } }),
        /can only be lowered/,
    )
})

test('built-in connections keep their key, refuse a type change and need a protocol for OpenCode additions', async () => {
    const existing = { id: 'c1', ownerId: 'owner', providerType: 'deepseek', name: 'DS', encryptedApiKey: 'enc:old', modelsJson: '{}', createdAt: new Date(0), updatedAt: new Date(0) }
    const { admin } = setup({ connections: [existing] })
    const updated = await admin.updateAgentConnection(existing, { name: 'DeepSeek', apiKey: '', models: { models: [definition('deepseek-v4'), definition('deepseek-v5')] } })
    assert.equal(updated.encryptedApiKey, 'enc:old')
    assert.deepEqual(JSON.parse(updated.modelsJson).models.map((item) => item.id), ['deepseek-v5'], 'catalog models are not added twice')
    await assert.rejects(admin.updateAgentConnection(existing, { name: 'x', providerType: 'openai' }), /cannot be changed/)

    await assert.rejects(
        admin.createAgentConnection('owner', { providerType: 'opencode-go', name: 'Go', apiKey: 'k', models: { models: [definition('kimi-k3')] } }),
        /protocol of model "kimi-k3"/,
    )
    const go = await admin.createAgentConnection('owner', { providerType: 'opencode-go', name: 'Go', apiKey: 'k', models: { models: [definition('kimi-k3', { api: 'anthropic-messages' })] } })
    assert.equal(JSON.parse(go.modelsJson).models[0].api, 'anthropic-messages')
})

test('a new custom connection shows all its models; a new built-in one shows none', async () => {
    const { admin } = setup()
    const custom = await admin.createAgentConnection('owner', {
        providerType: 'custom', name: 'Relay', baseUrl: 'https://relay.example/v1', api: 'openai-completions', apiKey: 'sk',
        models: { models: [definition('m1'), definition('m2')] },
    })
    assert.deepEqual(JSON.parse(custom.shownModelIdsJson), ['m1', 'm2'])
    assert.deepEqual(admin.serializeAgentConnection(custom).shownModelIds, ['m1', 'm2'])

    const mixed = await admin.createAgentConnection('owner', {
        providerType: 'custom', name: 'Mixed', baseUrl: 'https://relay.example/v1', api: 'openai-completions', apiKey: 'sk',
        models: { models: [definition('m1'), definition('text-embedding-3-large'), definition('bge-reranker-v2-m3'), definition('gpt-image-2.5-sunburst')] },
    })
    assert.deepEqual(JSON.parse(mixed.modelsJson).models.map((model) => model.id), ['m1', 'text-embedding-3-large', 'bge-reranker-v2-m3', 'gpt-image-2.5-sunburst'])
    assert.deepEqual(JSON.parse(mixed.shownModelIdsJson), ['m1'], 'embedding, reranker and image models are never shown')
    const asked = await admin.createAgentConnection('owner', {
        providerType: 'custom', name: 'Asked', baseUrl: 'https://relay.example/v1', api: 'openai-completions', apiKey: 'sk',
        models: { models: [definition('m1'), definition('text-embedding-3-large')] }, shownModelIds: ['text-embedding-3-large', 'm1'],
    })
    assert.deepEqual(JSON.parse(asked.shownModelIdsJson), ['m1'])

    const builtin = await admin.createAgentConnection('owner', { providerType: 'deepseek', name: 'DS', apiKey: 'k', models: { models: [definition('deepseek-v5')] } })
    assert.deepEqual(JSON.parse(builtin.shownModelIdsJson), [])

    const picked = await admin.createAgentConnection('owner', { providerType: 'deepseek', name: 'DS 2', apiKey: 'k', shownModelIds: ['deepseek-v4', ' deepseek-v4 ', 'gone', 7] })
    assert.deepEqual(JSON.parse(picked.shownModelIdsJson), ['deepseek-v4'], 'only ids the connection has are kept')
    await assert.rejects(admin.createAgentConnection('owner', { providerType: 'deepseek', name: 'DS 3', apiKey: 'k', shownModelIds: 'deepseek-v4' }), /shown models/)
})

test('saving keeps the shown list to the connection\'s models and prunes bindings of removed models', async () => {
    const existing = {
        id: 'c1', ownerId: 'owner', providerType: 'custom', name: 'Relay', baseUrl: 'https://relay.example/v1', upstreamFormat: 'openai-completions', encryptedApiKey: 'enc:k',
        modelsJson: JSON.stringify({ models: [definition('m1'), definition('m2'), definition('m3')], overrides: [] }),
        shownModelIdsJson: '["m1",{"id":"m2","api":"openai-completions"},"m3"]',
        createdAt: new Date(0), updatedAt: new Date(0),
    }
    const { admin, state } = setup({ connections: [existing] })
    assert.deepEqual(admin.serializeAgentConnection(existing).shownModelIds, ['m1', 'm3'], 'only string elements are read')

    const base = { providerType: 'custom', name: 'Relay', baseUrl: 'https://relay.example/v1', api: 'openai-completions' }
    const kept = await admin.updateAgentConnection(existing, { ...base, models: { models: [definition('m1'), definition('m2'), definition('m3')] } })
    assert.deepEqual(JSON.parse(kept.shownModelIdsJson), ['m1', 'm3'], 'without shownModelIds the stored list stays')
    assert.deepEqual(state.pruned, [], 'nothing removed, nothing pruned')
    assert.deepEqual(state.purposesCleared, [])

    const before = existing.modelsJson
    const updated = await admin.updateAgentConnection(existing, { ...base, models: { models: [definition('m3'), definition('m4')] }, shownModelIds: ['m4', 'm1'] })
    assert.deepEqual(JSON.parse(updated.shownModelIdsJson), ['m4'])
    assert.deepEqual(state.pruned, [{ ownerId: 'owner', connectionId: 'c1', modelIds: ['m1', 'm2'], stored: true, storedModelsJson: before }])
    assert.deepEqual(state.purposesCleared, [{ connectionId: 'c1', modelId: { in: ['m1', 'm2'] } }], 'a purpose lets go of a removed model')
})

test('hiding a built-in catalog model keeps its bindings; removing an added model prunes them', async () => {
    const existing = {
        id: 'go', ownerId: 'owner', providerType: 'opencode-go', name: 'Go', encryptedApiKey: 'enc:k',
        modelsJson: JSON.stringify({ models: [definition('kimi-k3', { api: 'anthropic-messages' })], overrides: [] }),
        shownModelIdsJson: '["glm-5","kimi-k3"]', createdAt: new Date(0), updatedAt: new Date(0),
    }
    const { admin, state } = setup({ connections: [existing] })
    const hidden = await admin.updateAgentConnection(existing, { name: 'Go', models: JSON.parse(existing.modelsJson), shownModelIds: ['kimi-k3'] })
    assert.deepEqual(JSON.parse(hidden.shownModelIdsJson), ['kimi-k3'])
    assert.deepEqual(state.pruned, [])
    await admin.updateAgentConnection(existing, { name: 'Go', models: { models: [] }, shownModelIds: ['glm-5', 'kimi-k3'] })
    assert.deepEqual(JSON.parse(existing.shownModelIdsJson), ['glm-5'], 'catalog models stay on the connection')
    assert.deepEqual(state.pruned.map((item) => item.modelIds), [['kimi-k3']])
})

test('deleting a connection moves its sessions to their category\'s new-session default', async () => {
    const doomed = { id: 'old', ownerId: 'owner', providerType: 'chatgpt' }
    const other = { id: 'next', ownerId: 'owner', providerType: 'deepseek' }
    const sessions = [
        { id: 's1', category: 'general', connectionId: 'old', modelId: 'gpt', reasoningEffort: 'medium' },
        { id: 's2', category: 'general', connectionId: 'next' },
        { id: 's5', category: 'chapter_continuation', connectionId: 'old', modelId: 'gpt', reasoningEffort: 'low' },
    ]
    const { admin, state } = setup({ connections: [doomed, other], sessions })
    await admin.deleteAgentConnection(doomed)
    assert.deepEqual(state.connections.map((item) => item.id), ['next'])
    assert.deepEqual(state.pruned, [{ ownerId: 'owner', connectionId: 'old', stored: true, storedModelsJson: null }], 'every model of the connection leaves prompts and sets before it is deleted')
    assert.deepEqual(state.forgotten, ['old'])
    assert.deepEqual(state.sessions[0], { id: 's1', category: 'general', connectionId: 'next', modelId: 'deepseek-v4', reasoningEffort: 'high' })
    assert.deepEqual(state.sessions[1], { id: 's2', category: 'general', connectionId: 'next' })
    assert.deepEqual(state.sessions[2], { id: 's5', category: 'chapter_continuation', connectionId: 'next', modelId: 'deepseek-v4-flash', reasoningEffort: 'high' })
    assert.deepEqual(state.released, ['s1', 's5'])

    const last = setup({ connections: [other], sessions: [{ id: 's3', category: 'general', connectionId: 'next', modelId: 'x' }] })
    await last.admin.deleteAgentConnection(other)
    assert.deepEqual(last.state.sessions[0], { id: 's3', category: 'general', connectionId: null, modelId: 'x' }, 'with no connection left the session keeps its history and waits for a model')

    const busy = setup({ connections: [doomed], sessions: [{ id: 's4', connectionId: 'old' }], running: ['s4'] })
    await assert.rejects(busy.admin.deleteAgentConnection(doomed), /Stop the running conversations/)
    assert.equal(busy.state.connections.length, 1)
})

test('a picked model must be offered by a ready connection; the level is narrowed', async () => {
    const groups = [
        { connectionId: 'a', name: 'A', ready: true, models: [{ id: 'm', name: 'M', thinkingLevels: ['low', 'high'], shown: true }, { id: 'h', name: 'H', thinkingLevels: ['off'], shown: false }] },
        { connectionId: 'b', name: 'B', ready: false, models: [] },
    ]
    const { admin } = setup({ groups })
    assert.deepEqual(await admin.checkAgentModelChoice('owner', 'a', 'm', 'max'), { connectionId: 'a', modelId: 'm', thinkingLevel: 'high' })
    assert.deepEqual(await admin.checkAgentModelChoice('owner', 'a', 'h', 'high'), { connectionId: 'a', modelId: 'h', thinkingLevel: 'off' }, 'a session may pick a hidden model')
    await assert.rejects(admin.checkAgentModelChoice('owner', 'a', 'h', 'high', { requireShown: true }), /"H" is hidden/)
    await assert.rejects(admin.checkAgentModelChoice('owner', 'b', 'm', 'high'), /Sign in or add an API key/)
    await assert.rejects(admin.checkAgentModelChoice('owner', 'a', 'other', 'high'), /not available/)
    await assert.rejects(admin.checkAgentModelChoice('owner', 'a', 'm', 'ultra'), /thinking level/)
})

test('each session category keeps its own new-session default; chapter categories can go back to following general', async () => {
    const groups = [{ connectionId: 'a', name: 'A', ready: true, models: [{ id: 'm', name: 'M', thinkingLevels: ['low', 'high'], shown: true }, { id: 'h', name: 'H', thinkingLevels: ['off'], shown: false }] }]
    const { admin, state } = setup({ groups })
    await admin.setAgentDefaultModel('owner', { category: 'general', choice: { connectionId: 'a', modelId: 'm', thinkingLevel: 'low' } })
    assert.deepEqual(state.defaults.general, { ownerId: 'owner', category: 'general', connectionId: 'a', modelId: 'm', thinkingLevel: 'low' })
    const chapter = await admin.setAgentDefaultModel('owner', { category: 'chapter_operation', choice: { connectionId: 'a', modelId: 'm', thinkingLevel: 'max' } })
    assert.equal(chapter.chapter_operation.thinkingLevel, 'high', 'the level is narrowed')
    await admin.setAgentDefaultModel('owner', { category: 'chapter_operation', choice: { connectionId: 'a', modelId: 'm', thinkingLevel: 'low' } })
    assert.equal(state.defaults.chapter_operation.thinkingLevel, 'low', 'setting it again updates the row')

    assert.equal((await admin.setAgentDefaultModel('owner', { category: 'chapter_operation', choice: null })).chapter_operation, null)
    await assert.rejects(admin.setAgentDefaultModel('owner', { category: 'general', choice: null }), /Choose a model/)
    await assert.rejects(admin.setAgentDefaultModel('owner', { category: 'other', choice: null }), /Unknown session category/)
    await assert.rejects(admin.setAgentDefaultModel('owner', { category: 'chapter_continuation', choice: { connectionId: 'a', modelId: 'gone', thinkingLevel: 'low' } }), /not available/)
    await assert.rejects(admin.setAgentDefaultModel('owner', { category: 'chapter_continuation', choice: { connectionId: 'a', modelId: 'h', thinkingLevel: 'off' } }), /Settings > Connections/, 'a hidden default would never be used')
    assert.equal(state.defaults.chapter_continuation, undefined)
})

test('upstream model lists read OpenCode limits, image input and reasoning efforts', async (t) => {
    const { admin } = setup()
    const requests = []
    const originalFetch = global.fetch
    t.after(() => { global.fetch = originalFetch })
    global.fetch = async (url, init) => {
        requests.push({ url, headers: init.headers })
        return new Response(JSON.stringify({ data: [
            { id: 'kimi-k3', name: 'Kimi K3', type: 'chat', limit: { context: 262144, output: 65536 }, modalities: { input: ['text', 'image/png'] }, capabilities: { reasoning: { supported: true, effort: ['low', 'high', 'max'] } } },
            { id: 'plain' },
            { id: 'speech-2', type: 'audio' },
            { id: 'bge-m3', type: 'embedding' },
        ] }))
    }
    const models = await admin.fetchUpstreamModels('owner', { providerType: 'opencode-go', apiKey: 'k' })
    assert.equal(requests[0].url, 'https://opencode.ai/inference/go/v1/models')
    assert.equal(requests[0].headers.Authorization, 'Bearer k')
    assert.deepEqual(models, [
        { id: 'bge-m3', name: 'bge-m3', contextWindow: null, maxTokens: null, thinkingLevels: null, imageInput: null },
        { id: 'kimi-k3', name: 'Kimi K3', contextWindow: 262144, maxTokens: 65536, thinkingLevels: ['low', 'high', 'max'], imageInput: true },
        { id: 'plain', name: 'plain', contextWindow: null, maxTokens: null, thinkingLevels: null, imageInput: null },
    ], 'a model that does no chat is listed only when its id says it is an embedding, reranker or image model')
    await assert.rejects(admin.fetchUpstreamModels('owner', { providerType: 'chatgpt' }), /Pi's model list/)
    await assert.rejects(admin.fetchUpstreamModels('owner', { providerType: 'deepseek' }), /API key/)
})

test('what a custom endpoint does not report comes from Pi\'s catalog', async (t) => {
    const piCatalog = {
        'gpt-5.6-sol': { id: 'gpt-5.6-sol', contextWindow: 272000, maxTokens: 128000, input: ['text', 'image'], reasoning: true },
        'kimi-k3': { id: 'kimi-k3', contextWindow: 1000000, maxTokens: 64000, input: ['text'], reasoning: true },
    }
    const { admin, state } = setup({ piCatalog })
    const originalFetch = global.fetch
    t.after(() => { global.fetch = originalFetch })
    global.fetch = async () => new Response(JSON.stringify({ data: [
        { id: 'gpt-5.6-sol', object: 'model' },
        { id: 'kimi-k3', limit: { context: 262144 } },
        { id: 'codex-auto-review', object: 'model' },
    ] }))
    const models = await admin.fetchUpstreamModels('owner', { providerType: 'custom', apiKey: 'k', baseUrl: 'https://relay.example/v1', api: 'openai-responses' })
    assert.deepEqual(models, [
        { id: 'codex-auto-review', name: 'codex-auto-review', contextWindow: null, maxTokens: null, thinkingLevels: null, imageInput: null },
        { id: 'gpt-5.6-sol', name: 'gpt-5.6-sol', contextWindow: 272000, maxTokens: 128000, thinkingLevels: ['low', 'medium', 'high'], imageInput: true },
        { id: 'kimi-k3', name: 'kimi-k3', contextWindow: 262144, maxTokens: 64000, thinkingLevels: ['low', 'medium', 'high'], imageInput: false },
    ], 'the service\'s own numbers win; unknown models keep their gaps')
    assert.deepEqual(state.lookups[0], ['gpt-5.6-sol', 'openai-responses'], 'the lookup prefers the connection\'s protocol')
})
