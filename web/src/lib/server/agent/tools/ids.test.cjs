/* eslint-disable @typescript-eslint/no-require-imports */
// Short ids at the tools' boundary (ids.ts): what a call names by a short id reaches the tool in full, and what
// the tool returns or throws has short ids again. The novel is in a SQLite database built from the real
// migrations; the tools are stand-ins that return what they were given. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, test } = require('node:test')
const { createLoader, createToolRunner, jiti } = require('./test-harness.cjs')
const { migrate, openDatabase } = require('../../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../../prisma-sqlite.cjs')

const NOVEL = 'novel'
const cuid = (ending) => `cmqwng5xq001xbl970${ending}`
const CHAPTER = cuid('sk9b7cr5')
const TWIN_A = cuid('x1aaaaaa')
const TWIN_B = cuid('x2aaaaaa')
const SNIPPET = cuid('00snip01')
const TERM = '0f8fad5b-d9cb-469f-a165-70867728950e'
/** As a browser without crypto.randomUUID makes them. */
const OLD_TERM = 'term_mfx3k2ab_k3j9x0q7plm'
const ENTITY = cuid('00ent001')
const FACT = cuid('00fact01')
const SECOND_FACT = cuid('00fact02')
const MOMENT = cuid('00mom001')
const EPISODE = cuid('00epis01')

