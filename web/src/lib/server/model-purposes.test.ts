import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createAgentModelDefinition } from '@/lib/agent-models'

import { encryptApiKey } from './ai-credentials'
import {
    ModelPurposeError,
    deleteModelPurpose,
    getModelPurposeKey,
    getModelPurposes,
    resolveModelPurpose,
    setModelPurpose,
    type ModelPurposeDb,
} from './model-purposes'

process.env.AI_CREDENTIALS_SECRET = 'model-purposes-test-secret'

type Connection = {
    id: string
    ownerId: string
    name: string
    providerType: string
    upstreamFormat: string | null
    baseUrl: string | null
    encryptedApiKey: string | null
    modelsJson: string
}
type PurposeRow = { ownerId: string; purpose: string; connectionId: string; modelId: string; maxInputTokens: number | null }
type PurposeWhere = { ownerId_purpose: { ownerId: string; purpose: string } }

function connection(id: string, providerType: string, extra: Partial<Connection> = {}, modelIds: string[] = []): Connection {
    return {
        id,
        ownerId: 'owner',
        name: id,
        providerType,
        upstreamFormat: null,
        baseUrl: null,
        encryptedApiKey: encryptApiKey(`key-${id}`),
        // The models added to the connection.
        modelsJson: JSON.stringify({ models: modelIds.map((modelId) => createAgentModelDefinition(modelId)), overrides: [] }),
        ...extra,
    }
}

/** The two tables the module reads, in memory. */
function createDb(connections: Connection[], rows: PurposeRow[] = []) {
    const findRow = (where: PurposeWhere) =>
        rows.find((item) => item.ownerId === where.ownerId_purpose.ownerId && item.purpose === where.ownerId_purpose.purpose)
    const db = {
        agentConnection: {
            findFirst: async ({ where }: { where: { id: string; ownerId: string } }) =>
                connections.find((item) => item.id === where.id && item.ownerId === where.ownerId) ?? null,
        },
        modelPurpose: {
            findMany: async ({ where }: { where: { ownerId: string } }) => rows.filter((row) => row.ownerId === where.ownerId),
            findUnique: async ({ where, include }: { where: PurposeWhere; include?: unknown }) => {
                const row = findRow(where)
                if (!row) return null
                return include ? { ...row, connection: connections.find((item) => item.id === row.connectionId) } : row
            },
            upsert: async ({ where, create, update }: { where: PurposeWhere; create: PurposeRow; update: Partial<PurposeRow> }) => {
                const row = findRow(where)
                if (row) Object.assign(row, update)
                else rows.push({ ...create })
            },
            deleteMany: async ({ where }: { where: { ownerId: string; purpose: string } }) => {
                const index = rows.findIndex((item) => item.ownerId === where.ownerId && item.purpose === where.purpose)
                if (index >= 0) rows.splice(index, 1)
            },
        },
    }
    return { db: db as unknown as ModelPurposeDb, rows }
}

