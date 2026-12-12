import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'

import type { PrismaClient } from '@/generated/prisma/client'
import { countNovelEmbeddingGaps } from './hybrid-retrieval'
import { scheduleNovelEmbeddingUpdate, waitForNovelEmbeddingIdle } from './retrieval-auto-embedding'
import { createNovel, createOwner, openTestDatabase, startModelServer, type ModelRequest } from './retrieval-test-fixtures'

async function addChapter(prisma: PrismaClient, novelId: string, order: number, text: string) {
    const chapter = await prisma.chapter.create({ data: { novelId, title: `第${order}章`, order, content: `<p>${text}</p>` } })
    return chapter.id
}

async function addEntity(prisma: PrismaClient, novelId: string, name: string, summary: string) {
    await prisma.storyEntity.create({ data: { novelId, name, normalizedName: name, kind: 'CHARACTER', summary } })
}

/** Which rows have a vector and which carry an error, by their text. */
async function vectorState(prisma: PrismaClient, novelId: string) {
    const [chapters, story] = await Promise.all([
        prisma.chapterRetrievalIndex.findMany({ where: { novelId }, select: { searchText: true, embeddingHash: true, embeddingError: true } }),
        prisma.storyRetrievalIndex.findMany({ where: { novelId }, select: { searchText: true, embeddingHash: true, embeddingError: true } }),
    ])
    const state = (row: { searchText: string; embeddingHash: string | null; embeddingError: string | null }) =>
        [row.searchText, row.embeddingError ?? (row.embeddingHash ? 'vector' : 'none')]
    return Object.fromEntries([...chapters, ...story].map(state))
}

const embedded = (requests: ModelRequest[]) => requests.map((request) => [...(request.body.input ?? [])].sort())

async function setUp(t: TestContext, respond?: Parameters<typeof startModelServer>[1]) {
    const prisma = await openTestDatabase(t)
    const server = await startModelServer(t, respond)
    const ownerId = await createOwner(prisma, server.baseUrl)
    const novelId = await createNovel(prisma, ownerId, { retrievalEmbeddingEnabled: true })
    return { prisma, server, ownerId, novelId }
}

test('requests made while a run is going become one further run', async (t) => {
    let firstRequestSeen: () => void = () => {}
    const seen = new Promise<void>((resolve) => { firstRequestSeen = resolve })
    let release: () => void = () => {}
    const released = new Promise<void>((resolve) => { release = resolve })
    const { prisma, server, ownerId, novelId } = await setUp(t, async (request) => {
        if (server.requests.length > 1 || request.url !== '/v1/embeddings') return
        firstRequestSeen()
        await released
    })
    const [c1, c2, c3] = [
        await addChapter(prisma, novelId, 1, '林羽下山。'),
        await addChapter(prisma, novelId, 2, '林羽夜访苏雪。'),
        await addChapter(prisma, novelId, 3, '苏雪离开青云宗。'),
    ]

    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1] }, prisma)
    await seen
    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c2] }, prisma)
    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c3] }, prisma)
    release()
    await waitForNovelEmbeddingIdle(novelId)

    assert.deepEqual(embedded(server.requests), [['林羽下山。'], ['林羽夜访苏雪。', '苏雪离开青云宗。'].sort()])
    assert.deepEqual(await vectorState(prisma, novelId), { '林羽下山。': 'vector', '林羽夜访苏雪。': 'vector', '苏雪离开青云宗。': 'vector' })
})

test('only rows without a fresh vector are embedded', async (t) => {
    const { prisma, server, ownerId, novelId } = await setUp(t)
    const c1 = await addChapter(prisma, novelId, 1, '林羽下山。')
    const c2 = await addChapter(prisma, novelId, 2, '林羽夜访苏雪。')
    await addEntity(prisma, novelId, '林羽', '青云宗弟子')

    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1], story: true }, prisma)
    await waitForNovelEmbeddingIdle(novelId)
    assert.deepEqual(embedded(server.requests), [['林羽下山。'], ['林羽 青云宗弟子']])

    // c1 is fresh now; only c2, which has no vector, is sent. The entity is left alone.
    server.requests.length = 0
    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1, c2], story: true }, prisma)
    await waitForNovelEmbeddingIdle(novelId)
    assert.deepEqual(embedded(server.requests), [['林羽夜访苏雪。']])

    // Changed prose and a new record are not fresh; everything else is.
    server.requests.length = 0
    await prisma.chapter.update({ where: { id: c1 }, data: { content: '<p>林羽独自下山。</p>' } })
    await addEntity(prisma, novelId, '苏雪', '林羽的师姐')
    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1, c2], story: true }, prisma)
    await waitForNovelEmbeddingIdle(novelId)
    assert.deepEqual(embedded(server.requests), [['林羽独自下山。'], ['苏雪 林羽的师姐']])

    server.requests.length = 0
    scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1, c2], story: true }, prisma)
    await waitForNovelEmbeddingIdle(novelId)
    assert.deepEqual(server.requests, [])
    assert.deepEqual(await countNovelEmbeddingGaps(prisma, { ownerId, novelId }), { missing: 0, failed: 0 })
})

