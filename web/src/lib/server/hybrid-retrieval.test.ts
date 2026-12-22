import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'

import type { PrismaClient } from '@/generated/prisma/client'
import { encryptApiKey } from './ai-credentials'
import {
    getEmbeddingStatus,
    getNovelRetrievalStatus,
    searchNovelChapters,
    updateNovelChapterEmbeddings,
} from './hybrid-retrieval'

process.env.AI_CREDENTIALS_SECRET = 'hybrid-retrieval-test-secret'

describe('embedding status', () => {
    // The vector itself is not read: its hash is written with it, so a row without a hash has none.
    const row = (overrides: Partial<Parameters<typeof getEmbeddingStatus>[0]> = {}) => ({
        contentHash: 'h1',
        embeddingHash: 'h1',
        embeddingModelKey: 'relay:bge-m3',
        embeddingError: null,
        ...overrides,
    })

    test('a row is stale when its model key or its text differs from the current ones', () => {
        assert.equal(getEmbeddingStatus(row(), 'relay:bge-m3'), 'fresh')
        assert.equal(getEmbeddingStatus(row({ embeddingHash: 'h0' }), 'relay:bge-m3'), 'stale')
        assert.equal(getEmbeddingStatus(row(), 'relay:bge-m4'), 'stale')
        assert.equal(getEmbeddingStatus(row({ embeddingModelKey: null }), 'relay:bge-m3'), 'stale')
        assert.equal(getEmbeddingStatus(row({ embeddingHash: null, embeddingModelKey: null }), 'relay:bge-m3'), 'missing')
        assert.equal(getEmbeddingStatus(row({ embeddingError: 'HTTP 500' }), 'relay:bge-m3'), 'error')
        assert.equal(getEmbeddingStatus(row({ embeddingHash: null, embeddingError: 'HTTP 500' }), 'relay:bge-m3'), 'error')
        // Embedding off for the novel, or no embedding model picked.
        assert.equal(getEmbeddingStatus(row(), null), 'missing')
        assert.equal(getEmbeddingStatus(row({ embeddingError: 'HTTP 500' }), null), 'missing')
    })
})

type IndexRow = {
    chapterId: string
    novelId: string
    searchText: string
    contentHash: string
    embeddingJson: string | null
    embeddingHash: string | null
    embeddingModelKey: string | null
    embeddingDimensions: number | null
    embeddingError: string | null
    embeddingUpdatedAt: Date | null
    chapter: { title: string; summary: string | null; order: number; actNumber: number }
}

function indexRow(chapterId: string, searchText: string, overrides: Partial<IndexRow> = {}): IndexRow {
    return {
        chapterId,
        novelId: 'novel',
        searchText,
        contentHash: `hash-${chapterId}`,
        embeddingJson: null,
        embeddingHash: null,
        embeddingModelKey: null,
        embeddingDimensions: null,
        embeddingError: null,
        embeddingUpdatedAt: null,
        chapter: { title: `Chapter ${chapterId}`, summary: null, order: 1, actNumber: 1 },
        ...overrides,
    }
}

type Purpose = { purpose: string; connectionId: string; modelId: string; maxInputTokens: number | null }

/**
 * The tables these functions touch, in memory. No chapters are listed, so index syncing leaves the rows
 * alone; asked for by id, a chapter's prose is its row's text, a paragraph per line. `selects` keeps what
 * each read of an index table asked for, `chaptersRead` the chapters whose prose was read by id.
 */
