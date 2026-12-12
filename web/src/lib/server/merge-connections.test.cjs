/* eslint-disable @typescript-eslint/no-require-imports */
// The connection merge: migration 20261206220000_merge_connections run on databases built from the real
// migrations, then the finish step of scripts/merge-connections.cjs.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { createJiti } = require('jiti')

const {
    completeConnectionModels,
    createPiCatalog,
    decryptApiKey,
    finishConnectionMerge,
    getModelThinkingLevels,
} = require('../../../scripts/merge-connections.cjs')
const { createLoader } = require('./agent/tools/test-harness.cjs')
const { BEFORE_MERGE, MERGE, columnNames, dump, encryptApiKey, insert, migrate, openDatabase, tableNames } = require('./migration-test-db.cjs')

const { normalizeAgentConnectionModels, parseShownModelIds } = createJiti(__filename)('../agent-models.ts')

// The finish step reads the secret from the environment first; these tests use a data directory.
delete process.env.AI_CREDENTIALS_SECRET

const EMPTY_MODELS = '{"models":[],"overrides":[]}'
const GO_OPENAI = 'https://opencode.ai/inference/go/openai/v1'
const GO_GOOGLE = 'https://opencode.ai/inference/go/google/v1beta'

// ---------------------------------------------------------------------------
// Fixtures: the tables as they are before the merge.

function piModel(id, api, extra = {}) {
    return { id, name: id, api, contextWindow: 200_000, maxTokens: 32_000, input: ['text'], reasoning: false, ...extra }
}

function provider(id, models) {
    return { id, getModels: () => models }
}

const CATALOG = createPiCatalog([
    provider('openai', [piModel('gpt-x', 'openai-responses', { contextWindow: 400_000, maxTokens: 128_000, input: ['text', 'image'], reasoning: true, thinkingLevelMap: { minimal: null, xhigh: 'xhigh' } })]),
    provider('opencode-go', [piModel('glm-5.3', 'openai-completions', { reasoning: true }), piModel('grok-4.7', 'openai-responses')]),
    provider('google', [piModel('gemini-x', 'google-generative-ai', { contextWindow: 1_048_576, maxTokens: 65_536, input: ['text', 'image'], reasoning: true })]),
])

function definition(id, name, api, extra = {}) {
    return {
        id, name, api,
        contextWindow: 128_000, maxTokens: null, thinkingLevels: ['off', 'low', 'medium', 'high'], imageInput: false,
        compactionReserveTokens: null, compactionKeepRecentTokens: null,
        ...extra,
    }
}

function beforeMerge() {
    return migrate(openDatabase(), BEFORE_MERGE)
}

function addUser(db, id) {
    insert(db, 'User', { id, username: id, email: `${id}@example.com`, password: 'x' })
}

function addNovel(db, id, ownerId, extra = {}) {
    insert(db, 'Novel', { id, title: id, ownerId, createdAt: 1, updatedAt: 1, ...extra })
}

function addAi(db, { id, ownerId = 'u1', name = id, providerType = 'openai-chat', baseUrl = 'https://api.example.com/v1', key = `enc-${id}`, createdAt = 1 }) {
    insert(db, 'AiConnection', { id, ownerId, name, providerType, baseUrl, encryptedApiKey: key, createdAt, updatedAt: createdAt })
}

/** A model group; `models` are [connectionId, modelId] in assignment order, or full assignment rows. */
function addGroup(db, { id, ownerId = 'u1', name = id, sortOrder = 0, createdAt = 1, modelTypesJson = null, models = [] }) {
    insert(db, 'AiModelGroup', { id, ownerId, name, sortOrder, createdAt, updatedAt: createdAt, modelTypesJson })
    models.forEach((model, index) => {
        const [connectionId, modelId, extra] = Array.isArray(model) ? model : [model.connectionId, model.modelId, model]
        insert(db, 'AiModelAssignment', {
            id: `${id}-a${index}`, groupId: id, connectionId, modelId, ownerId, sortOrder: index, createdAt: 1, updatedAt: 1,
            ...(extra && !Array.isArray(model) ? { sortOrder: extra.sortOrder ?? index, createdAt: extra.createdAt ?? 1 } : {}),
        })
    })
}

function addAgent(db, { id, ownerId = 'u1', name = id, providerType, upstreamFormat = null, baseUrl = null, key = null, modelsJson = EMPTY_MODELS, createdAt = 1 }) {
    insert(db, 'AgentConnection', { id, ownerId, name, providerType, upstreamFormat, baseUrl, encryptedApiKey: key, modelsJson, createdAt, updatedAt: createdAt })
}

function addPrompt(db, id, modelGroupIdsJson, ownerId = 'u1') {
    insert(db, 'Prompt', { id, name: id, category: 'chat', ownerId, modelGroupIdsJson, updatedAt: 1 })
}

function connection(db, id) {
    const row = db.prepare('SELECT * FROM AgentConnection WHERE id = ?').get(id)
    if (!row) return row
    return { ...row, models: JSON.parse(row.modelsJson), shown: JSON.parse(row.shownModelIdsJson) }
}

function merge(db) {
    migrate(db, MERGE)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    return db
}

function refs(json) {
    return JSON.parse(json).map((ref) => `${ref.connectionId}/${ref.modelId}`)
}

/** Every connection's models and shown ids are exactly what the app reads back. */
function assertAppShapes(db) {
    for (const row of db.prepare('SELECT id, modelsJson, shownModelIdsJson FROM AgentConnection').all()) {
        assert.equal(JSON.stringify(normalizeAgentConnectionModels(JSON.parse(row.modelsJson))), row.modelsJson, `models of ${row.id}`)
        assert.deepEqual(parseShownModelIds(row.shownModelIdsJson), JSON.parse(row.shownModelIdsJson), `shown models of ${row.id}`)
    }
}