let folder
let prisma
let tools
/** What the last call's tool was given. */
let received

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-short-ids-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    // The id module reads its client from here when it is first loaded.
    globalThis.prisma = prisma

    await prisma.user.create({ data: { id: 'owner', username: 'owner', email: 'owner@example.com', password: 'x' } })
    for (const id of [NOVEL, 'other']) await prisma.novel.create({ data: { id, title: id, ownerId: 'owner' } })
    const chapter = (id, title, order, novelId = NOVEL) => ({ id, novelId, title, order })
    await prisma.chapter.createMany({ data: [chapter(CHAPTER, '雨夜', 0), chapter(TWIN_A, '出谷', 1), chapter(TWIN_B, '伴月楼', 2), chapter(cuid('0foreign'), '别的书', 0, 'other')] })
    await prisma.snippet.create({ data: { id: SNIPPET, novelId: NOVEL, title: '笔记', content: '' } })
    await prisma.novelTermState.create({ data: { novelId: NOVEL, stateJson: JSON.stringify({ entries: [{ id: TERM, title: '锈剑' }, { id: OLD_TERM, title: '旧稿', archived: true }] }) } })
    await prisma.storyEntity.create({ data: { id: ENTITY, novelId: NOVEL, name: '洛海瑶', normalizedName: '洛海瑶', kind: 'CHARACTER' } })
    await prisma.storyMoment.create({ data: { id: MOMENT, novelId: NOVEL, label: '997年秋', storyOrder: 0 } })
    await prisma.storyFact.createMany({ data: [FACT, SECOND_FACT].map((id) => ({ id, novelId: NOVEL, subjectEntityId: ENTITY, category: 'TRAIT', factText: '洛海瑶会采药。' })) })
    await prisma.storyEpisode.create({ data: { id: EPISODE, novelId: NOVEL, sourceKind: 'MANUAL', content: '作者说的。', contentHash: 'x' } })

    const load = createLoader({
        mocks: { '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} } },
        real: ['@/lib/server/novel-short-ids'],
    })
    const { resolveIdItems } = load('lib/server/agent/tools/ids.ts')
    const spec = (name, run) => ({ name, description: name, readOnly: name === 'echo', parameters: { type: 'object', properties: {} }, run })
    tools = createToolRunner(load, { ownerId: 'owner', novelId: NOVEL, sessionId: 'session', cwd: folder }, () => [
        spec('echo', async (args) => { received = args; return { ok: true, args } }),
        { ...spec('echo_items', async (args) => { received = args; return { ok: true, items: await resolveIdItems(NOVEL, args.items) } }), resolvesIds: true },
        spec('refuse', async (args) => { throw new TypeError(`Chapter ${args.chapterId} is taken; see novel/chapters/${args.chapterId}.md.`) }),
        spec('delete_chapter', async ({ chapterId }) => {
            await prisma.chapter.delete({ where: { id: chapterId } })
            return { ok: true, deleted: chapterId }
        }),
        spec('create_chapter', async () => {
            const created = await prisma.chapter.create({ data: chapter(cuid('0new0001'), '新章', 3) })
            return { ok: true, chapterId: created.id, file: `novel/chapters/${created.id}.md` }
        }),
    ])
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

test('all seven kinds are named by short ids, at any depth, and come back short', async () => {
    const short = {
        chapterId: '9b7cr5', afterChapterId: '1aaaaaa', sourceChapterId: '2aaaaaa', snippetId: 'snip01',
        termId: '28950e', relationOps: [{ otherTermId: '0q7plm' }],
        entityId: 'ent001', fromEntityId: 'ent001', intoEntityId: 'ent001', episodeId: 'epis01',
        momentId: 'mom001', afterMomentId: 'mom001', atMomentId: 'mom001', referenceMomentId: 'mom001',
        factIds: ['fact01', 'fact02'], dropFactIds: ['fact02'], closeFacts: [{ factId: 'fact01', validToMomentId: 'mom001' }],
        facts: [{ subjectEntityId: 'ent001', objectEntityId: null, validFromMomentId: 'mom001' }],
        inputs: { contentSelection: { 额外信息: [{ kind: 'chapter', chapterId: '9b7cr5' }, { kind: 'label', labelId: 'anything' }] } },
        content: '9b7cr5 is not an argument that takes an id',
    }
    const result = await tools.call('echo', short)
    assert.deepEqual(received, {
        chapterId: CHAPTER, afterChapterId: TWIN_A, sourceChapterId: TWIN_B, snippetId: SNIPPET,
        termId: TERM, relationOps: [{ otherTermId: OLD_TERM }],
        entityId: ENTITY, fromEntityId: ENTITY, intoEntityId: ENTITY, episodeId: EPISODE,
        momentId: MOMENT, afterMomentId: MOMENT, atMomentId: MOMENT, referenceMomentId: MOMENT,
        factIds: [FACT, SECOND_FACT], dropFactIds: [SECOND_FACT], closeFacts: [{ factId: FACT, validToMomentId: MOMENT }],
        facts: [{ subjectEntityId: ENTITY, objectEntityId: null, validFromMomentId: MOMENT }],
        inputs: { contentSelection: { 额外信息: [{ kind: 'chapter', chapterId: CHAPTER }, { kind: 'label', labelId: 'anything' }] } },
        content: short.content,
    })
    assert.deepEqual(result.args, short)
    // Pi keeps the arguments of a call in the conversation; they stay as the model wrote them.
    assert.equal(short.closeFacts[0].factId, 'fact01')
})

test('a full id still works', async () => {
    await tools.call('echo', { chapterId: CHAPTER })
    assert.equal(received.chapterId, CHAPTER)
})

test('ids that fit nothing or several things fail the call before the tool runs, all in one message', async () => {
    received = null
    const message = await tools.fail('echo', { chapterId: 'aaaaaa', facts: [{ subjectEntityId: 'ent01' }], factIds: ['fact01', 'nosuch'], episodeId: 'oreign' })
    assert.equal(received, null)
    assert.match(message, /chapterId: 2 chapters have an id ending in "aaaaaa": 1aaaaaa \(出谷\), 2aaaaaa \(伴月楼\)\. Pass a longer id\./)
    assert.match(message, /facts\[0\]\.subjectEntityId: no story entity of this novel has the id "ent01"\. Close to it: ent001 \(洛海瑶\)\./)
    assert.match(message, /factIds\[1\]: no story fact of this novel has the id "nosuch"\. /)
    assert.match(message, /episodeId: no story source of this novel has the id "oreign"\./)
    assert.match(message, /Nothing was done\.$/)
    // Another novel's chapter is not there either.
    assert.match(await tools.fail('echo', { chapterId: 'oreign' }), /no chapter of this novel has the id "oreign"/)
})

test('a tool that resolves its ids itself gets them as written, and learns item by item which cannot be used', async () => {
    const items = [
        { factId: 'fact01', subjectEntityId: 'ent001' },
        { factId: 'fact03', subjectEntityId: 'ent001', validFromMomentId: 'nosuch' },
        { factId: 'fact02', subjectEntityId: null },
        { chapterId: 'aaaaaa' },
        'not an object',
    ]
    const { items: resolved } = await tools.call('echo_items', { items })
    assert.deepEqual(received, { items })
    assert.deepEqual(resolved[0], { item: items[0] })
    assert.deepEqual([resolved[2], resolved[4]], [{ item: items[2] }, { item: 'not an object' }])
    assert.match(resolved[1].error, /^factId: no story fact of this novel has the id "fact03"\. Close to it: fact01 \(.*\), fact02 \(.*\)\. validFromMomentId: no story moment of this novel has the id "nosuch"\.$/)
    assert.match(resolved[3].error, /^chapterId: 2 chapters have an id ending in "aaaaaa": 1aaaaaa \(出谷\), 2aaaaaa \(伴月楼\)\. Pass a longer id\.$/)
})

test('a value that is not an id at all is left for the tool to refuse', async () => {
    await tools.call('echo', { chapterId: 7, snippetId: '', factIds: [null] })
    assert.deepEqual(received, { chapterId: 7, snippetId: '', factIds: [null] })
})

test('errors, new things and deleted things have short ids too', async () => {
    assert.equal(await tools.fail('refuse', { chapterId: '9b7cr5' }), 'Chapter 9b7cr5 is taken; see novel/chapters/9b7cr5.md.')
    assert.deepEqual(await tools.call('create_chapter', {}), { ok: true, chapterId: 'ew0001', file: 'novel/chapters/ew0001.md' })
    // Gone from the novel when the result is written, but it had a short id when the call began.
    assert.deepEqual(await tools.call('delete_chapter', { chapterId: '2aaaaaa' }), { ok: true, deleted: '2aaaaaa' })
    assert.deepEqual((await tools.call('echo', { chapterId: 'aaaaaa' })).args, { chapterId: 'aaaaaa' })
    assert.equal(received.chapterId, TWIN_A)
})

test('a length counts ids as the short ones they become, and names of tools as they are', () => {
    const { lengthWithShortIds } = jiti('@/lib/server/agent/tools/ids')
    for (const id of [CHAPTER, TERM, OLD_TERM]) assert.equal(lengthWithShortIds(`novel/chapters/${id}.md`), 'novel/chapters/aaaaaa.md'.length)
    assert.equal(lengthWithShortIds({ id: CHAPTER }), '{"id":"aaaaaa"}'.length)
    assert.equal(lengthWithShortIds('use retrieve_story_context'), 'use retrieve_story_context'.length)
})