describe('choosing a model per purpose', () => {
    test('validates the connection, the model and the max input tokens', async () => {
        const { db, rows } = createDb([
            connection('relay', 'custom', { upstreamFormat: 'openai-completions', baseUrl: 'https://relay.example/v1' },
                ['gpt-6', 'bge-m3', 'bge-reranker-v2-m3', 'gpt-image-2.5']),
            connection('claude', 'custom', { upstreamFormat: 'anthropic-messages', baseUrl: 'https://claude.example' }, ['bge-m3']),
            connection('google', 'google', {}, ['gemini-embedding-001', 'rerank-2']),
            connection('chatgpt', 'chatgpt', { encryptedApiKey: null }, ['gpt-image-2.5']),
            connection('someone-else', 'openai', { ownerId: 'other' }, ['text-embedding-3-large']),
        ])
        const set = (purpose: 'embedding' | 'reranker' | 'image', body: unknown) => setModelPurpose(db, 'owner', purpose, body)

        assert.deepEqual(await set('embedding', { connectionId: 'relay', modelId: ' bge-m3 ' }),
            { connectionId: 'relay', modelId: 'bge-m3', maxInputTokens: 32_000 })
        assert.deepEqual(await set('reranker', { connectionId: 'relay', modelId: 'bge-reranker-v2-m3', maxInputTokens: 8192 }),
            { connectionId: 'relay', modelId: 'bge-reranker-v2-m3', maxInputTokens: 8192 })
        assert.deepEqual(await set('image', { connectionId: 'relay', modelId: 'gpt-image-2.5', maxInputTokens: 100 }),
            { connectionId: 'relay', modelId: 'gpt-image-2.5', maxInputTokens: null })
        assert.deepEqual(await set('embedding', { connectionId: 'google', modelId: 'gemini-embedding-001', maxInputTokens: 2048 }),
            { connectionId: 'google', modelId: 'gemini-embedding-001', maxInputTokens: 2048 })
        assert.equal(rows.filter((row) => row.purpose === 'embedding').length, 1, 'one model per purpose')

        await assert.rejects(set('embedding', { connectionId: 'relay', modelId: '  ' }), /Choose a connection and a model\./)
        await assert.rejects(set('embedding', { connectionId: 'someone-else', modelId: 'text-embedding-3-large' }), /This connection no longer exists\./)
        await assert.rejects(set('embedding', { connectionId: 'claude', modelId: 'bge-m3' }), /Connection "claude" cannot be used for embedding/)
        await assert.rejects(set('reranker', { connectionId: 'google', modelId: 'rerank-2' }), /Connection "google" cannot be used for reranking/)
        await assert.rejects(set('image', { connectionId: 'chatgpt', modelId: 'gpt-image-2.5' }), /Connection "chatgpt" cannot be used for image generation/)
        // The id says what a model is for: a chat model serves no purpose, and each purpose takes only its own kind.
        await assert.rejects(set('embedding', { connectionId: 'relay', modelId: 'gpt-6' }), /Model "gpt-6" cannot be used for embedding/)
        await assert.rejects(set('embedding', { connectionId: 'relay', modelId: 'bge-reranker-v2-m3' }), /Model "bge-reranker-v2-m3" cannot be used for embedding/)
        await assert.rejects(set('image', { connectionId: 'relay', modelId: 'bge-m3' }), /Model "bge-m3" cannot be used for image generation/)
        // Only a model added to the connection can be picked.
        await assert.rejects(set('embedding', { connectionId: 'relay', modelId: 'text-embedding-3-large' }),
            /Connection "relay" does not list model "text-embedding-3-large"\. Add it under Settings > Connections\./)
        for (const maxInputTokens of [0, -5, 1.5, '8192', 3_000_000_000]) {
            await assert.rejects(set('embedding', { connectionId: 'relay', modelId: 'bge-m3', maxInputTokens }), ModelPurposeError)
        }

        assert.deepEqual(await getModelPurposes(db, 'owner'), {
            embedding: { connectionId: 'google', modelId: 'gemini-embedding-001', maxInputTokens: 2048 },
            reranker: { connectionId: 'relay', modelId: 'bge-reranker-v2-m3', maxInputTokens: 8192 },
            image: { connectionId: 'relay', modelId: 'gpt-image-2.5', maxInputTokens: null },
        })
        assert.equal(await getModelPurposeKey(db, 'owner', 'reranker'), 'relay:bge-reranker-v2-m3')
        await deleteModelPurpose(db, 'owner', 'reranker')
        assert.equal((await getModelPurposes(db, 'owner')).reranker, null)
        assert.equal(await getModelPurposeKey(db, 'owner', 'reranker'), null)
    })

    test('resolves the endpoint, key and request format', async () => {
        const { db } = createDb([
            connection('relay', 'custom', { upstreamFormat: 'openai-responses', baseUrl: 'https://relay.example/v1//' }),
            connection('gemini-relay', 'custom', { upstreamFormat: 'google-generative-ai', baseUrl: 'https://gemini.example/v1beta' }),
            connection('openai', 'openai'),
            connection('google', 'google'),
            connection('switched', 'custom', { upstreamFormat: 'anthropic-messages', baseUrl: 'https://claude.example' }),
        ], [
            { ownerId: 'owner', purpose: 'embedding', connectionId: 'gemini-relay', modelId: 'text-embedding-004', maxInputTokens: 2048 },
            { ownerId: 'owner', purpose: 'reranker', connectionId: 'relay', modelId: 'rerank-2', maxInputTokens: null },
            { ownerId: 'owner', purpose: 'image', connectionId: 'openai', modelId: 'gpt-image-2.5', maxInputTokens: null },
            { ownerId: 'other', purpose: 'embedding', connectionId: 'google', modelId: 'gemini-embedding-001', maxInputTokens: 4096 },
            { ownerId: 'other', purpose: 'reranker', connectionId: 'switched', modelId: 'rerank-2', maxInputTokens: 4096 },
        ])

        assert.deepEqual(await resolveModelPurpose(db, 'owner', 'embedding'), {
            purpose: 'embedding',
            connectionId: 'gemini-relay',
            connectionName: 'gemini-relay',
            modelId: 'text-embedding-004',
            modelKey: 'gemini-relay:text-embedding-004',
            baseUrl: 'https://gemini.example/v1beta',
            apiKey: 'key-gemini-relay',
            format: 'gemini',
            maxInputTokens: 2048,
        })
        const reranker = await resolveModelPurpose(db, 'owner', 'reranker')
        assert.deepEqual([reranker?.baseUrl, reranker?.apiKey, reranker?.format, reranker?.maxInputTokens],
            ['https://relay.example/v1', 'key-relay', 'openai', 32_000])
        const image = await resolveModelPurpose(db, 'owner', 'image')
        assert.deepEqual([image?.baseUrl, image?.format, image?.modelId, image?.maxInputTokens],
            ['https://api.openai.com/v1', 'openai', 'gpt-image-2.5', null])
        const google = await resolveModelPurpose(db, 'other', 'embedding')
        assert.deepEqual([google?.baseUrl, google?.format, google?.apiKey],
            ['https://generativelanguage.googleapis.com/v1beta', 'gemini', 'key-google'])
        assert.equal(await resolveModelPurpose(db, 'other', 'image'), null)
        // The connection's protocol changed after the model was picked.
        await assert.rejects(resolveModelPurpose(db, 'other', 'reranker'),
            /can no longer be used for reranking\. Choose another model under Settings > Model usage/)
    })
})