async function finishTwice(db, options) {
    const first = await finishConnectionMerge(db, options)
    const after = dump(db)
    assert.equal(await finishConnectionMerge(db, options), null)
    assert.deepEqual(dump(db), after)
    return first
}

// ---------------------------------------------------------------------------

test('AI connections become custom connections; existing connections keep their models', async () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addNovel(db, 'n1', 'u1')
    const deepseekModels = JSON.stringify({ models: [], overrides: [{ id: 'deepseek-v4', contextWindow: 500_000, maxTokens: null, compactionReserveTokens: null, compactionKeepRecentTokens: null }] })
    const ownModels = JSON.stringify({ models: [definition('own-model', 'Own', null)], overrides: [] })
    addAgent(db, { id: 'a-ds', name: 'DeepSeek', providerType: 'deepseek', key: 'enc-ds', modelsJson: deepseekModels })
    addAgent(db, { id: 'a-cu', name: 'Own', providerType: 'custom', upstreamFormat: 'openai-responses', baseUrl: 'https://own.example.com/v1', key: 'enc-own', modelsJson: ownModels })
    insert(db, 'AgentDefaultModel', { id: 'd1', ownerId: 'u1', category: 'general', connectionId: 'a-ds', modelId: 'deepseek-v4', thinkingLevel: 'high', updatedAt: 1 })
    insert(db, 'AgentDefaultModel', { id: 'd2', ownerId: 'u1', category: 'scene_continuation', connectionId: 'a-ds', modelId: 'deepseek-flash', thinkingLevel: 'high', updatedAt: 1 })
    insert(db, 'AgentDefaultModel', { id: 'd3', ownerId: 'u1', category: 'scene_operation', connectionId: 'a-cu', modelId: 'own-model', thinkingLevel: 'off', updatedAt: 1 })
    insert(db, 'AgentSession', { id: 's1', category: 'general', modelId: 'deepseek-v4-pro', connectionId: 'a-ds', novelId: 'n1', ownerId: 'u1', createdAt: 5, updatedAt: 5 })
    insert(db, 'AgentSession', { id: 's2', category: 'general', modelId: 'deepseek-v4', connectionId: 'a-ds', novelId: 'n1', ownerId: 'u1', createdAt: 3, updatedAt: 3 })
    addAi(db, { id: 'ai-x', name: 'Example', baseUrl: ' https://api.example.com/v1/ ', createdAt: 10 })
    addAi(db, { id: 'ai-g', name: 'Gemini', providerType: 'gemini', baseUrl: '' })
    addAi(db, { id: 'ai-none', name: 'Unused', baseUrl: null })
    addGroup(db, { id: 'gW', name: 'Writer', models: [['ai-x', 'gpt-x']] })
    addGroup(db, { id: 'gG', name: 'Gem', sortOrder: 1, models: [['ai-g', 'gemini-pro']] })
    merge(db)

    assert.equal(connection(db, 'a-ds').modelsJson, deepseekModels)
    assert.equal(connection(db, 'a-cu').modelsJson, ownModels)
    assert.deepEqual(connection(db, 'a-ds').shown, ['deepseek-v4', 'deepseek-flash', 'deepseek-v4-pro'])
    assert.deepEqual(connection(db, 'a-cu').shown, ['own-model'])

    const example = connection(db, 'ai-x')
    assert.deepEqual(
        { name: example.name, providerType: example.providerType, upstreamFormat: example.upstreamFormat, baseUrl: example.baseUrl, key: example.encryptedApiKey, authStatus: example.authStatus, createdAt: example.createdAt },
        { name: 'Example', providerType: 'custom', upstreamFormat: 'openai-completions', baseUrl: 'https://api.example.com/v1', key: 'enc-ai-x', authStatus: 'authenticated', createdAt: 10 },
    )
    assert.deepEqual(example.models, { models: [{ id: 'gpt-x', name: 'Writer' }], overrides: [] })
    assert.deepEqual(example.shown, ['gpt-x'])
    const gemini = connection(db, 'ai-g')
    assert.equal(gemini.upstreamFormat, 'google-generative-ai')
    assert.equal(gemini.baseUrl, 'https://generativelanguage.googleapis.com/v1beta')
    const unused = connection(db, 'ai-none')
    assert.equal(unused.baseUrl, 'https://api.openai.com/v1')
    assert.equal(unused.modelsJson, EMPTY_MODELS)
    assert.deepEqual(unused.shown, [])

    const tables = tableNames(db)
    for (const table of ['AiConnection', 'AiModelGroup', 'AiModelAssignment', 'GptImageConnection']) assert.ok(!tables.includes(table), table)
    assert.deepEqual(tables.filter((table) => table.startsWith('_merge')), [])
    assert.ok(!columnNames(db, 'Novel').includes('retrievalEmbeddingGroupId'))

    const untouched = db.prepare("SELECT id, updatedAt FROM AgentConnection WHERE id IN ('a-ds', 'a-cu') ORDER BY id").all()
    assert.match(await finishTwice(db, { catalog: CATALOG }), /completed the models of 2 connection/)
    assert.deepEqual(connection(db, 'ai-x').models.models, [definition('gpt-x', 'Writer', null, {
        contextWindow: 400_000, maxTokens: 128_000, thinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh'], imageInput: true,
    })])
    assert.deepEqual(connection(db, 'ai-g').models.models, [definition('gemini-pro', 'Gem', null)])
    assert.deepEqual(db.prepare("SELECT id, updatedAt FROM AgentConnection WHERE id IN ('a-ds', 'a-cu') ORDER BY id").all(), untouched)
    assertAppShapes(db)
})

