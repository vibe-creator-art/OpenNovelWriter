/* eslint-disable @typescript-eslint/no-require-imports */
// The Story State tools over a mocked server core: what each tool accepts, what it hands the core, and what
// it returns to the model. story-state-ledger.test.cjs runs the same tools against a real database.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner, jiti } = require('./test-harness.cjs')

const { STORED_STORY_FACT_CATEGORIES, STORY_FACT_CATEGORIES } = jiti('@/lib/story-state-model')

const MOMENT = { id: 'm1', label: '奥瑞利亚纪年 1902 年春', storyOrder: 0 }
const ENTITY = (id, name, extra = {}) => ({
    id, name, kind: 'CHARACTER', summary: null, termId: null, novelId: 'novel', normalizedName: name, createdAt: new Date(), updatedAt: new Date(), aliases: [], ...extra,
})
/** A fact the way queryStoryFacts returns it: with its entities, moments, and sources with their sync status. */
const FACT = (id, subject, object, extra = {}) => ({
    id, novelId: 'novel', category: 'LOCATION', subjectEntityId: subject.id, subjectEntity: subject,
    objectEntityId: object?.id ?? null, objectEntity: object ?? null, objectValue: object ? null : '重伤',
    factText: `${subject.name}在${object?.name ?? '重伤状态'}。`, closedByEpisodeId: null,
    validFromMomentId: 'm1', validFromMoment: MOMENT, validToMomentId: null, validToMoment: null,
    evidence: [
        { episode: { id: 'ep1', inactiveAt: null, syncStatus: 'fresh', contentHash: 'c'.repeat(64), sourceChapter: { summary: '摘'.repeat(400) } } },
        { episode: { id: 'ep0', inactiveAt: new Date(), syncStatus: 'inactive', contentHash: 'd'.repeat(64), sourceChapter: { summary: '旧'.repeat(400) } } },
    ],
    sourced: true, stale: false, createdAt: new Date(), ...extra,
})
const PENDING = {
    outdatedSources: [{
        sourceId: 'ep7', chapter: { id: 'c3', title: '夜谈', number: 3 }, syncStatus: 'outdated', referenceMomentId: 'm1',
        content: '旧摘要', chapterSummary: '新摘要', factCount: 2,
    }],
    chapters: { withSummary: 5, recorded: 3 },
    unrecordedChapters: [{ id: 'c4', title: '出谷', number: 4 }, { id: 'c5', title: '东石谷', number: 5 }],
    unsourcedFacts: [{ id: 'f9', category: 'OTHER', subjectEntityId: 'e1', subject: '林羽', factText: '林羽在。', formerSources: [{ sourceId: 'ep2', kind: 'CHAPTER_SUMMARY', chapter: { id: 'c2', title: '雨夜', number: 2 } }] }],
    uncategorizedFactCount: 7,
    duplicateEntities: [[{ id: 'e1', name: '林羽', kind: 'CHARACTER', termId: 't1', factCount: 4 }, { id: 'e8', name: '林羽', kind: 'CHARACTER', termId: null, factCount: 1 }]],
}
const WRITE_RESULT = {
    episodeId: 'ep10', revised: true, attachedFactIds: ['f1', 'f2'], createdFactIds: ['f2'], createdEntities: [{ id: 'e5', name: '魏无极', kind: 'CHARACTER' }],
    closedFactIds: ['f3'], droppedFactIds: ['f4'], deletedFactIds: ['f4'], reopenedFactIds: [], lostSourceFactIds: ['f6'], carriedFactIds: ['f1'],
}

