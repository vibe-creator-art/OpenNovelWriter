import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'

import type { ModelPurposeDb } from './model-purposes'
import {
    createEmbeddings,
    loadRetrievalModel,
    rerankDocuments,
    type RetrievalModel,
} from './retrieval-models'

type Request = { url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }

const requests: Request[] = []
let baseUrl = ''
const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
    requests.push({ url: request.url ?? '', headers: request.headers, body })
    response.setHeader('Content-Type', 'application/json')
    if (request.url?.startsWith('/broken/')) {
        response.statusCode = 400
        response.end(JSON.stringify({ error: { message: 'Unknown model' } }))
    } else if (request.url?.endsWith(':batchEmbedContents')) {
        const items = body.requests as unknown[]
        response.end(JSON.stringify({ embeddings: items.map((_, index) => ({ values: [index, 1] })) }))
    } else if (request.url?.endsWith('/embeddings')) {
        const input = body.input as string[]
        // Out of order on purpose: the client sorts by index.
        response.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [index, 0.5] })).reverse() }))
    } else if (request.url?.endsWith('/rerank')) {
        response.end(JSON.stringify({ results: [
            { index: 0, relevance_score: 0.2 },
            { index: 2, relevance_score: 0.9 },
            { index: 7, relevance_score: 1 },
            { index: 1, score: 0.9 },
        ] }))
    } else {
        response.statusCode = 404
        response.end('{}')
    }
})

function model(overrides: Partial<RetrievalModel> = {}): RetrievalModel {
    return {
        purpose: 'embedding',
        connectionId: 'relay',
        connectionName: 'Relay',
        modelId: 'bge-m3',
        modelKey: 'relay:bge-m3',
        baseUrl: `${baseUrl}/v1`,
        apiKey: 'test-key',
        format: 'openai',
        maxInputTokens: 4,
        ...overrides,
    }
}

describe('retrieval requests', () => {
    before(async () => {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })
    after(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()))
    })

    test('OpenAI-style embeddings: same request as before, texts cut to the max input tokens', async () => {
        requests.length = 0
        assert.deepEqual(await createEmbeddings(model(), ['天地玄黄宇宙', 'short']), [[0, 0.5], [1, 0.5]])
        assert.equal(requests.length, 1)
        assert.equal(requests[0].url, '/v1/embeddings')
        assert.equal(requests[0].headers.authorization, 'Bearer test-key')
        assert.deepEqual(requests[0].body, { model: 'bge-m3', input: ['天地玄黄', 'short'] })
        assert.deepEqual(await createEmbeddings(model(), []), [])
        assert.equal(requests.length, 1, 'no request for nothing')
    })

    test('Gemini embeddings use batchEmbedContents with the Google key header', async () => {
        requests.length = 0
        const gemini = model({ format: 'gemini', baseUrl: `${baseUrl}/v1beta`, modelId: 'gemini-embedding-001', maxInputTokens: 2 })
        assert.deepEqual(await createEmbeddings(gemini, ['abcdefghijk', 'xy']), [[0, 1], [1, 1]])
        assert.equal(requests[0].url, '/v1beta/models/gemini-embedding-001:batchEmbedContents')
        assert.equal(requests[0].headers['x-goog-api-key'], 'test-key')
        assert.equal(requests[0].headers.authorization, undefined)
        assert.deepEqual(requests[0].body, { requests: [
            { model: 'models/gemini-embedding-001', content: { parts: [{ text: 'abcdefgh' }] } },
            { model: 'models/gemini-embedding-001', content: { parts: [{ text: 'xy' }] } },
        ] })
    })

    test('rerank: query and documents are cut, results sorted by score with bad indexes dropped', async () => {
        requests.length = 0
        const results = await rerankDocuments(model({ purpose: 'reranker', modelId: 'bge-reranker-v2-m3', maxInputTokens: 2 }), {
            query: '他的剑在哪里',
            documents: ['第一场', '第二场的很长的正文', 'third'],
            topN: 10,
        })
        assert.deepEqual(results, [{ index: 1, score: 0.9 }, { index: 2, score: 0.9 }, { index: 0, score: 0.2 }])
        assert.equal(requests[0].url, '/v1/rerank')
        assert.equal(requests[0].headers.authorization, 'Bearer test-key')
        assert.deepEqual(requests[0].body, {
            model: 'bge-reranker-v2-m3',
            query: '他的',
            documents: ['第一', '第二', 'third'],
            top_n: 3,
            return_documents: false,
        })
        assert.deepEqual(await rerankDocuments(model(), { query: 'q', documents: [], topN: 5 }), [])
    })

    test('a provider error message is passed on', async () => {
        await assert.rejects(createEmbeddings(model({ baseUrl: `${baseUrl}/broken` }), ['x']), /Unknown model/)
    })

    test('a missing model names where to pick one', async () => {
        const db = {
            modelPurpose: { findUnique: async () => null },
            agentConnection: {},
        } as unknown as ModelPurposeDb
        await assert.rejects(loadRetrievalModel(db, 'owner', 'embedding'),
            /^Error: No embedding model is configured\. Choose an embedding model under Settings > Model usage\.$/)
        await assert.rejects(loadRetrievalModel(db, 'owner', 'reranker'), /Choose a reranker model under Settings > Model usage\./)
    })
})