test('nothing happens with either switch off or without an embedding model', async (t) => {
    const prisma = await openTestDatabase(t)
    const server = await startModelServer(t)
    const ownerId = await createOwner(prisma, server.baseUrl)
    const ownerWithoutModel = await createOwner(prisma, null, 'no-model')
    const novels = [
        await createNovel(prisma, ownerId, { retrievalEmbeddingEnabled: false }),
        await createNovel(prisma, ownerId, { retrievalEmbeddingEnabled: true, retrievalAutoEmbedding: false }),
        await createNovel(prisma, ownerWithoutModel, { retrievalEmbeddingEnabled: true }),
    ]
    const owners = [ownerId, ownerId, ownerWithoutModel]
    const errors = t.mock.method(console, 'error', () => {})

    for (const [index, novelId] of novels.entries()) {
        const chapterId = await addChapter(prisma, novelId, 1, '林羽下山。')
        await addEntity(prisma, novelId, '林羽', '青云宗弟子')
        scheduleNovelEmbeddingUpdate({ ownerId: owners[index], novelId, chapterIds: [chapterId], story: true }, prisma)
    }
    await Promise.all(novels.map((novelId) => waitForNovelEmbeddingIdle(novelId)))

    assert.deepEqual(server.requests, [])
    assert.equal(errors.mock.callCount(), 0)
    assert.deepEqual(await prisma.chapterRetrievalIndex.count({ where: { embeddingError: { not: null } } }), 0)
    assert.deepEqual(await prisma.storyRetrievalIndex.count({ where: { embeddingError: { not: null } } }), 0)
    // With embedding off the gap is not shown at all.
    assert.equal(await countNovelEmbeddingGaps(prisma, { ownerId, novelId: novels[0] }), null)
})

test('a provider failure is recorded on the rows and logged, and nothing is thrown', async (t) => {
    const { prisma, ownerId, novelId } = await setUp(t, async () => ({ status: 500, body: { error: { message: 'upstream down' } } }))
    const c1 = await addChapter(prisma, novelId, 1, '林羽下山。')
    await addChapter(prisma, novelId, 2, '林羽夜访苏雪。')
    await addEntity(prisma, novelId, '林羽', '青云宗弟子')
    const errors = t.mock.method(console, 'error', () => {})

    assert.doesNotThrow(() => scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: [c1], story: true }, prisma))
    await waitForNovelEmbeddingIdle(novelId)

    assert.deepEqual(await vectorState(prisma, novelId), {
        '林羽下山。': 'upstream down',
        '林羽夜访苏雪。': 'none',
        '林羽 青云宗弟子': 'upstream down',
    })
    // The chapters and the Story State are tried separately; each failure is logged once.
    assert.equal(errors.mock.callCount(), 2)
    assert.match(String(errors.mock.calls[0].arguments.join(' ')), /novel .+ failed: upstream down/)
    assert.deepEqual(await countNovelEmbeddingGaps(prisma, { ownerId, novelId }), { missing: 1, failed: 2 })
})

test('a run whose database has gone away ends quietly', async (t) => {
    const errors = t.mock.method(console, 'error', () => {})
    const closed = { novel: { findFirst: async () => { throw new Error('The database connection is closed.') } } }

    scheduleNovelEmbeddingUpdate({ ownerId: 'owner', novelId: 'gone', story: true }, closed as unknown as PrismaClient)
    await waitForNovelEmbeddingIdle('gone')

    assert.equal(errors.mock.callCount(), 1)
    assert.match(String(errors.mock.calls[0].arguments[1]), /connection is closed/)
})
