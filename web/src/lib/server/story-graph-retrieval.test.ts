import assert from 'node:assert/strict'
import { describe, test, type TestContext } from 'node:test'

import type { PrismaClient } from '@/generated/prisma/client'
import { createNovel, createOwner, openTestDatabase, startModelServer } from './retrieval-test-fixtures'
import { searchNovelStoryGraph, selectStoryNeighbours } from './story-graph-retrieval'

/** Builds a small ledger row by row, as the Story State writers would leave it. */
function ledger(prisma: PrismaClient, novelId: string) {
    let order = 0
    return {
        async moment(label: string) {
            order += 1
            return (await prisma.storyMoment.create({ data: { novelId, label, storyOrder: order } })).id
        },
        async entity(name: string, summary?: string) {
            return (await prisma.storyEntity.create({ data: { novelId, name, normalizedName: name, kind: 'CHARACTER', summary } })).id
        },
        /** The author's word, or with `chapterId` that chapter's summary as it was read (its hash will not match). */
        async source(content: string, options: { inactive?: boolean; chapterId?: string } = {}) {
            return (await prisma.storyEpisode.create({
                data: {
                    novelId,
                    sourceKind: options.chapterId ? 'CHAPTER_SUMMARY' : 'MANUAL',
                    sourceChapterId: options.chapterId,
                    content,
                    contentHash: content,
                    ...(options.inactive ? { inactiveAt: new Date(), inactiveReason: 'SUPERSEDED' } : {}),
                },
            })).id
        },
        async fact(input: {
            subjectEntityId: string
            category: string
            factText: string
            from?: string
            to?: string
            sources: string[]
        }) {
            const fact = await prisma.storyFact.create({
                data: {
                    novelId,
                    subjectEntityId: input.subjectEntityId,
                    category: input.category,
                    factText: input.factText,
                    validFromMomentId: input.from ?? null,
                    validToMomentId: input.to ?? null,
                },
            })
            for (const episodeId of input.sources) {
                await prisma.storyFactEvidence.create({ data: { factId: fact.id, episodeId } })
            }
            return fact.id
        },
    }
}

type SearchResult = Awaited<ReturnType<typeof searchNovelStoryGraph>>
const factTexts = (result: SearchResult) => result.results.flatMap((item) => item.kind === 'fact' ? [item.fact.factText] : [])
const sortedFactTexts = (result: SearchResult) => factTexts(result).sort()

async function setUp(t: TestContext, settings: Parameters<typeof createNovel>[2] = {}, baseUrl: string | null = null) {
    const prisma = await openTestDatabase(t)
    const ownerId = await createOwner(prisma, baseUrl)
    const novelId = await createNovel(prisma, ownerId, settings)
    const search = (query: string, options: { atMomentId?: string; afterMomentId?: string; topK?: number } = {}) =>
        searchNovelStoryGraph(prisma, { ownerId, novelId, query, topK: 50, ...options })
    return { prisma, ownerId, novelId, search, add: ledger(prisma, novelId) }
}