function storyState(t, { entities = [], facts = [], moments = [MOMENT], pending = PENDING, factTotal } = {}) {
    const workspace = createSessionWorkspace(t)
    const seen = { calls: [], entityQueries: [], momentQueries: [], refreshed: 0, embedding: [] }
    const record = (name, result) => async (_db, input) => {
        seen.calls.push([name, input])
        return typeof result === 'function' ? result(input) : result
    }
    const prisma = {
        storyMoment: {
            count: async () => moments.length,
            findMany: async (query) => {
                seen.momentQueries.push(query)
                return [...moments].sort((a, b) => b.storyOrder - a.storyOrder).slice(0, query.take)
            },
            findFirst: async (query) => [...moments]
                .filter((moment) => moment.id !== query.where.id.not)
                .sort((a, b) => b.storyOrder - a.storyOrder)[0] ?? null,
        },
        storyEntity: {
            findMany: async (query) => { seen.entityQueries.push(query); return entities.slice(0, query.take) },
            count: async () => entities.length,
            findFirst: async (query) => entities.find((entity) => entity.id === query.where.id) ?? null,
        },
    }
    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma },
            '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
            '@/lib/server/novel-workspace': { syncNovelWorkspaceStoryState: async (ownerId, novelId) => { seen.refreshed += 1; seen.refreshedFor = [ownerId, novelId] } },
            '@/lib/server/retrieval-auto-embedding': { scheduleNovelEmbeddingUpdate: (input) => { seen.embedding.push(input) } },
            '@/lib/server/story-state': {
                MAX_STORY_FACT_BATCH: 100,
                normalizeStoryName: (value) => value.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ''),
                queryStoryFacts: record('queryStoryFacts', (input) => ({ facts: input.limit ? facts.slice(0, input.limit) : facts, total: factTotal ?? facts.length })),
                getStoryStatePending: record('getStoryStatePending', pending),
                createStoryMoment: record('createStoryMoment', (input) => ({ id: 'm9', label: input.label, storyOrder: 3, sourceChapterId: input.sourceChapterId ?? null })),
                editStoryMoment: record('editStoryMoment', (input) => ({ id: input.momentId, label: input.label ?? '旧名', storyOrder: 1, sourceChapterId: 'c1' })),
                deleteStoryMoment: record('deleteStoryMoment', (input) => ({ id: input.momentId })),
                upsertStoryEntity: record('upsertStoryEntity', (input) => ({
                    entity: ENTITY('e1', '林羽', { summary: '一段很长的简介', termId: input.termId ?? null, aliases: [{ id: 'a1', alias: '小羽', normalizedAlias: '小羽', createdAt: new Date() }] }),
                    created: !input.entityId,
                })),
                mergeStoryEntities: record('mergeStoryEntities', ENTITY('e1', '林羽')),
                deleteStoryEntity: record('deleteStoryEntity', (input) => ({ id: input.entityId, deletedFactIds: input.entityId === 'e8' ? ['f7'] : [] })),
                syncChapterStoryEpisode: record('syncChapterStoryEpisode', WRITE_RESULT),
                assertManualStoryEpisode: record('assertManualStoryEpisode', { ...WRITE_RESULT, revised: false, droppedFactIds: [], deletedFactIds: [], lostSourceFactIds: [], carriedFactIds: [] }),
                retractManualStoryEpisode: record('retractManualStoryEpisode', (input) => ({ episodeId: input.episodeId, reopenedFactIds: ['f3'], lostSourceFactIds: ['f2'] })),
                // Refuses the edits of facts whose id starts with "no".
                editStoryFacts: record('editStoryFacts', (input) => ({
                    editedFactIds: input.edits.filter((edit) => !edit.factId.startsWith('no')).map((edit) => edit.factId),
                    failed: input.edits.flatMap((edit, index) => (edit.factId.startsWith('no') ? [{ index, error: `factId: story fact ${edit.factId} was not found in this novel.` }] : [])),
                    createdEntities: input.edits.some((edit) => edit.subjectKind) ? [{ id: 'e5', name: '洛海瑶', kind: 'CHARACTER' }] : [],
                })),
                deleteStoryFacts: record('deleteStoryFacts', (input) => ({ deletedFactIds: input.factIds })),
            },
        },
        real: ['@/lib/server/story-shapes'],
    })
    const tools = createToolRunner(load, workspace.context, load('lib/server/agent/tools/story-state.ts').createStoryStateTools)
    const callsOf = (name) => seen.calls.filter(([called]) => called === name).map(([, input]) => input)
    return { tools, seen, callsOf }
}

const scope = { ownerId: 'owner', novelId: 'novel' }

const WRITES = {
    create_story_moment: { label: '次日' },
    edit_story_moment: { momentId: 'm1', label: '新名' },
    delete_story_moment: { momentId: 'm1' },
    upsert_story_entity: { name: '林羽', kind: 'CHARACTER' },
    merge_story_entities: { fromEntityId: 'e8', intoEntityId: 'e1' },
    delete_story_entity: { entityId: 'e8' },
    sync_chapter_story_episode: { chapterId: 'c1', facts: [] },
    assert_story_facts: { content: '林羽是林家遗孤。', facts: [{ subject: '林羽', category: 'IDENTITY', factText: '林羽是林家遗孤。' }] },
    retract_story_episode: { episodeId: 'ep10' },
    edit_story_facts: { edits: [{ factId: 'f1', category: 'EVENT' }] },
    delete_story_facts: { factIds: ['f1'] },
}