function createDb(input: {
    novel: { retrievalEmbeddingEnabled: boolean; retrievalRerankerEnabled?: boolean; language?: string }
    purposes: Purpose[]
    rows: IndexRow[]
    connection: Record<string, unknown>
}) {
    const novel = { id: 'novel', retrievalTopK: 10, retrievalRerankerEnabled: false, ...input.novel }
    const selects: Array<Record<string, unknown> | undefined> = []
    const chaptersRead: string[] = []
    const db = {
        novel: { findFirst: async () => novel },
        modelPurpose: {
            findUnique: async ({ where }: { where: { ownerId_purpose: { purpose: string } } }) => {
                const row = input.purposes.find((item) => item.purpose === where.ownerId_purpose.purpose)
                return row ? { ...row, ownerId: 'owner', connection: input.connection } : null
            },
        },
        agentConnection: {},
        chapter: {
            findMany: async ({ where }: { where: { id?: { in: string[] } } }) => {
                const wanted = input.rows.filter((row) => where.id?.in.includes(row.chapterId))
                chaptersRead.push(...wanted.map((row) => row.chapterId))
                return wanted.map((row) => ({
                    ...row.chapter,
                    id: row.chapterId,
                    content: row.searchText.split('\n').map((line) => `<p>${line}</p>`).join(''),
                }))
            },
            findFirst: async () => null,
        },
        chapterRetrievalIndex: {
            findMany: async ({ where, select }: { where: { chapterId?: string | { in: string[] } }; select?: Record<string, unknown> }) => {
                selects.push(select)
                const wanted = where.chapterId
                return input.rows.filter((row) => !wanted
                    || (typeof wanted === 'string' ? row.chapterId === wanted : wanted.in.includes(row.chapterId)))
            },
            update: async ({ where, data }: { where: { chapterId: string }; data: Partial<IndexRow> }) =>
                Object.assign(input.rows.find((row) => row.chapterId === where.chapterId)!, data),
            updateMany: async ({ where, data }: { where: { chapterId: { in: string[] } }; data: Partial<IndexRow> }) => {
                input.rows.filter((row) => where.chapterId.in.includes(row.chapterId)).forEach((row) => Object.assign(row, data))
            },
        },
        storyEntity: { findMany: async () => [] },
        storyFact: { findMany: async () => [] },
        storyEpisode: { findMany: async () => [] },
        storyRetrievalIndex: {
            findMany: async ({ select }: { select?: Record<string, unknown> }) => {
                selects.push(select)
                return []
            },
        },
        $transaction: async (operations: Promise<unknown>[]) => Promise.all(operations),
    }
    return Object.assign(db as unknown as PrismaClient, { selects, chaptersRead })
}