test('a group becomes its first model; empty groups are dropped and a model listed twice stays once', () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addUser(db, 'u2')
    addNovel(db, 'n1', 'u1')
    addAi(db, { id: 'ai-x', name: 'Example' })
    addAi(db, { id: 'ai-u2', ownerId: 'u2', name: 'Theirs' })
    addGroup(db, { id: 'gA', name: 'Alpha', models: [
        { connectionId: 'ai-x', modelId: 'fallback', sortOrder: 1, createdAt: 1 },
        { connectionId: 'ai-x', modelId: 'primary', sortOrder: 0, createdAt: 2 },
    ] })
    addGroup(db, { id: 'gB', name: 'Beta', sortOrder: 1, models: [['ai-x', 'primary']] })
    addGroup(db, { id: 'gEmpty', name: 'Empty', sortOrder: 2 })
    addGroup(db, { id: 'gBlank', name: 'Blank', sortOrder: 3, models: [['ai-x', '   ']] })
    addGroup(db, { id: 'gC', name: '  ', sortOrder: 4, models: [['ai-x', ' second ']] })
    addGroup(db, { id: 'gForeign', name: 'Foreign', sortOrder: 5, models: [['ai-u2', 'their-model']] })
    addPrompt(db, 'p1', '["gB","gEmpty","gC","gA","gForeign",7]')
    addPrompt(db, 'p2', '[]')
    addPrompt(db, 'p3', 'not json')
    addPrompt(db, 'p4', '["gEmpty"]')
    insert(db, 'AiModelSet', { id: 'set1', name: 'Set', ownerId: 'u1', settingsJson: '{"temperature":1}', updatedAt: 1 })
    for (const [id, groupId, sortOrder] of [['m1', 'gEmpty', 0], ['m2', 'gB', 1], ['m3', 'gA', 2], ['m4', 'gC', 3]]) {
        insert(db, 'AiModelSetMember', { id, setId: 'set1', groupId, sortOrder, ownerId: 'u1', updatedAt: 1 })
    }
    for (const [id, selectedGroupId] of [['e1', 'gB'], ['e2', 'gEmpty'], ['e3', null], ['e4', 'gone']]) {
        insert(db, 'EditorChatConversation', { id, selectedGroupId, novelId: 'n1', ownerId: 'u1', updatedAt: 1 })
    }
    merge(db)

    assert.deepEqual(connection(db, 'ai-x').models.models, [{ id: 'primary', name: 'Alpha' }, { id: 'second', name: 'second' }])
    assert.deepEqual(connection(db, 'ai-x').shown, ['primary', 'second'])
    assert.deepEqual(connection(db, 'ai-u2').models.models, [])
    const prompts = Object.fromEntries(db.prepare('SELECT id, modelRefsJson FROM Prompt').all().map((row) => [row.id, row.modelRefsJson]))
    assert.deepEqual(refs(prompts.p1), ['ai-x/primary', 'ai-x/second'])
    assert.deepEqual([prompts.p2, prompts.p3, prompts.p4], ['[]', '[]', '[]'])
    assert.ok(!columnNames(db, 'Prompt').includes('modelGroupIdsJson'))
    assert.deepEqual(db.prepare('SELECT id, connectionId, modelId, sortOrder FROM AiModelSetMember ORDER BY sortOrder').all(), [
        { id: 'm2', connectionId: 'ai-x', modelId: 'primary', sortOrder: 0 },
        { id: 'm4', connectionId: 'ai-x', modelId: 'second', sortOrder: 1 },
    ])
    assert.ok(!columnNames(db, 'AiModelSet').includes('settingsJson'))
    assert.deepEqual(db.prepare('SELECT id, selectedConnectionId, selectedModelId FROM EditorChatConversation ORDER BY id').all(), [
        { id: 'e1', selectedConnectionId: 'ai-x', selectedModelId: 'primary' },
        { id: 'e2', selectedConnectionId: null, selectedModelId: null },
        { id: 'e3', selectedConnectionId: null, selectedModelId: null },
        { id: 'e4', selectedConnectionId: null, selectedModelId: null },
    ])
})

test('embedding and reranker groups are told apart by manual type, by novel use, then by model id', () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addAi(db, { id: 'ai-x', name: 'Example' })
    addNovel(db, 'n1', 'u1', { retrievalEmbeddingGroupId: 'gNovelEmbed', retrievalRerankerGroupId: 'gNovelRerank' })
    const groups = [
        ['gManualEmbed', '{"embedding":true,"vision":false}', 'plain-a'],
        ['gManualRerank', '{"reranker":true,"embedding":true}', 'plain-b'],
        ['gManualChat', '{"embedding":false,"reranker":false}', 'text-embedding-chatty'],
        ['gNovelEmbed', null, 'plain-c'],
        ['gNovelRerank', null, 'plain-d'],
        ['gRerank', null, 'BAAI/bge-reranker-v2-m3'],
        ['gEmbed', null, 'text-embedding-3-large'],
        ['gBge', null, 'BAAI/bge-m3'],
        ['gGte', null, 'thenlper/gte-large'],
        ['gE5', null, 'intfloat/e5-large-v2'],
        ['gBadTypes', 'not json', 'my-embedding'],
        ['gChat', null, 'gpt-x'],
    ]
    groups.forEach(([id, modelTypesJson, modelId], sortOrder) => addGroup(db, { id, sortOrder, modelTypesJson, models: [['ai-x', modelId]] }))
    addPrompt(db, 'p1', JSON.stringify(groups.map(([id]) => id)))
    merge(db)

    assert.deepEqual(connection(db, 'ai-x').models.models.map((model) => model.id), ['text-embedding-chatty', 'gpt-x'])
    assert.deepEqual(refs(db.prepare("SELECT modelRefsJson FROM Prompt WHERE id = 'p1'").get().modelRefsJson), ['ai-x/text-embedding-chatty', 'ai-x/gpt-x'])
})