test('twelve tools look after the ledger: one reads, eleven write; the ones that remove something are marked destructive', (t) => {
    const { tools } = storyState(t)
    assert.deepEqual(tools.specs.map((spec) => spec.name).sort(), ['inspect_story_ledger', ...Object.keys(WRITES)].sort())
    for (const spec of tools.specs) {
        assert.equal(spec.readOnly === true, spec.name === 'inspect_story_ledger', spec.name)
        assert.ok(spec.keywords && /[一-鿿]/u.test(spec.keywords), `${spec.name} has Chinese keywords`)
        assert.doesNotMatch(`${spec.description} ${JSON.stringify(spec.parameters)}`, /predicateKey|invalidate|INVALIDATES|credible|includeHistory|targetMomentId|outdatedOnly|facts-active|alias_source|sourceKind/i, spec.name)
    }
    const destructive = tools.specs.filter((spec) => spec.destructive).map((spec) => spec.name).sort()
    assert.deepEqual(destructive, ['delete_story_entity', 'delete_story_facts', 'delete_story_moment', 'merge_story_entities', 'retract_story_episode'])
})

test('reading takes the 13 stored categories; writing takes the 12 that can be written', (t) => {
    const { tools } = storyState(t)
    const parameters = (name) => tools.tool(name).parameters
    assert.deepEqual(parameters('inspect_story_ledger').properties.category.enum, [...STORED_STORY_FACT_CATEGORIES])
    assert.equal(STORED_STORY_FACT_CATEGORIES.length, 13)
    assert.equal(STORY_FACT_CATEGORIES.length, 12)
    for (const name of ['sync_chapter_story_episode', 'assert_story_facts']) {
        const [reference, created] = parameters(name).properties.facts.items.oneOf
        assert.deepEqual(reference.required, ['factId'], name)
        assert.deepEqual(created.properties.category.enum, [...STORY_FACT_CATEGORIES], name)
        assert.deepEqual(created.required, ['category', 'factText'], name)
    }
    const edit = parameters('edit_story_facts').properties.edits
    assert.deepEqual(edit.items.properties.category.enum, [...STORY_FACT_CATEGORIES])
    assert.deepEqual([edit.minItems, edit.maxItems], [1, 100])
    assert.deepEqual(edit.items.properties.validToMomentId.type, ['string', 'null'])
    assert.deepEqual(parameters('delete_story_facts').properties.factIds.maxItems, 100)
    assert.deepEqual(parameters('create_story_moment').properties.position.enum, ['end', 'start'])
    assert.deepEqual(parameters('edit_story_moment').properties.position.enum, ['start', 'end'])
})

test('by default it returns what holds now: slim facts, entities for an overview and pending counts, no moments', async (t) => {
    const lin = ENTITY('e1', '林羽', { summary: '青云宗弟子', termId: 'term-1', aliases: [{ id: 'a1', alias: '小羽', normalizedAlias: '小羽', createdAt: new Date() }] })
    const inn = ENTITY('e2', '云烟客栈', { kind: 'LOCATION' })
    const f = storyState(t, {
        entities: [lin, inn],
        facts: [FACT('f1', lin, inn), FACT('f2', lin, null, { category: 'CONDITION', evidence: [{ episode: { id: 'ep1', inactiveAt: null, syncStatus: 'outdated' } }] })],
    })
    const result = await f.tools.call('inspect_story_ledger', {})
    assert.deepEqual(result, {
        ok: true,
        entities: [
            { id: 'e1', name: '林羽', kind: 'CHARACTER', summary: '青云宗弟子', termId: 'term-1', aliases: ['小羽'] },
            { id: 'e2', name: '云烟客栈', kind: 'LOCATION' },
        ],
        facts: [
            {
                id: 'f1', category: 'LOCATION', subjectEntityId: 'e1', subject: '林羽', objectEntityId: 'e2', object: '云烟客栈',
                factText: '林羽在云烟客栈。', validFrom: { id: 'm1', label: '奥瑞利亚纪年 1902 年春' }, validTo: null, episodeIds: ['ep1'],
            },
            {
                id: 'f2', category: 'CONDITION', subjectEntityId: 'e1', subject: '林羽', value: '重伤',
                factText: '林羽在重伤状态。', validFrom: { id: 'm1', label: '奥瑞利亚纪年 1902 年春' }, validTo: null, episodeIds: ['ep1'], stale: true,
            },
        ],
        pending: { outdatedSourceCount: 1, unsourcedFactCount: 1, uncategorizedFactCount: 7, duplicateEntityGroupCount: 1, chapters: { withSummary: 5, recorded: 3 } },
    })
    assert.doesNotMatch(JSON.stringify(result), /摘摘|contentHash|normalizedName|createdAt|novelId|旧摘要/)
    assert.deepEqual(f.callsOf('queryStoryFacts'), [{ ...scope, entityIds: undefined, category: undefined, atMomentId: undefined, episodeId: undefined, includeEnded: undefined, includeUnsourced: undefined, limit: undefined }])
})