describe('which facts a search finds', () => {
    test('without a moment, states that have ended come after everything else', async (t) => {
        const { search, add } = await setUp(t)
        const before = await add.moment('入门')
        const after = await add.moment('拜师')
        const linYu = await add.entity('林羽')
        const source = await add.source('作者确认')
        // The old home matches the question better word for word.
        await add.fact({ subjectEntityId: linYu, category: 'LOCATION', factText: '林羽住在草药堂，每晚住在草药堂后院', from: before, to: after, sources: [source] })
        await add.fact({ subjectEntityId: linYu, category: 'LOCATION', factText: '林羽住在青云宗', from: after, sources: [source] })
        await add.fact({ subjectEntityId: linYu, category: 'EVENT', factText: '林羽在拜师那天搬家', from: after, sources: [source] })

        const result = await search('林羽住在哪里')
        const texts = factTexts(result)
        assert.equal(texts.at(-1), '林羽住在草药堂，每晚住在草药堂后院')
        assert.deepEqual(texts.slice(0, -1).sort(), ['林羽住在青云宗', '林羽在拜师那天搬家'].sort())
        assert.equal(result.results.at(-1)?.kind, 'fact')
    })

    test('at a moment, states that hold then and events up to then; after a moment, what starts later', async (t) => {
        const { search, add } = await setUp(t)
        const first = await add.moment('入门')
        const auction = await add.moment('拍卖会')
        const leaving = await add.moment('下山')
        const linYu = await add.entity('林羽')
        const source = await add.source('作者确认')
        const fact = (factText: string, category: string, from?: string, to?: string) =>
            add.fact({ subjectEntityId: linYu, category, factText, from, to, sources: [source] })
        await fact('林羽持有十枚灵石', 'POSSESSION', first, auction)
        await fact('林羽持有七十枚灵石', 'POSSESSION', auction)
        await fact('林羽持有百枚灵石', 'POSSESSION', leaving)
        await fact('林羽一直欠苏雪灵石', 'RELATION')
        await fact('林羽入门时领到灵石', 'EVENT', first)
        await fact('林羽在拍卖会上花掉灵石', 'EVENT', auction)
        await fact('林羽下山时丢了灵石', 'EVENT', leaving)

        assert.deepEqual(sortedFactTexts(await search('灵石', { atMomentId: auction })), [
            '林羽持有七十枚灵石',
            '林羽一直欠苏雪灵石',
            '林羽入门时领到灵石',
            '林羽在拍卖会上花掉灵石',
        ].sort())
        assert.deepEqual(sortedFactTexts(await search('灵石', { afterMomentId: auction })), ['林羽持有百枚灵石', '林羽下山时丢了灵石'].sort())
        const everything = factTexts(await search('灵石'))
        assert.equal(everything.length, 7)
        assert.equal(everything.at(-1), '林羽持有十枚灵石')
        await assert.rejects(search('灵石', { atMomentId: 'gone' }), /Story moment not found/)
    })

    test('facts without a source and sources that no longer count are never found', async (t) => {
        const { prisma, novelId, search, add } = await setUp(t)
        const linYu = await add.entity('林羽')
        const counts = await add.source('作者确认：林羽有一把铁剑')
        const replaced = await add.source('旧摘要：林羽有一把木剑', { inactive: true })
        await add.fact({ subjectEntityId: linYu, category: 'POSSESSION', factText: '林羽有一把铁剑', sources: [counts] })
        await add.fact({ subjectEntityId: linYu, category: 'POSSESSION', factText: '林羽有一把木剑', sources: [replaced] })
        await add.fact({ subjectEntityId: linYu, category: 'POSSESSION', factText: '林羽有一把竹剑', sources: [] })

        const result = await search('林羽 剑')
        assert.deepEqual(factTexts(result), ['林羽有一把铁剑'])
        assert.deepEqual(result.results.flatMap((item) => item.kind === 'episode' ? [item.episode.id] : []), [counts])
        // A replaced source is not even indexed, so it is never embedded either.
        assert.equal(await prisma.storyRetrievalIndex.count({ where: { novelId, sourceId: replaced } }), 0)
    })

    test('the search text holds names, aliases, summaries, sentences and values, but no codes', async (t) => {
        const { prisma, novelId, search, add } = await setUp(t)
        const linYu = await add.entity('林羽', '青云宗外门弟子')
        await prisma.storyEntityAlias.create({ data: { novelId, entityId: linYu, alias: '小羽', normalizedAlias: '小羽' } })
        const suXue = await add.entity('苏雪')
        const source = await add.source('作者确认')
        const factId = await add.fact({ subjectEntityId: linYu, category: 'RELATION', factText: '林羽拜苏雪为师', sources: [source] })
        await prisma.storyFact.update({ where: { id: factId }, data: { objectEntityId: suXue, objectValue: '师徒' } })

        await search('林羽')
        const rows = await prisma.storyRetrievalIndex.findMany({ where: { novelId }, select: { sourceId: true, searchText: true } })
        const text = (sourceId: string) => rows.find((row) => row.sourceId === sourceId)?.searchText
        assert.equal(text(linYu), '林羽 小羽 青云宗外门弟子')
        assert.equal(text(factId), '林羽拜苏雪为师 林羽 苏雪 师徒')
    })
})

test('a fact comes back in the slim shape, marked when the summary it was read from has changed since', async (t) => {
    const { prisma, novelId, search, add } = await setUp(t)
    const chapter = await prisma.chapter.create({ data: { novelId, title: '夜谈', order: 1, summary: '林羽夜访苏雪，二人和好。' } })
    const linYu = await add.entity('林羽')
    const suXue = await add.entity('苏雪')
    const changed = await add.source('林羽夜访苏雪。', { chapterId: chapter.id })
    const author = await add.source('作者确认')
    const staleId = await add.fact({ subjectEntityId: linYu, category: 'RELATION', factText: '林羽与苏雪交好', sources: [changed] })
    await prisma.storyFact.update({ where: { id: staleId }, data: { objectEntityId: suXue, objectValue: '旧识' } })
    const confirmedId = await add.fact({ subjectEntityId: linYu, category: 'TRAIT', factText: '林羽与人交好不记仇', sources: [changed, author] })

    const facts = (await search('交好')).results.flatMap((item) => item.kind === 'fact' ? [item.fact] : [])
    assert.deepEqual(facts.find((fact) => fact.id === staleId), {
        id: staleId,
        category: 'RELATION',
        subjectEntityId: linYu,
        subject: '林羽',
        objectEntityId: suXue,
        object: '苏雪',
        value: '旧识',
        factText: '林羽与苏雪交好',
        validFrom: null,
        validTo: null,
        episodeIds: [changed],
        stale: true,
    })
    // Another source still holds as it was read, so this one is not stale.
    assert.equal(facts.find((fact) => fact.id === confirmedId)?.stale, undefined)
})