test('a taken name gets " (AI)", then the id\'s last four characters; names are per user', () => {
    const db = beforeMerge()
    for (const id of ['u1', 'u2', 'u3']) addUser(db, id)
    const image = (id, ownerId) => insert(db, 'GptImageConnection', { id, ownerId, baseUrl: 'https://img.example.com/v1', encryptedApiKey: 'enc', modelId: 'gpt-image-2', updatedAt: 1 })
    // u1: names taken by agent connections; an AI connection called "GPT Image" goes before the GPT Image connection.
    for (const name of ['Shared', 'Clash', 'Clash (AI)']) addAgent(db, { id: `a1-${name}`, name, providerType: 'deepseek' })
    addAi(db, { id: 'ai-shared', name: 'Shared' })
    addAi(db, { id: 'ai-clash-1234', name: 'Clash' })
    addAi(db, { id: 'ai-image', name: 'GPT Image' })
    image('img-1', 'u1')
    // u2: the same names are free for another user, but "GPT Image" and "GPT Image (AI)" are taken.
    for (const name of ['GPT Image', 'GPT Image (AI)']) addAgent(db, { id: `a2-${name}`, ownerId: 'u2', name, providerType: 'deepseek' })
    addAi(db, { id: 'ai-u2', ownerId: 'u2', name: 'Shared' })
    image('img-2-abcd', 'u2')
    // u3: "GPT Image (AI)" is taken by another new connection.
    addAi(db, { id: 'ai-u3-a', ownerId: 'u3', name: 'GPT Image' })
    addAi(db, { id: 'ai-u3-b', ownerId: 'u3', name: 'GPT Image (AI)' })
    image('img-3-wxyz', 'u3')
    merge(db)

    const names = Object.fromEntries(db.prepare('SELECT id, name FROM AgentConnection').all().map((row) => [row.id, row.name]))
    assert.deepEqual(
        ['ai-shared', 'ai-clash-1234', 'ai-image', 'img-1', 'ai-u2', 'img-2-abcd', 'ai-u3-a', 'ai-u3-b', 'img-3-wxyz'].map((id) => names[id]),
        ['Shared (AI)', 'Clash (AI 1234)', 'GPT Image', 'GPT Image (AI)', 'Shared', 'GPT Image (AI abcd)', 'GPT Image', 'GPT Image (AI)', 'GPT Image (AI wxyz)'],
    )
})

test('models on OpenCode Go go to the user\'s OpenCode Go connection, or to a new one', async () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addUser(db, 'u2')
    addNovel(db, 'n1', 'u1', { retrievalEmbeddingEnabled: true, retrievalEmbeddingGroupId: 'gGoEmbed' })
    addAgent(db, { id: 'go-later', name: 'Later Go', providerType: 'opencode-go', createdAt: 9 })
    addAgent(db, { id: 'go-1', name: 'OpenCode', providerType: 'opencode-go', key: 'enc-go', createdAt: 5 })
    insert(db, 'AgentDefaultModel', { id: 'd1', ownerId: 'u1', category: 'general', connectionId: 'go-1', modelId: 'kimi-k3', thinkingLevel: 'high', updatedAt: 1 })
    addAi(db, { id: 'ai-go-chat', name: 'Go chat', baseUrl: `${GO_OPENAI}/` })
    addAi(db, { id: 'ai-go-gem', name: 'Go gem', providerType: 'gemini', baseUrl: GO_GOOGLE })
    addGroup(db, { id: 'gGlm', name: 'GLM', models: [['ai-go-chat', 'glm-5.3']] })
    addGroup(db, { id: 'gMystery', name: 'Mystery', sortOrder: 1, models: [['ai-go-chat', 'mystery-model']] })
    addGroup(db, { id: 'gGem', name: 'Gem', sortOrder: 2, models: [['ai-go-gem', 'gemini-x']] })
    addGroup(db, { id: 'gGoEmbed', name: 'Go embed', sortOrder: 3, models: [['ai-go-chat', 'text-embedding-go']] })
    addPrompt(db, 'p1', '["gGem","gGlm"]')

    addAi(db, { id: 'ai-go-a', ownerId: 'u2', name: 'Go A', baseUrl: GO_OPENAI, createdAt: 1 })
    addAi(db, { id: 'ai-go-b', ownerId: 'u2', name: 'Go B', baseUrl: GO_OPENAI, createdAt: 2 })
    addGroup(db, { id: 'gU2a', ownerId: 'u2', models: [['ai-go-a', 'glm-5.3']] })
    addGroup(db, { id: 'gU2b', ownerId: 'u2', sortOrder: 1, models: [['ai-go-b', 'grok-4.7']] })
    addPrompt(db, 'p2', '["gU2b"]', 'u2')
    merge(db)

    const ids = db.prepare('SELECT id FROM AgentConnection ORDER BY id').all().map((row) => row.id)
    assert.deepEqual(ids, ['ai-go-a', 'go-1', 'go-later'])
    assert.equal(connection(db, 'go-1').modelsJson, EMPTY_MODELS)
    assert.deepEqual(connection(db, 'go-1').shown, [
        'kimi-k3',
        { id: 'glm-5.3', api: 'openai-completions', name: 'GLM' },
        { id: 'mystery-model', api: 'openai-completions', name: 'Mystery' },
        { id: 'gemini-x', api: 'google-generative-ai', name: 'Gem' },
    ])
    assert.deepEqual(connection(db, 'go-later').shown, [])
    assert.deepEqual(refs(db.prepare("SELECT modelRefsJson FROM Prompt WHERE id = 'p1'").get().modelRefsJson), ['go-1/gemini-x', 'go-1/glm-5.3'])
    // OpenCode Go cannot serve embeddings: no purpose.
    assert.deepEqual(db.prepare('SELECT * FROM ModelPurpose').all(), [])

    const created = connection(db, 'ai-go-a')
    assert.deepEqual(
        { name: created.name, providerType: created.providerType, upstreamFormat: created.upstreamFormat, baseUrl: created.baseUrl, key: created.encryptedApiKey, modelsJson: created.modelsJson },
        { name: 'Go A', providerType: 'opencode-go', upstreamFormat: null, baseUrl: null, key: 'enc-ai-go-a', modelsJson: EMPTY_MODELS },
    )
    assert.deepEqual(created.shown.map((entry) => entry.id), ['glm-5.3', 'grok-4.7'])
    assert.deepEqual(refs(db.prepare("SELECT modelRefsJson FROM Prompt WHERE id = 'p2'").get().modelRefsJson), ['ai-go-a/grok-4.7'])

    await finishTwice(db, { catalog: CATALOG })
    assert.deepEqual(connection(db, 'go-1').shown, ['kimi-k3', 'glm-5.3', 'mystery-model', 'gemini-x'])
    assert.deepEqual(connection(db, 'go-1').models.models, [
        definition('mystery-model', 'Mystery', 'openai-completions'),
        definition('gemini-x', 'Gem', 'google-generative-ai', { contextWindow: 1_048_576, maxTokens: 65_536, thinkingLevels: ['off', 'minimal', 'low', 'medium', 'high'], imageInput: true }),
    ])
    assert.equal(connection(db, 'ai-go-a').modelsJson, EMPTY_MODELS)
    assert.deepEqual(connection(db, 'ai-go-a').shown, ['glm-5.3', 'grok-4.7'])
    assertAppShapes(db)
})