test('a name search returns the entities it found and asks only for their facts; finding none asks for no facts', async (t) => {
    const lin = ENTITY('e1', '林羽')
    const f = storyState(t, { entities: [lin], facts: [FACT('f1', lin, null)] })
    const result = await f.tools.call('inspect_story_ledger', { query: ' 林 羽 ' })
    assert.deepEqual(result.entities.map((entity) => entity.id), ['e1'])
    assert.deepEqual(f.seen.entityQueries[0].where.OR, [
        { normalizedName: { contains: '林羽' } },
        { aliases: { some: { normalizedAlias: { contains: '林羽' } } } },
    ])
    assert.equal(f.seen.entityQueries[0].take, 50)
    assert.deepEqual(f.callsOf('queryStoryFacts')[0].entityIds, ['e1'])

    const none = storyState(t, { entities: [], facts: [FACT('f1', lin, null)] })
    const empty = await none.tools.call('inspect_story_ledger', { query: '无名' })
    assert.deepEqual([empty.entities, empty.facts], [[], []])
    assert.equal(none.callsOf('queryStoryFacts').length, 0)
    assert.match(await none.tools.fail('inspect_story_ledger', { query: ' 。' }), /letters or digits/)
})

test('a filter on category, moment or source asks about facts and passes through; contradictions are refused', async (t) => {
    const lin = ENTITY('e1', '林羽')
    const f = storyState(t, { entities: [lin], facts: [FACT('f1', lin, null)] })
    for (const args of [{ category: 'UNCATEGORIZED', includeEnded: true, includeUnsourced: true, factLimit: 100 }, { atMomentId: 'm1' }, { episodeId: 'ep7', category: 'EVENT' }]) {
        const result = await f.tools.call('inspect_story_ledger', args)
        assert.equal(Object.hasOwn(result, 'entities'), false, JSON.stringify(args))
        const passed = f.callsOf('queryStoryFacts').at(-1)
        for (const [key, value] of Object.entries(args)) assert.equal(passed[key === 'factLimit' ? 'limit' : key], value, key)
    }
    assert.equal(f.seen.entityQueries.length, 0)
    const one = await f.tools.call('inspect_story_ledger', { entityId: 'e1', category: 'LOCATION' })
    assert.deepEqual(one.entities.map((entity) => entity.id), ['e1'])
    assert.deepEqual(f.callsOf('queryStoryFacts').at(-1).entityIds, ['e1'])

    assert.match(await f.tools.fail('inspect_story_ledger', { entityId: 'nobody' }), /Story entity nobody was not found/)
    assert.match(await f.tools.fail('inspect_story_ledger', { atMomentId: 'm1', includeEnded: true }), /not both/)
    assert.match(await f.tools.fail('inspect_story_ledger', { category: 'LOCATED_AT' }), /category: must be one of LOCATION, .*UNCATEGORIZED/)
    for (const args of [{ factLimit: 0 }, { factLimit: 201 }, { momentLimit: 501 }, { novelId: 'novel' }, { predicateKey: 'STATUS' }, { includeHistory: true }]) {
        await f.tools.fail('inspect_story_ledger', args)
    }
})

test('moments come back only when asked for: the latest ones, in story order, with the total when some were left out', async (t) => {
    const moments = Array.from({ length: 60 }, (_, index) => ({ id: `m${index + 1}`, label: `第 ${index + 1} 天`, storyOrder: index }))
    const f = storyState(t, { moments })
    const none = await f.tools.call('inspect_story_ledger', {})
    assert.deepEqual([Object.hasOwn(none, 'moments'), Object.hasOwn(none, 'momentTotal'), f.seen.momentQueries.length], [false, false, 0])
    const result = await f.tools.call('inspect_story_ledger', { momentLimit: 40 })
    assert.deepEqual([result.moments.length, result.moments[0].id, result.moments.at(-1).id, result.momentTotal], [40, 'm21', 'm60', 60])
    const all = await f.tools.call('inspect_story_ledger', { momentLimit: 100 })
    assert.deepEqual([all.moments.length, Object.hasOwn(all, 'momentTotal')], [60, false])
})