describe('neighbours of a hit', () => {
    test('a hit brings at most five neighbours, and states that still hold before ended ones', async (t) => {
        const { search, add } = await setUp(t)
        const before = await add.moment('入门')
        const after = await add.moment('拜师')
        // Only the entity's summary matches the question; its facts come in as neighbours only.
        const linYu = await add.entity('林羽', '青云宗外门弟子')
        const source = await add.source('作者确认')
        await add.fact({ subjectEntityId: linYu, category: 'LOCATION', factText: '林羽住在草药堂', from: before, to: after, sources: [source] })
        for (const factText of ['林羽爱喝茶', '林羽怕黑', '林羽会写字', '林羽左手持剑', '林羽每天早起', '林羽不吃辣', '林羽擅长下棋']) {
            await add.fact({ subjectEntityId: linYu, category: 'TRAIT', factText, sources: [source] })
        }

        const result = await search('青云宗外门弟子')
        const [first] = result.results
        assert.equal(first.kind === 'entity' ? first.entity.id : null, linYu)
        const texts = factTexts(result)
        assert.equal(texts.length, 5)
        assert.ok(!texts.includes('林羽住在草药堂'))
    })

    test('the neighbours of each hit are its most relevant ones, ended states last, none taken twice', () => {
        const neighbours: Record<string, string[]> = {
            first: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'a'],
            second: ['a', 'x', 'y'],
        }
        const selected = selectStoryNeighbours({
            hits: ['first', 'second', 'none'],
            neighboursOf: (id) => neighbours[id] ?? [],
            relevance: new Map([['a', 0.5], ['b', 0.1], ['c', 0.9], ['d', 0.3], ['e', 0.2], ['f', 0.8], ['y', 0.4]]),
            ended: new Set(['f']),
        })
        // f is relevant but has ended; g is not relevant at all. a is taken by the first hit already.
        assert.deepEqual(selected, ['c', 'a', 'd', 'e', 'b', 'y', 'x'])
    })
})

describe('embedding the candidates before ranking', () => {
    async function withModel(t: TestContext, settings: Parameters<typeof createNovel>[2]) {
        let failing = false
        const server = await startModelServer(t, async (request) => {
            if (failing && request.url === '/v1/embeddings') return { status: 500, body: { error: { message: 'upstream down' } } }
        })
        const setup = await setUp(t, { retrievalEmbeddingEnabled: true, ...settings }, server.baseUrl)
        const linYu = await setup.add.entity('林羽', '青云宗外门弟子')
        const source = await setup.add.source('作者确认林羽拜师')
        await setup.add.fact({ subjectEntityId: linYu, category: 'RELATION', factText: '林羽拜苏雪为师', sources: [source] })
        return { ...setup, server, fail: () => { failing = true } }
    }
    const inputs = (requests: Array<{ body: { input?: string[] } }>) => requests.map((request) => [...(request.body.input ?? [])].sort())

    test('with both switches on, the few rows that need it are embedded first and used', async (t) => {
        const { prisma, novelId, search, server } = await withModel(t, {})
        const result = await search('林羽')
        assert.deepEqual(inputs(server.requests), [['林羽 青云宗外门弟子', '林羽拜苏雪为师 林羽', '作者确认林羽拜师'].sort(), ['林羽']])
        assert.equal(result.modes.embeddingUsed, true)
        assert.deepEqual(result.warnings, [])
        assert.equal(await prisma.storyRetrievalIndex.count({ where: { novelId, embeddingHash: null } }), 0)

        // Fresh rows are not embedded again: only the question is.
        server.requests.length = 0
        await search('林羽')
        assert.deepEqual(inputs(server.requests), [['林羽']])
    })

    test('nothing is embedded before ranking with automatic embedding off', async (t) => {
        const { prisma, novelId, search, server } = await withModel(t, { retrievalAutoEmbedding: false })
        const result = await search('林羽')
        // No row has a vector, so the question is not embedded either.
        assert.deepEqual(server.requests, [])
        assert.equal(result.modes.embeddingUsed, false)
        assert.equal(await prisma.storyRetrievalIndex.count({ where: { novelId, embeddingHash: { not: null } } }), 0)
        assert.ok(factTexts(result).includes('林羽拜苏雪为师'))
    })

    test('nothing is embedded before ranking when more than 64 rows would need it', async (t) => {
        const { search, server, add } = await withModel(t, {})
        for (let index = 0; index < 62; index += 1) await add.entity(`弟子${index}`)
        // 3 rows from the set-up and 62 entities.
        const result = await search('林羽')
        assert.deepEqual(server.requests, [])
        assert.equal(result.modes.embeddingUsed, false)
    })

    test('a provider failure becomes a warning and the search goes on', async (t) => {
        const { prisma, novelId, search, fail } = await withModel(t, {})
        fail()
        const result = await search('林羽')
        assert.deepEqual(result.warnings, ['Story graph embeddings could not be brought up to date: upstream down'])
        assert.ok(factTexts(result).includes('林羽拜苏雪为师'))
        assert.equal(await prisma.storyRetrievalIndex.count({ where: { novelId, embeddingError: 'upstream down' } }), 3)
    })
})