test('chat selections and prompt snapshots of chats and continuation drafts get model references', () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addUser(db, 'u2')
    addNovel(db, 'n1', 'u1')
    addNovel(db, 'n2', 'u2')
    addAi(db, { id: 'ai-x', name: 'Example' })
    addGroup(db, { id: 'gA', name: 'A', models: [['ai-x', 'model-a']] })
    addGroup(db, { id: 'gB', name: 'B', sortOrder: 1, models: [['ai-x', 'model-b']] })
    addGroup(db, { id: 'gEmb', name: 'Emb', sortOrder: 2, models: [['ai-x', 'text-embedding-3']] })
    const snapshot = {
        promptId: 'p1',
        name: '名字 "quoted"',
        modelGroupIds: ['gB', 'gEmb', 'gA', 'gB', 3],
        messages: [{ role: 'user', content: 'hi\nthere' }],
        chatContext: {
            mode: 'x',
            components: [
                { promptId: 'c1', modelGroupIds: ['gA', 'missing'] },
                { promptId: 'c2', note: '无' },
                'text', 7, 1.5, null, true, false, [1, 'a'],
                { promptId: 'c3', modelGroupIds: [] },
            ],
        },
    }
    const chats = {
        e1: JSON.stringify(snapshot),
        e2: '{"promptId":"p2","name":"x"}',
        e3: null,
        e4: 'not json',
        e5: '{"chatContext":{"components":[{"modelGroupIds":["gA"]}]}}',
        e6: '{"modelGroupIds":["gA"],"chatContext":{"components":"not a list"}}',
    }
    for (const [id, promptSnapshotJson] of Object.entries(chats)) {
        insert(db, 'EditorChatConversation', { id, promptSnapshotJson, novelId: 'n1', ownerId: 'u1', updatedAt: 1 })
    }
    insert(db, 'EditorChatConversation', { id: 'e7', promptSnapshotJson: '{"modelGroupIds":["gA"]}', novelId: 'n2', ownerId: 'u2', updatedAt: 1 })
    insert(db, 'SceneContinuationDraft', { panelId: 'd1', novelId: 'n1', sceneId: 's', chapterId: 'c', promptSnapshotJson: '{"promptId":"p","modelGroupIds":["gEmb","gA"]}', updatedAt: 1 })
    insert(db, 'SceneContinuationDraft', { panelId: 'd2', novelId: 'n1', sceneId: 's', chapterId: 'c', promptSnapshotJson: null, updatedAt: 1 })
    insert(db, 'SceneContinuationDraft', { panelId: 'd3', novelId: 'n2', sceneId: 's', chapterId: 'c', promptSnapshotJson: '{"modelGroupIds":["gA"]}', updatedAt: 1 })
    merge(db)

    const ref = (modelId) => ({ connectionId: 'ai-x', modelId })
    const chat = Object.fromEntries(db.prepare('SELECT id, promptSnapshotJson FROM EditorChatConversation').all().map((row) => [row.id, row.promptSnapshotJson]))
    assert.deepEqual(JSON.parse(chat.e1), {
        promptId: 'p1',
        name: snapshot.name,
        messages: snapshot.messages,
        modelRefs: [ref('model-b'), ref('model-a')],
        chatContext: {
            mode: 'x',
            components: [
                { promptId: 'c1', modelRefs: [ref('model-a')] },
                { promptId: 'c2', note: '无' },
                'text', 7, 1.5, null, true, false, [1, 'a'],
                { promptId: 'c3', modelRefs: [] },
            ],
        },
    })
    assert.equal(chat.e2, chats.e2)
    assert.equal(chat.e3, null)
    assert.equal(chat.e4, 'not json')
    assert.deepEqual(JSON.parse(chat.e5), { chatContext: { components: [{ modelRefs: [ref('model-a')] }] } })
    assert.deepEqual(JSON.parse(chat.e6), { modelRefs: [ref('model-a')], chatContext: { components: 'not a list' } })
    // Another user's chat never reaches this user's groups.
    assert.deepEqual(JSON.parse(chat.e7), { modelRefs: [] })

    const drafts = Object.fromEntries(db.prepare('SELECT panelId, promptSnapshotJson FROM SceneContinuationDraft').all().map((row) => [row.panelId, row.promptSnapshotJson]))
    assert.deepEqual(JSON.parse(drafts.d1), { promptId: 'p', modelRefs: [ref('model-a')] })
    assert.equal(drafts.d2, null)
    assert.deepEqual(JSON.parse(drafts.d3), { modelRefs: [] })
})