test('brief keeps of each fact what filing needs', async (t) => {
    const lin = ENTITY('e1', '林羽')
    const f = storyState(t, { facts: [FACT('f1', lin, ENTITY('e2', '云烟客栈')), FACT('f2', lin, null, { evidence: [] })], factTotal: 9 })
    const result = await f.tools.call('inspect_story_ledger', { category: 'UNCATEGORIZED', includeUnsourced: true, brief: true, factLimit: 2 })
    assert.deepEqual([result.facts, result.factTotal], [[
        { id: 'f1', subject: '林羽', factText: '林羽在云烟客栈。' },
        { id: 'f2', subject: '林羽', factText: '林羽在重伤状态。' },
    ], 9])
    assert.match(await f.tools.fail('inspect_story_ledger', { pendingOnly: true, brief: true }), /leave out brief/)
})

test('facts cut by factLimit, or by the size of the result, come with factTotal and the result stays whole JSON', async (t) => {
    const lin = ENTITY('e1', '林羽')
    const many = Array.from({ length: 150 }, (_, index) => FACT(`f${index}`, lin, null, { factText: `${'很长的一句话'.repeat(20)}${index}` }))
    const cut = storyState(t, { facts: many.slice(0, 10), factTotal: 37 })
    const limited = await cut.tools.call('inspect_story_ledger', { category: 'OTHER', factLimit: 10 })
    assert.deepEqual([limited.facts.length, limited.factTotal], [10, 37])

    const f = storyState(t, { facts: many })
    const text = (await f.tools.tool('inspect_story_ledger').execute('call', { category: 'OTHER' })).content[0].text
    assert.doesNotMatch(text, /\[Cut off/)
    const result = JSON.parse(text)
    assert.ok(result.facts.length > 0 && result.facts.length < 150, String(result.facts.length))
    assert.equal(result.factTotal, 150)
    assert.ok(result.pending)
})

test('pendingOnly returns the pending detail under the core\'s own field names, alone', async (t) => {
    const f = storyState(t)
    const result = await f.tools.call('inspect_story_ledger', { pendingOnly: true })
    assert.deepEqual(result, { ok: true, pending: PENDING })
    // Counts and the short lists come first, so a long result loses the long lists last.
    assert.deepEqual(Object.keys(result.pending), ['chapters', 'uncategorizedFactCount', 'outdatedSources', 'duplicateEntities', 'unsourcedFacts', 'unrecordedChapters'])
    assert.deepEqual([f.callsOf('queryStoryFacts').length, f.seen.momentQueries.length, f.seen.entityQueries.length], [0, 0, 0])
    assert.match(await f.tools.fail('inspect_story_ledger', { pendingOnly: true, factLimit: 5 }), /pendingOnly returns the pending detail alone; leave out factLimit/)
})

test('a new moment goes last by default, first with position "start", after afterMomentId; never both', async (t) => {
    const f = storyState(t)
    assert.deepEqual(await f.tools.call('create_story_moment', { label: ' 次日 ' }), { ok: true, moment: { id: 'm9', label: '次日', storyOrder: 3 } })
    await f.tools.call('create_story_moment', { label: '序', position: 'start' })
    await f.tools.call('create_story_moment', { label: '尾', position: 'end' })
    await f.tools.call('create_story_moment', { label: '后', afterMomentId: 'm1', sourceChapterId: 'c1' })
    assert.deepEqual(f.callsOf('createStoryMoment').map(({ label, afterMomentId, atStart, sourceChapterId }) => [label, afterMomentId, atStart, sourceChapterId]), [
        ['次日', undefined, false, undefined],
        ['序', undefined, true, undefined],
        ['尾', undefined, false, undefined],
        ['后', 'm1', false, 'c1'],
    ])
    assert.match(await f.tools.fail('create_story_moment', { label: 'x', position: 'start', afterMomentId: 'm1' }), /either afterMomentId or position, not both/)
    assert.match(await f.tools.fail('create_story_moment', { label: 'x', position: 'middle' }), /position/)
    assert.match(await f.tools.fail('create_story_moment', { label: '  ' }), /label/)
})

test('a moment is renamed or moved; "end" moves it after the last other moment', async (t) => {
    const moments = [MOMENT, { id: 'm2', label: '乙', storyOrder: 1 }, { id: 'm3', label: '丙', storyOrder: 2 }]
    const f = storyState(t, { moments })
    assert.deepEqual(await f.tools.call('edit_story_moment', { momentId: 'm2', label: '乙（改）' }), { ok: true, moment: { id: 'm2', label: '乙（改）', storyOrder: 1, sourceChapterId: 'c1' } })
    await f.tools.call('edit_story_moment', { momentId: 'm3', position: 'start' })
    await f.tools.call('edit_story_moment', { momentId: 'm1', position: 'end' })
    await f.tools.call('edit_story_moment', { momentId: 'm3', position: 'end' })
    await f.tools.call('edit_story_moment', { momentId: 'm1', afterMomentId: 'm2' })
    assert.deepEqual(f.callsOf('editStoryMoment').map(({ momentId, label, afterMomentId, atStart }) => [momentId, label, afterMomentId, atStart]), [
        ['m2', '乙（改）', undefined, false],
        ['m3', undefined, undefined, true],
        ['m1', undefined, 'm3', false],
        ['m3', undefined, 'm2', false],
        ['m1', undefined, 'm2', false],
    ])
    assert.match(await f.tools.fail('edit_story_moment', { momentId: 'm1' }), /Pass label, afterMomentId or position/)
    assert.match(await f.tools.fail('edit_story_moment', { momentId: 'm1', position: 'end', afterMomentId: 'm2' }), /not both/)
    const alone = storyState(t)
    assert.match(await alone.tools.fail('edit_story_moment', { momentId: 'm1', position: 'end' }), /only moment/)
    assert.deepEqual(await f.tools.call('delete_story_moment', { momentId: 'm3' }), { ok: true, deletedMomentId: 'm3' })
})

test('entities: upsert passes only what was given and says which entity it was; merge and delete say what went', async (t) => {
    const f = storyState(t)
    const upserted = await f.tools.call('upsert_story_entity', { entityId: 'e1', summary: null, aliases: { add: ['小羽'], remove: ['羽儿'] } })
    assert.deepEqual(upserted, { ok: true, entityId: 'e1', name: '林羽', kind: 'CHARACTER', created: false, aliasCount: 1 })
    assert.deepEqual(f.callsOf('upsertStoryEntity')[0], { ...scope, entityId: 'e1', summary: null, aliases: { add: ['小羽'], remove: ['羽儿'] } })
    assert.equal((await f.tools.call('upsert_story_entity', { name: '苏雪', kind: 'CHARACTER', termId: null })).created, true)
    assert.deepEqual(f.callsOf('upsertStoryEntity')[1], { ...scope, name: '苏雪', kind: 'CHARACTER', termId: null })
    assert.match(await f.tools.fail('upsert_story_entity', { summary: 'x' }), /Pass entityId, or name/)
    assert.match(await f.tools.fail('upsert_story_entity', { name: '苏雪', kind: 'PERSON' }), /kind: must be one of CHARACTER/)
    assert.match(await f.tools.fail('upsert_story_entity', { entityId: 'e1', aliases: { add: ['x'], sourceKind: 'MANUAL' } }), /aliases: Unrecognized key/)

    assert.deepEqual(await f.tools.call('merge_story_entities', { fromEntityId: 'e8', intoEntityId: 'e1' }), { ok: true, intoEntityId: 'e1', name: '林羽', mergedEntityId: 'e8' })
    assert.deepEqual(await f.tools.call('delete_story_entity', { entityId: 'e8' }), { ok: true, deletedEntityId: 'e8', deletedFactCount: 1 })
    assert.deepEqual(await f.tools.call('delete_story_entity', { entityId: 'e9' }), { ok: true, deletedEntityId: 'e9' })
    assert.equal((await f.tools.call('upsert_story_entity', { entityId: 'e1', termId: 't1' })).termId, 't1')
})

test('sync_chapter_story_episode passes facts by name or id, closures, drops and carryOver, and returns a receipt', async (t) => {
    const f = storyState(t)
    const args = {
        chapterId: 'c1',
        referenceMomentId: 'm1',
        facts: [
            { factId: 'f1' },
            { subject: '洛海瑶', category: 'RELATION', object: '魏无极', objectKind: 'CHARACTER', objectValue: '师徒', factText: '洛海瑶拜魏无极为师。', validFromMomentId: 'm1' },
        ],
        closeFacts: [{ factId: 'f3', validToMomentId: 'm1' }],
        dropFactIds: ['f4'],
        carryOver: true,
    }
    // Counts for what the call itself named, ids only for what is new or needs another look, nothing for what did not happen.
    assert.deepEqual(await f.tools.call('sync_chapter_story_episode', args), {
        ok: true, episodeId: 'ep10', revised: true, attachedCount: 2, carriedCount: 1, closedCount: 1, droppedCount: 1, deletedCount: 1,
        createdFactIds: ['f2'], createdEntities: [{ id: 'e5', name: '魏无极', kind: 'CHARACTER' }], lostSourceFactIds: ['f6'],
    })
    assert.deepEqual(f.callsOf('syncChapterStoryEpisode')[0], { ...scope, ...args })
    assert.deepEqual(f.seen.embedding.at(-1), { ...scope, story: true, chapterIds: ['c1'] })

    // facts may be left out (nothing new) and default to none.
    await f.tools.call('sync_chapter_story_episode', { chapterId: 'c1', carryOver: true })
    assert.deepEqual(f.callsOf('syncChapterStoryEpisode')[1].facts, [])

    const fail = (facts) => f.tools.fail('sync_chapter_story_episode', { chapterId: 'c1', facts })
    assert.match(await fail([{ factId: 'f1', factText: '改一下' }]), /facts\[0\]: \{ factId \} attaches that fact as it is, so leave out factText\. To change a fact use edit_story_facts/)
    assert.match(await fail([{ subject: '洛海瑶', category: 'UNCATEGORIZED', factText: 'x' }]), /facts\[0\]\.category: must be one of LOCATION, .*OTHER\. UNCATEGORIZED can be searched for but not written/)
    assert.match(await fail([{ subject: '洛海瑶', predicateKey: 'LOCATED_AT', category: 'LOCATION', factText: 'x' }]), /facts\[0\]: Unrecognized key: "predicateKey"/)
    assert.match(await fail([{ factId: 'f1' }, { subject: '洛海瑶', category: 'LOCATION' }]), /facts\[1\]\.factText/)
    assert.match(await f.tools.fail('sync_chapter_story_episode', { chapterId: 'c1', facts: [], invalidateFactIds: ['f1'] }), /invalidateFactIds/)
    assert.match(await f.tools.fail('sync_chapter_story_episode', { chapterId: 'c1', facts: [], closeFacts: [{ factId: 'f3' }] }), /closeFacts\[0\]\.validToMomentId/)
    assert.equal(f.callsOf('syncChapterStoryEpisode').length, 2)
})

test('assert_story_facts returns what an author\'s statement did, without the chapter-only lists; retract says what changed', async (t) => {
    const f = storyState(t)
    const result = await f.tools.call('assert_story_facts', {
        content: '林叔其实是洛天河的师弟。',
        facts: [{ subject: '林叔', category: 'RELATION', object: '洛天河', objectValue: '师兄弟', factText: '林叔是洛天河的师弟。' }],
    })
    assert.deepEqual(result, {
        ok: true, episodeId: 'ep10', attachedCount: 2, closedCount: 1, createdFactIds: ['f2'], createdEntities: [{ id: 'e5', name: '魏无极', kind: 'CHARACTER' }],
    })
    assert.equal(f.callsOf('assertManualStoryEpisode')[0].content, '林叔其实是洛天河的师弟。')
    assert.match(await f.tools.fail('assert_story_facts', { facts: [] }), /content/)
    assert.match(await f.tools.fail('assert_story_facts', { content: 'x', facts: [], dropFactIds: ['f1'] }), /dropFactIds/)
    assert.deepEqual(f.seen.embedding.at(-1), { ...scope, story: true })

    assert.deepEqual(await f.tools.call('retract_story_episode', { episodeId: 'ep10' }), { ok: true, episodeId: 'ep10', reopenedFactIds: ['f3'], lostSourceFactIds: ['f2'] })
})

test('edits and deletes come in batches of 1 to 100; null clears; the receipt is a count', async (t) => {
    const f = storyState(t)
    const edit = { factId: 'f1', category: 'EVENT', object: null, objectValue: null, validToMomentId: null, subject: '洛海瑶', subjectKind: 'CHARACTER' }
    assert.deepEqual(await f.tools.call('edit_story_facts', { edits: [edit] }), { ok: true, edited: 1, createdEntities: [{ id: 'e5', name: '洛海瑶', kind: 'CHARACTER' }] })
    assert.deepEqual(f.callsOf('editStoryFacts')[0], { ...scope, edits: [edit] })

    const hundred = Array.from({ length: 100 }, (_, index) => ({ factId: `f${index}`, category: 'POSSESSION' }))
    assert.deepEqual(await f.tools.call('edit_story_facts', { edits: hundred }), { ok: true, edited: 100 })
    assert.match(await f.tools.fail('edit_story_facts', { edits: [] }), /edits: pass at least one edit/)
    assert.match(await f.tools.fail('edit_story_facts', { edits: [...hundred, { factId: 'f100', category: 'OTHER' }] }), /edits: pass at most 100 edits at a time/)

    assert.deepEqual(await f.tools.call('delete_story_facts', { factIds: ['f1', 'f2'] }), { ok: true, deleted: 2 })
    assert.match(await f.tools.fail('delete_story_facts', { factIds: [] }), /factIds: pass at least one fact id/)
    assert.match(await f.tools.fail('delete_story_facts', { factIds: Array.from({ length: 101 }, (_, index) => `f${index}`) }), /factIds: pass at most 100 fact ids/)
    assert.equal(f.callsOf('deleteStoryFacts').length, 1)
})

test('an edit that is refused, by its fields or by the ledger, is reported by its place in the call; the others are made', async (t) => {
    const f = storyState(t)
    const result = await f.tools.call('edit_story_facts', { edits: [
        { factId: 'f0', category: 'UNCATEGORIZED' },
        { factId: 'f1', category: 'TRAIT' },
        { factId: 'no1', category: 'TRAIT' },
        { factId: 'f3', predicateKey: 'STATUS' },
        { factId: 'f4', category: 'UNCATEGORIZED' },
        { category: 'TRAIT' },
        'f6',
        { factId: 'f7', category: 'EVENT' },
    ] })
    assert.deepEqual(f.callsOf('editStoryFacts')[0].edits.map((edit) => edit.factId), ['f1', 'no1', 'f7'])
    assert.equal(result.edited, 2)
    assert.deepEqual(result.failed.map(({ index, factId }) => [index, factId]), [[0, 'f0'], [2, 'no1'], [3, 'f3'], [4, 'f4'], [5, undefined], [6, undefined]])
    const errors = result.failed.map(({ error }) => error)
    assert.match(errors[0], /^category: must be one of LOCATION, .*UNCATEGORIZED can be searched for but not written/)
    assert.match(errors[1], /^factId: story fact no1 was not found/)
    assert.match(errors[2], /Unrecognized key: "predicateKey"/)
    assert.equal(errors[3], 'Same as index 0.')
    assert.match(errors[4], /^factId: /)
    assert.match(errors[5], /expected object/)

    // Nothing was made: an error, with every reason; nothing is refreshed.
    const refreshed = f.seen.refreshed
    assert.match(await f.tools.fail('edit_story_facts', { edits: [{ factId: 'no1', category: 'TRAIT' }, { factId: 'f2', category: 'X' }] }),
        /^No fact was edited\. edits\[0\]: factId: story fact no1 was not found in this novel\. edits\[1\]: category: must be one of/)
    const calls = f.callsOf('editStoryFacts').length
    assert.match(await f.tools.fail('edit_story_facts', { edits: [{ factId: 'f2', category: 'X' }] }), /^No fact was edited\. edits\[0\]: category/)
    assert.equal(f.callsOf('editStoryFacts').length, calls)
    assert.equal(f.seen.refreshed, refreshed)
})

test('no write gives the model back what it has just sent', async (t) => {
    const f = storyState(t)
    for (const [name, args] of Object.entries(WRITES)) {
        const result = await f.tools.call(name, args)
        assert.ok(JSON.stringify(result).length < 300, `${name}: ${JSON.stringify(result)}`)
        assert.doesNotMatch(JSON.stringify(result), /factText|summary|简介|aliases|attachedFactIds|closedFactIds|droppedFactIds|deletedFactIds|carriedFactIds/, name)
        // What did not happen is left out rather than sent as an empty list.
        for (const [key, value] of Object.entries(result)) assert.ok(!Array.isArray(value) || value.length > 0, `${name}.${key}`)
    }
})

test('every write refreshes novel/story-state and schedules embedding; a refused write and a read do neither', async (t) => {
    const f = storyState(t)
    for (const [name, args] of Object.entries(WRITES)) {
        const before = f.seen.refreshed
        await f.tools.call(name, args)
        assert.equal(f.seen.refreshed, before + 1, name)
        assert.deepEqual(f.seen.refreshedFor, ['owner', 'novel'], name)
        assert.deepEqual(f.seen.embedding.at(-1), name === 'sync_chapter_story_episode'
            ? { ...scope, story: true, chapterIds: ['c1'] }
            : { ...scope, story: true }, name)
    }
    assert.equal(f.seen.embedding.length, Object.keys(WRITES).length)
    await f.tools.fail('delete_story_facts', { factIds: [] })
    await f.tools.call('inspect_story_ledger', {})
    assert.equal(f.seen.refreshed, Object.keys(WRITES).length)
    assert.equal(f.seen.embedding.length, Object.keys(WRITES).length)
})