describe('chapter embeddings with the global embedding model', () => {
    const requests: Array<{ url: string; body: { input?: string[]; query?: string; documents?: string[] } }> = []
    let baseUrl = ''
    const server = http.createServer(async (request, response) => {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(chunk as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        requests.push({ url: request.url ?? '', body })
        response.setHeader('Content-Type', 'application/json')
        if (request.url?.endsWith('/rerank')) {
            // The last candidate is the most relevant.
            const documents = body.documents as string[]
            response.end(JSON.stringify({ results: documents.map((_, index) => ({ index, relevance_score: index })) }))
            return
        }
        response.end(JSON.stringify({ data: (body.input as string[]).map((_, index) => ({ index, embedding: [1, index] })) }))
    })
    let connection: Record<string, unknown> = {}

    before(async () => {
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
        connection = {
            id: 'relay',
            name: 'Relay',
            providerType: 'custom',
            upstreamFormat: 'openai-completions',
            baseUrl,
            encryptedApiKey: encryptApiKey('test-key'),
        }
    })
    after(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()))
    })

    test('updates rows that are not fresh, records the model key, and counts statuses', async () => {
        requests.length = 0
        const rows = [
            indexRow('a-fresh', '已经最新', { embeddingJson: '[1,0]', embeddingHash: 'hash-a-fresh', embeddingModelKey: 'relay:bge-m3' }),
            indexRow('b-other-model', '换过模型', { embeddingJson: '[1,0]', embeddingHash: 'hash-b-other-model', embeddingModelKey: 'old:text-embedding-3' }),
            indexRow('c-missing', '天地玄黄宇宙洪荒'),
            indexRow('d-error', '上次失败', { embeddingError: 'HTTP 500' }),
        ]
        const db = createDb({
            novel: { retrievalEmbeddingEnabled: true },
            purposes: [{ purpose: 'embedding', connectionId: 'relay', modelId: 'bge-m3', maxInputTokens: 4 }],
            rows,
            connection,
        })

        const initial = await getNovelRetrievalStatus(db, { ownerId: 'owner', novelId: 'novel' })
        assert.deepEqual(initial.counts, { fresh: 1, stale: 1, missing: 1, error: 1 })
        assert.equal(initial.statuses.find((item) => item.chapterId === 'd-error')?.error, 'HTTP 500')
        // Status never reads the vectors themselves.
        assert.ok(db.selects.length > 0)
        assert.ok(db.selects.every((select) => select && !('embeddingJson' in select)))

        const result = await updateNovelChapterEmbeddings(db, { ownerId: 'owner', novelId: 'novel' })
        assert.deepEqual(result, { updated: 3, skipped: 1, connectionId: 'relay', modelId: 'bge-m3' })
        assert.equal(requests.length, 1)
        assert.equal(requests[0].url, '/v1/embeddings')
        assert.deepEqual(requests[0].body.input, ['换过模型', '天地玄黄', '上次失败'])
        for (const row of rows) {
            assert.equal(row.embeddingModelKey, 'relay:bge-m3')
            assert.equal(row.embeddingHash, row.contentHash)
            assert.equal(row.embeddingError, null)
        }

        const updated = await getNovelRetrievalStatus(db, { ownerId: 'owner', novelId: 'novel' })
        assert.deepEqual(updated.counts, { fresh: 4, stale: 0, missing: 0, error: 0 })
        assert.equal(updated.embeddingEnabled, true)
        assert.equal(updated.cachedCount, 4)
    })

    test('one chapter is re-embedded even when fresh, and an unknown chapter is not found', async () => {
        requests.length = 0
        const rows = [
            indexRow('a', '甲章', { embeddingJson: '[1,0]', embeddingHash: 'hash-a', embeddingModelKey: 'relay:bge-m3' }),
            indexRow('b', '乙章'),
        ]
        const db = createDb({
            novel: { retrievalEmbeddingEnabled: true },
            purposes: [{ purpose: 'embedding', connectionId: 'relay', modelId: 'bge-m3', maxInputTokens: 100 }],
            rows,
            connection,
        })
        const result = await updateNovelChapterEmbeddings(db, { ownerId: 'owner', novelId: 'novel', chapterId: 'a' })
        assert.deepEqual(result, { updated: 1, skipped: 0, connectionId: 'relay', modelId: 'bge-m3' })
        assert.deepEqual(requests.map((request) => request.body.input), [['甲章']])
        assert.equal(rows[1].embeddingJson, null)
        await assert.rejects(updateNovelChapterEmbeddings(db, { ownerId: 'owner', novelId: 'novel', chapterId: 'gone' }),
            /^Error: Chapter not found\.$/)
    })

    test('a list of chapters embeds only those of them whose vector is not fresh', async () => {
        requests.length = 0
        const rows = [
            indexRow('a', '甲章', { embeddingJson: '[1,0]', embeddingHash: 'hash-a', embeddingModelKey: 'relay:bge-m3' }),
            indexRow('b', '乙章'),
            indexRow('c', '丙章改过', { embeddingJson: '[1,0]', embeddingHash: 'older', embeddingModelKey: 'relay:bge-m3' }),
            indexRow('d', '丁章'),
        ]
        const db = createDb({
            novel: { retrievalEmbeddingEnabled: true },
            purposes: [{ purpose: 'embedding', connectionId: 'relay', modelId: 'bge-m3', maxInputTokens: 100 }],
            rows,
            connection,
        })
        const result = await updateNovelChapterEmbeddings(db, { ownerId: 'owner', novelId: 'novel', chapterIds: ['a', 'b', 'c'] })
        assert.deepEqual(result, { updated: 2, skipped: 1, connectionId: 'relay', modelId: 'bge-m3' })
        assert.deepEqual(requests.map((request) => request.body.input), [['乙章', '丙章改过']])
        assert.equal(rows[0].embeddingJson, '[1,0]')
        assert.equal(rows[3].embeddingJson, null)
        assert.ok(db.selects.every((select) => select && !('embeddingJson' in select)))
    })

    test('without an embedding model, updates fail with where to pick one and every row reads missing', async () => {
        const rows = [indexRow('a', '正文', { embeddingJson: '[1,0]', embeddingHash: 'hash-a', embeddingModelKey: 'relay:bge-m3' })]
        const db = createDb({ novel: { retrievalEmbeddingEnabled: true }, purposes: [], rows, connection })
        await assert.rejects(updateNovelChapterEmbeddings(db, { ownerId: 'owner', novelId: 'novel' }),
            /No embedding model is configured\. Choose an embedding model under Settings > Model usage\./)
        assert.deepEqual((await getNovelRetrievalStatus(db, { ownerId: 'owner', novelId: 'novel' })).counts,
            { fresh: 0, stale: 0, missing: 1, error: 0 })

        const off = createDb({
            novel: { retrievalEmbeddingEnabled: false },
            purposes: [{ purpose: 'embedding', connectionId: 'relay', modelId: 'bge-m3', maxInputTokens: 100 }],
            rows,
            connection,
        })
        await assert.rejects(updateNovelChapterEmbeddings(off, { ownerId: 'owner', novelId: 'novel' }), /not enabled for this novel/)
    })

    test('search warns when the embedding model is missing and reranks with the reranker model', async () => {
        requests.length = 0
        const rows = [
            indexRow('a', '林冲 雪夜 山神庙'),
            indexRow('b', '林冲 风雪 草料场 很长的一段正文'),
        ]
        const db = createDb({
            novel: { retrievalEmbeddingEnabled: true, retrievalRerankerEnabled: true },
            purposes: [{ purpose: 'reranker', connectionId: 'relay', modelId: 'bge-reranker-v2-m3', maxInputTokens: 3 }],
            rows,
            connection,
        })
        const result = await searchNovelChapters(db, { ownerId: 'owner', novelId: 'novel', query: '林冲 在哪里' })
        assert.deepEqual(result.warnings, [
            'Embedding retrieval was skipped: No embedding model is configured. Choose an embedding model under Settings > Model usage.',
        ])
        assert.deepEqual(result.modes, { bm25: true, embedding: true, embeddingUsed: false, reranker: true, rerankerUsed: true })
        assert.equal(requests.length, 1)
        assert.equal(requests[0].url, '/v1/rerank')
        // 3 tokens: two CJK characters and a space fit, the third CJK character does not.
        assert.equal(requests[0].body.query, '林冲 ')
        assert.deepEqual(requests[0].body.documents, ['Chapter a\n', 'Chapter b\n'])
        assert.deepEqual(result.results.map((item) => item.embeddingStatus), ['missing', 'missing'])
        assert.equal(result.results[0].scores.reranker, 1)
        // A result names its chapter and where it sits; the excerpts are the chapter's own text.
        const first = result.results[0]
        assert.deepEqual(Object.keys(first), ['chapterId', 'chapterTitle', 'chapterOrder', 'actNumber', 'excerpts', 'embeddingStatus', 'scores'])
        assert.equal(first.chapterTitle, `Chapter ${first.chapterId}`)
        assert.deepEqual(first.excerpts.map((excerpt) => excerpt.text), [rows.find((row) => row.chapterId === first.chapterId)?.searchText])
    })

    test('the reranker reads each chapter\'s title, summary and excerpts, not all of it', async () => {
        requests.length = 0
        const filler = Array.from({ length: 200 }, (_, index) => `第${index}棵松树在风里摇晃。`)
        const rows = [
            indexRow('a', [...filler, '掌柜把锈剑递给林冲。', ...filler].join('\n'), {
                chapter: { title: '赠剑', summary: '林冲在客栈得到兵器。', order: 1, actNumber: 1 },
            }),
            indexRow('b', [...filler, '林冲上山。'].join('\n')),
        ]
        const db = createDb({
            novel: { retrievalEmbeddingEnabled: false, retrievalRerankerEnabled: true, language: 'zh-CN' },
            purposes: [{ purpose: 'reranker', connectionId: 'relay', modelId: 'bge-reranker-v2-m3', maxInputTokens: null }],
            rows,
            connection,
        })
        const result = await searchNovelChapters(db, { ownerId: 'owner', novelId: 'novel', query: '林冲 锈剑' })
        const document = requests[0].body.documents?.find((text) => text.startsWith('赠剑\n林冲在客栈得到兵器。\n'))
        assert.ok(document)
        assert.match(document, /掌柜把锈剑递给林冲。/)
        assert.ok(document.length < 800, String(document.length))
        // What a result quotes is what was reranked, with the lines of the chapter's file.
        const quoted = result.results.find((item) => item.chapterId === 'a')!.excerpts
        assert.ok(quoted.every((excerpt) => document.includes(excerpt.text)))
        assert.ok(quoted.some((excerpt) => excerpt.firstLine > 300 && excerpt.lastLine > excerpt.firstLine))
        assert.equal(db.chaptersRead.length, 2)
    })

    test('words of the title and summary find a chapter, and only the chapters returned are read', async () => {
        const rows = [
            indexRow('a', '他沿着山路往前走。', { chapter: { title: '赠剑', summary: '林冲在客栈得到兵器。', order: 1, actNumber: 1 } }),
            indexRow('b', '他沿着山路往前走，遇见林冲。'),
            indexRow('c', '他沿着山路往前走，又遇见林冲。'),
        ]
        const db = createDb({ novel: { retrievalEmbeddingEnabled: false }, purposes: [], rows, connection })
        const search = (query: string) => searchNovelChapters(db, { ownerId: 'owner', novelId: 'novel', query, topK: 1 })
        assert.deepEqual((await search('林冲在客栈得到兵器')).results.map((item) => item.chapterId), ['a'])
        assert.deepEqual((await search('赠剑')).results.map((item) => item.chapterId), ['a'])
        assert.deepEqual(db.chaptersRead, ['a', 'a'])
        // Kept to some chapters, it finds the best of those.
        const among = await searchNovelChapters(db, { ownerId: 'owner', novelId: 'novel', query: '林冲在客栈得到兵器', chapterIds: ['b', 'c'] })
        assert.deepEqual(among.results.map((item) => item.chapterId).sort(), ['b', 'c'])
    })
})