test('each user\'s embedding and reranker purpose is the group most of their novels use', () => {
    const db = beforeMerge()
    for (const id of ['u1', 'u2', 'u3']) addUser(db, id)
    addAi(db, { id: 'ai-x', name: 'Example' })
    addAi(db, { id: 'ai-g', name: 'Gemini', providerType: 'gemini', baseUrl: 'https://gemini.example.com/v1beta' })
    addAi(db, { id: 'ai-y', ownerId: 'u2', name: 'Theirs' })
    addGroup(db, { id: 'gE1', models: [['ai-x', 'emb-1']] })
    addGroup(db, { id: 'gE2', models: [['ai-x', 'emb-2']] })
    addGroup(db, { id: 'gR1', models: [['ai-x', 'rr-1']] })
    addGroup(db, { id: 'gR2', models: [['ai-x', 'rr-2']] })
    addGroup(db, { id: 'gRg', models: [['ai-g', 'rr-gem']] })
    addGroup(db, { id: 'gE3', ownerId: 'u2', models: [['ai-y', 'emb-3']] })
    const novel = (id, ownerId, updatedAt, embeddingGroup, embeddingOn, rerankerGroup, rerankerOn) => addNovel(db, id, ownerId, {
        updatedAt,
        retrievalEmbeddingGroupId: embeddingGroup, retrievalEmbeddingEnabled: embeddingOn,
        retrievalRerankerGroupId: rerankerGroup, retrievalRerankerEnabled: rerankerOn,
        retrievalTopK: 7,
    })
    novel('n1', 'u1', 10, 'gE1', true, 'gR1', true)
    novel('n2', 'u1', 20, 'gE1', true, 'gR2', true)
    novel('n3', 'u1', 30, 'gE2', true, 'gRg', true)
    novel('n4', 'u1', 40, 'gE2', false, 'gR1', false)
    novel('n5', 'u1', 50, 'gE2', false, null, false)
    novel('n6', 'u2', 1, 'gE3', true, null, true)
    novel('n7', 'u3', 1, 'gE1', true, 'gR1', true)
    const before = Date.now()
    merge(db)

    const purposes = db.prepare('SELECT * FROM ModelPurpose ORDER BY ownerId, purpose').all()
    assert.deepEqual(purposes.map(({ ownerId, purpose, connectionId, modelId, maxInputTokens }) => ({ ownerId, purpose, connectionId, modelId, maxInputTokens })), [
        { ownerId: 'u1', purpose: 'embedding', connectionId: 'ai-x', modelId: 'emb-1', maxInputTokens: 32_000 },
        { ownerId: 'u1', purpose: 'reranker', connectionId: 'ai-x', modelId: 'rr-2', maxInputTokens: 32_000 },
        { ownerId: 'u2', purpose: 'embedding', connectionId: 'ai-y', modelId: 'emb-3', maxInputTokens: 32_000 },
    ])
    for (const purpose of purposes) {
        assert.match(purpose.id, /^[0-9a-f]{24}$/)
        assert.ok(purpose.updatedAt >= Math.floor(before / 1000) * 1000 && purpose.updatedAt <= Date.now())
    }
    assert.deepEqual(db.prepare("SELECT retrievalEmbeddingEnabled, retrievalRerankerEnabled, retrievalTopK FROM Novel WHERE id = 'n1'").get(), {
        retrievalEmbeddingEnabled: 1, retrievalRerankerEnabled: 1, retrievalTopK: 7,
    })
})

test('retrieval index rows keep their vectors when the group\'s first model made them', () => {
    const db = beforeMerge()
    addUser(db, 'u1')
    addUser(db, 'u2')
    addNovel(db, 'n1', 'u1')
    addAi(db, { id: 'ai-x', name: 'Example' })
    addAi(db, { id: 'ai-y', ownerId: 'u2', name: 'Theirs' })
    addGroup(db, { id: 'gE1', models: [['ai-x', 'emb-1'], ['ai-x', 'emb-fallback']] })
    addGroup(db, { id: 'gE2', ownerId: 'u2', models: [['ai-y', 'emb-other']] })
    insert(db, 'Chapter', { id: 'ch1', title: 'One', order: 0, novelId: 'n1', updatedAt: 1 })
    const scenes = [['sc1', 'gE1', 'emb-1'], ['sc2', 'gE1', null], ['sc3', 'gE1', 'emb-fallback'], ['sc4', null, null], ['sc5', 'gE2', 'emb-other'], ['sc6', 'gE1', ' emb-1 ']]
    for (const [sceneId, embeddingGroupId, embeddingModelId] of scenes) {
        insert(db, 'Scene', { id: sceneId, chapterId: 'ch1', updatedAt: 1 })
        insert(db, 'SceneRetrievalIndex', { sceneId, novelId: 'n1', contentHash: `h-${sceneId}`, embeddingJson: '[0.1,0.2]', embeddingHash: 'eh', embeddingDimensions: 2, embeddingGroupId, embeddingModelId, updatedAt: 1 })
    }
    insert(db, 'StoryRetrievalIndex', { id: 'st1', novelId: 'n1', sourceKind: 'ENTITY', sourceId: 't1', contentHash: 'h', embeddingJson: '[1]', embeddingGroupId: 'gE1', embeddingModelId: 'emb-1', updatedAt: 1 })
    insert(db, 'StoryRetrievalIndex', { id: 'st2', novelId: 'n1', sourceKind: 'ENTITY', sourceId: 't2', contentHash: 'h', embeddingJson: '[1]', embeddingGroupId: 'gE1', embeddingModelId: 'emb-fallback', updatedAt: 1 })
    merge(db)

    assert.deepEqual(db.prepare('SELECT sceneId, embeddingModelKey, embeddingJson, embeddingDimensions FROM SceneRetrievalIndex ORDER BY sceneId').all(), [
        { sceneId: 'sc1', embeddingModelKey: 'ai-x:emb-1', embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
        { sceneId: 'sc2', embeddingModelKey: 'ai-x:emb-1', embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
        { sceneId: 'sc3', embeddingModelKey: null, embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
        { sceneId: 'sc4', embeddingModelKey: null, embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
        { sceneId: 'sc5', embeddingModelKey: null, embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
        { sceneId: 'sc6', embeddingModelKey: 'ai-x:emb-1', embeddingJson: '[0.1,0.2]', embeddingDimensions: 2 },
    ])
    assert.deepEqual(db.prepare('SELECT id, embeddingModelKey FROM StoryRetrievalIndex ORDER BY id').all(), [
        { id: 'st1', embeddingModelKey: 'ai-x:emb-1' },
        { id: 'st2', embeddingModelKey: null },
    ])
    for (const table of ['SceneRetrievalIndex', 'StoryRetrievalIndex']) {
        const columns = columnNames(db, table)
        for (const column of ['embeddingGroupId', 'embeddingAssignmentId', 'embeddingModelId']) assert.ok(!columns.includes(column), `${table}.${column}`)
    }
    // The CHECK constraint Prisma does not know about survives the table rebuild.
    assert.throws(() => insert(db, 'StoryRetrievalIndex', { id: 'st3', novelId: 'n1', sourceKind: 'term', sourceId: 't3', contentHash: 'h', updatedAt: 1 }), /CHECK constraint/)
})

test('a GPT Image connection merges into a connection with the same endpoint and key, else stays with the Responses protocol', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-merge-'))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const secret = 'test-secret'
    fs.writeFileSync(path.join(dataDir, 'ai_credentials_secret'), `${secret}\n`)
    const key = (value) => encryptApiKey(value, secret)

    const db = beforeMerge()
    for (const id of ['u1', 'u2', 'u3']) addUser(db, id)
    insert(db, 'GptImageConnection', { id: 'img-1', ownerId: 'u1', baseUrl: 'https://img.example.com/v1/', encryptedApiKey: key('sk-same'), modelId: ' gpt-image-2 ', updatedAt: 1 })
    addAi(db, { id: 'ai-other-key', name: 'Other key', baseUrl: 'https://img.example.com/v1', key: key('sk-other'), createdAt: 1 })
    addAi(db, { id: 'ai-other-host', name: 'Other host', baseUrl: 'https://else.example.com/v1', key: key('sk-same'), createdAt: 2 })
    addAi(db, { id: 'ai-same', name: 'Same', baseUrl: 'https://img.example.com/v1', key: key('sk-same'), createdAt: 3 })
    insert(db, 'GptImageConnection', { id: 'img-2', ownerId: 'u2', baseUrl: 'https://img.example.com/v1', encryptedApiKey: key('sk-u2'), modelId: 'gpt-image-2', updatedAt: 1 })
    addAi(db, { id: 'ai-u2', ownerId: 'u2', name: 'Theirs', baseUrl: 'https://img.example.com/v1', key: key('sk-different') })
    insert(db, 'GptImageConnection', { id: 'img-3', ownerId: 'u3', baseUrl: 'https://api.openai.com/v1', encryptedApiKey: key('sk-u3'), modelId: 'gpt-image-2', updatedAt: 1 })
    merge(db)

    const img1 = connection(db, 'img-1')
    assert.deepEqual(
        { name: img1.name, providerType: img1.providerType, upstreamFormat: img1.upstreamFormat, baseUrl: img1.baseUrl, modelsJson: img1.modelsJson, shown: img1.shown },
        { name: 'GPT Image', providerType: 'custom', upstreamFormat: null, baseUrl: 'https://img.example.com/v1', modelsJson: EMPTY_MODELS, shown: [] },
    )
    assert.deepEqual(db.prepare("SELECT ownerId, connectionId, modelId, maxInputTokens FROM ModelPurpose WHERE purpose = 'image' ORDER BY ownerId").all(), [
        { ownerId: 'u1', connectionId: 'img-1', modelId: 'gpt-image-2', maxInputTokens: null },
        { ownerId: 'u2', connectionId: 'img-2', modelId: 'gpt-image-2', maxInputTokens: null },
        { ownerId: 'u3', connectionId: 'img-3', modelId: 'gpt-image-2', maxInputTokens: null },
    ])

    const summary = await finishTwice(db, { dataDir, catalog: CATALOG })
    assert.match(summary, /merged 1 GPT Image connection/)
    assert.match(summary, /kept 2 GPT Image connection/)
    assert.equal(connection(db, 'img-1'), undefined)
    assert.deepEqual(db.prepare("SELECT ownerId, connectionId FROM ModelPurpose WHERE purpose = 'image' ORDER BY ownerId").all(), [
        { ownerId: 'u1', connectionId: 'ai-same' },
        { ownerId: 'u2', connectionId: 'img-2' },
        { ownerId: 'u3', connectionId: 'img-3' },
    ])
    assert.equal(connection(db, 'img-2').upstreamFormat, 'openai-responses')
    assert.equal(connection(db, 'img-3').upstreamFormat, 'openai-responses')
    assert.equal(decryptApiKey(connection(db, 'img-2').encryptedApiKey, secret), 'sk-u2')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('a purpose model its connection does not list is added there, when its id says it is for that purpose', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-merge-'))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const db = merge(beforeMerge())
    for (const id of ['u1', 'u2', 'u3']) addUser(db, id)
    const listedAlready = JSON.stringify({ models: [definition('gpt-x', 'GPT X', null), definition('BAAI/bge-m3', 'BGE M3', null)], overrides: [] })
    addAgent(db, { id: 'relay', providerType: 'custom', upstreamFormat: 'openai-completions', baseUrl: 'https://relay.example.com/v1', modelsJson: listedAlready })
    addAgent(db, { id: 'openai', ownerId: 'u2', providerType: 'openai', createdAt: 2 })
    addAgent(db, { id: 'plain', ownerId: 'u3', providerType: 'custom', upstreamFormat: 'openai-completions', baseUrl: 'https://plain.example.com/v1', createdAt: 3 })
    const purposes = [
        ['u1', 'embedding', 'relay', 'BAAI/bge-m3'],
        ['u1', 'reranker', 'relay', 'BAAI/bge-reranker-v2-m3'],
        ['u1', 'image', 'relay', 'gpt-image-2'],
        ['u2', 'embedding', 'openai', 'text-embedding-3-large'],
        ['u2', 'image', 'openai', 'gpt-image-2'],
        // Typed by hand before the merge: the id does not say it is for that purpose.
        ['u3', 'embedding', 'plain', 'plain-a'],
        ['u3', 'reranker', 'plain', 'text-embedding-3-small'],
    ]
    purposes.forEach(([ownerId, purpose, connectionId, modelId], index) =>
        insert(db, 'ModelPurpose', { id: `p${index}`, ownerId, purpose, connectionId, modelId, updatedAt: 1 }))

    assert.equal(await finishTwice(db, { dataDir, catalog: CATALOG }), 'Connection merge: added 4 embedding, reranker or image model(s) to their connections.')
    assert.deepEqual(connection(db, 'relay').models.models, [
        definition('gpt-x', 'GPT X', null),
        definition('BAAI/bge-m3', 'BGE M3', null),
        definition('gpt-image-2', 'gpt-image-2', null),
        definition('BAAI/bge-reranker-v2-m3', 'BAAI/bge-reranker-v2-m3', null),
    ])
    assert.deepEqual(connection(db, 'openai').models.models.map((model) => model.id), ['text-embedding-3-large', 'gpt-image-2'])
    assert.deepEqual(connection(db, 'plain').modelsJson, EMPTY_MODELS)
    for (const id of ['relay', 'openai', 'plain']) assert.deepEqual(connection(db, id).shown, [], 'a purpose model is not shown in model pickers')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ModelPurpose').get().count, purposes.length)
    assertAppShapes(db)
})

test('without the credentials secret a GPT Image connection is kept', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-merge-'))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const db = beforeMerge()
    addUser(db, 'u1')
    insert(db, 'GptImageConnection', { id: 'img-1', ownerId: 'u1', baseUrl: 'https://img.example.com/v1', encryptedApiKey: encryptApiKey('sk', 's'), modelId: 'gpt-image-2', updatedAt: 1 })
    addAi(db, { id: 'ai-same', name: 'Same', baseUrl: 'https://img.example.com/v1', key: encryptApiKey('sk', 's') })
    merge(db)

    assert.match(await finishTwice(db, { dataDir, catalog: CATALOG }), /kept 1 GPT Image connection.*1 GPT Image key\(s\) could not be decrypted/)
    assert.equal(connection(db, 'img-1').upstreamFormat, 'openai-responses')
    assert.ok(!fs.existsSync(path.join(dataDir, 'ai_credentials_secret')))
})

test('the finish step leaves Codex-era model arrays to the Codex step', () => {
    assert.equal(completeConnectionModels({ providerType: 'custom', modelsJson: '[{"id":"m"}]', shownModelIdsJson: '[{"id":"x","api":"openai-completions","name":"X"}]' }, CATALOG), null)
    assert.equal(completeConnectionModels({ providerType: 'deepseek', modelsJson: EMPTY_MODELS, shownModelIdsJson: '["a"]' }, CATALOG), null)
    // ChatGPT lists only its catalog: no definitions there.
    assert.deepEqual(completeConnectionModels({ providerType: 'chatgpt', modelsJson: EMPTY_MODELS, shownModelIdsJson: '[{"id":"x","api":"openai-completions","name":"X"}]' }, CATALOG), {
        modelsJson: EMPTY_MODELS,
        shownModelIdsJson: '["x"]',
    })
})

test('the catalog lookups are the app\'s', async () => {
    const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all')
    const providers = builtinProviders()
    const app = createLoader({
        mocks: {
            '@earendil-works/pi-ai': {},
            '@earendil-works/pi-ai/providers/all': { builtinProviders: () => providers },
            '@/lib/db': { getPrismaClient: () => ({}) },
        },
        real: ['@/lib/agent-models'],
    })('lib/server/agent/connections.ts')
    const catalog = createPiCatalog(providers)
    const models = providers.flatMap((item) => item.getModels())
    for (const id of new Set(models.map((model) => model.id))) {
        for (const api of ['openai-completions', 'openai-responses', 'google-generative-ai']) {
            assert.equal(catalog.find(id, api), app.findPiCatalogModel(id, api), `${id} ${api}`)
        }
    }
    for (const model of models) assert.deepEqual(getModelThinkingLevels(model), app.getModelThinkingLevels(model), model.id)
    for (const type of ['chatgpt', 'deepseek', 'opencode-go', 'opencode-zen', 'google', 'anthropic', 'openai']) {
        const listed = app.getBuiltinCatalog(type).map((model) => model.id)
        assert.ok(listed.length > 0, type)
        for (const id of [...listed, 'not-a-model']) assert.equal(catalog.has(type, id), listed.includes(id), `${type} ${id}`)
    }
})
