/* eslint-disable @typescript-eslint/no-require-imports */
// query_story_state as the model reads it, over the real server core and a SQLite database built from the real
// migrations. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, test } = require('node:test')
const { createLoader, createToolRunner, jiti } = require('./test-harness.cjs')
const { migrate, openDatabase } = require('../../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../../prisma-sqlite.cjs')

const { STORY_FACT_CATEGORIES } = jiti('@/lib/story-state-model')
const OWNER = 'owner'
const REACH = '账本：4 章有摘要，其中 2 章已记入，最靠后的是第 3 章；正文已到第 5 章，第 3 章之后的变化不在里面。'

let folder
let prisma
let load

/** A novel with a ledger. Facts are recorded in the order they are listed; each is `[id, category, subject, object, text, from, to, extra]`. */
async function seed(novelId, { language = 'zh-CN', entities = [], moments = [], facts = [] } = {}) {
    await prisma.novel.create({ data: { id: novelId, title: novelId, language, ownerId: OWNER } })
    // Written up to chapter 5; chapters 1 and 3 recorded.
    await prisma.chapter.createMany({ data: [1, 2, 3, 4, 5, 6].map((number) => ({
        id: `${novelId}-c${number}`, novelId, title: `第${number}章`, order: number - 1, wordCount: number <= 5 ? 1000 : 0, summary: number <= 4 ? `摘要${number}` : '',
    })) })
    if (entities.length === 0) return tool(novelId)
    const { hashStoryContent } = jiti('@/lib/server/story-state')
    for (const [number, content] of [[1, '摘要1'], [3, '改之前的摘要']]) {
        await prisma.storyEpisode.create({ data: { id: `${novelId}-s${number}`, novelId, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: `${novelId}-c${number}`, content, contentHash: hashStoryContent(content) } })
    }
    const { normalizeStoryName } = jiti('@/lib/server/story-state')
    const at = (index) => new Date(Date.UTC(2026, 0, 1) + index * 1000)
    for (const [index, [name, kind, ...aliases]] of entities.entries()) {
        await prisma.storyEntity.create({ data: {
            id: `${novelId}-${name}`, novelId, name, normalizedName: normalizeStoryName(name), kind, createdAt: at(index),
            aliases: { create: aliases.map((alias) => ({ novelId, alias, normalizedAlias: normalizeStoryName(alias) })) },
        } })
    }
    for (const [index, label] of moments.entries()) {
        await prisma.storyMoment.create({ data: { id: `${novelId}-${label}`, novelId, label, storyOrder: index } })
    }
    for (const [index, [id, category, subject, object, factText, from, to, extra = {}]] of facts.entries()) {
        await prisma.storyFact.create({ data: {
            id, novelId, category, factText, createdAt: at(index),
            subjectEntityId: `${novelId}-${subject}`,
            objectEntityId: object ? `${novelId}-${object}` : null,
            objectValue: extra.value ?? null,
            validFromMomentId: from ? `${novelId}-${from}` : null,
            validToMomentId: to ? `${novelId}-${to}` : null,
        } })
        if (extra.source !== null) await prisma.storyFactEvidence.create({ data: { factId: id, episodeId: `${novelId}-s${extra.source ?? 1}` } })
    }
    return tool(novelId)
}

/** The tool on one novel: `text` is what the model reads. */
function tool(novelId) {
    const tools = createToolRunner(load, { ownerId: OWNER, novelId, sessionId: 'session', cwd: folder }, (context) => [load('lib/server/agent/tools/story-state-query.ts').createStoryStateQueryTool(context)])
    return {
        spec: tools.specs[0],
        text: async (args) => (await tools.tool('query_story_state').execute('call', args)).content[0].text,
        fail: (args) => tools.fail('query_story_state', args),
    }
}

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-story-query-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    globalThis.prisma = prisma
    await prisma.user.create({ data: { id: OWNER, username: OWNER, email: 'owner@example.com', password: 'x' } })
    load = createLoader({
        mocks: { '@/lib/db': { prisma } },
        real: ['@/lib/server/story-state', '@/lib/server/story-shapes'],
    })
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

const BOOK = {
    entities: [
        ['洛海瑶', 'CHARACTER', '海瑶', '瑶儿'], ['魏无极', 'CHARACTER'], ['倪旭欣', 'CHARACTER'], ['锈剑', 'ITEM'],
        ['凯文·格兰特', 'CHARACTER', '凯文'], ['凯文的父亲', 'CHARACTER'], ['凯文的外衣', 'ITEM'], ['路人', 'CHARACTER'],
    ],
    moments: ['灭门', '雨夜', '次日', '秋末'],
    facts: [
        ['f-wound', 'CONDITION', '洛海瑶', null, '洛海瑶身受重伤。', '雨夜', '秋末', { value: '重伤' }],
        ['f-inn', 'LOCATION', '洛海瑶', null, '洛海瑶\n住在云烟客栈。', '次日'],
        ['f-sword', 'POSSESSION', '洛海瑶', '锈剑', '洛海瑶带着锈剑。', '雨夜', null, { source: 3 }],
        ['f-master', 'RELATION', '魏无极', '洛海瑶', '魏无极是洛海瑶的师父。', '雨夜', null, { value: '师徒' }],
        ['f-ghost', 'CONDITION', '魏无极', null, '魏无极只剩残魂。'],
        ['f-massacre', 'EVENT', '洛海瑶', null, '洛府被灭门。', '灭门'],
        ['f-duel', 'EVENT', '倪旭欣', '洛海瑶', '倪旭欣与洛海瑶交手。', '次日'],
        ['f-unsourced', 'TRAIT', '洛海瑶', null, '没有出处的事实。', null, null, { source: null }],
        ['f-kevin', 'IDENTITY', '凯文·格兰特', null, '凯文是格兰特家的次子。'],
        ['f-father', 'IDENTITY', '凯文的父亲', null, '凯文的父亲是铁匠。'],
    ],
}

test('several names in one call: how far the ledger reaches, each one\'s states, what is listed under another, and who is not in it', async () => {
    const book = await seed('book', BOOK)
    assert.equal(await book.text({ names: ['海瑶', '魏无极', '倪旭欣', '林羽', '洛海瑶'] }), [
        REACH,
        '',
        '## 洛海瑶 [book-洛海瑶]（CHARACTER，别名：海瑶、瑶儿）',
        '- [f-inn] LOCATION：洛海瑶 住在云烟客栈。（自 次日）',
        '- [f-sword] POSSESSION → 锈剑：洛海瑶带着锈剑。（自 雨夜）[stale]',
        '- [f-master] 魏无极 RELATION → 洛海瑶：魏无极是洛海瑶的师父。（自 雨夜）',
        '',
        '## 魏无极 [book-魏无极]（CHARACTER）',
        '- [f-ghost] CONDITION：魏无极只剩残魂。',
        '还有 1 条与它有关，算在前面的名字下',
        '',
        '## 倪旭欣 [book-倪旭欣]（CHARACTER）',
        '没有现在成立的状态；已结束的状态和事件有 1 条，加 includeEnded 可查',
        '',
        '账本里没有这些名字：林羽',
    ].join('\n'))
})

test('a name or alias somebody has exactly is that one only; otherwise the names that contain it', async () => {
    const book = tool('book')
    assert.equal(await book.text({ names: [' 凯 文 '] }), [REACH, '', '## 凯文·格兰特 [book-凯文·格兰特]（CHARACTER，别名：凯文）', '- [f-kevin] IDENTITY：凯文是格兰特家的次子。'].join('\n'))
    // The closest first; one the ledger has nothing on is named, without a heading of its own.
    assert.equal(await book.text({ names: ['凯文的'] }), [
        REACH,
        '',
        '没有叫「凯文的」的，名字里带它的有：凯文的父亲、凯文的外衣',
        '## 凯文的父亲 [book-凯文的父亲]（CHARACTER）',
        '- [f-father] IDENTITY：凯文的父亲是铁匠。',
    ].join('\n'))
    assert.equal(await book.text({ names: ['无名'] }), [REACH, '', '账本里没有这些名字：无名'].join('\n'))
})

test('a category, a moment, and ended states: one list when no name is given', async () => {
    const book = tool('book')
    // Events in story order, whatever order they were recorded in.
    assert.equal(await book.text({ category: 'EVENT', names: ['洛海瑶'] }), [
        REACH, '', '## 洛海瑶 [book-洛海瑶]（CHARACTER，别名：海瑶、瑶儿）',
        '- [f-massacre] EVENT：洛府被灭门。（灭门）',
        '- [f-duel] 倪旭欣 EVENT → 洛海瑶：倪旭欣与洛海瑶交手。（次日）',
    ].join('\n'))
    assert.deepEqual((await book.text({ category: 'EVENT' })).split('\n').slice(2), ['- [f-massacre] 洛海瑶 EVENT：洛府被灭门。（灭门）', '- [f-duel] 倪旭欣 EVENT → 洛海瑶：倪旭欣与洛海瑶交手。（次日）'])
    assert.equal(await book.text({ category: 'CONDITION' }), [REACH, '', '- [f-ghost] 魏无极 CONDITION：魏无极只剩残魂。'].join('\n'))
    assert.equal(await book.text({ category: 'INTENT' }), [REACH, '', '没有符合条件的事实'].join('\n'))
    // The wound still held at 雨夜, and nobody was at the inn yet.
    assert.equal(await book.text({ atMomentId: 'book-雨夜', names: ['洛海瑶'] }), [
        REACH, '时间点：雨夜 [book-雨夜]', '', '## 洛海瑶 [book-洛海瑶]（CHARACTER，别名：海瑶、瑶儿）',
        '- [f-sword] POSSESSION → 锈剑：洛海瑶带着锈剑。（自 雨夜）[stale]',
        '- [f-wound] CONDITION：洛海瑶身受重伤。（自 雨夜 至 秋末）',
        '- [f-master] 魏无极 RELATION → 洛海瑶：魏无极是洛海瑶的师父。（自 雨夜）',
    ].join('\n'))
    const ended = await book.text({ includeEnded: true, names: ['洛海瑶'] })
    assert.deepEqual(ended.match(/f-\w+/g), ['f-inn', 'f-sword', 'f-wound', 'f-master', 'f-massacre', 'f-duel'])
    assert.doesNotMatch(await book.text({ includeEnded: true, category: 'TRAIT' }), /f-unsourced/)
})

test('who has only a past is not reported as unknown: the ended states and events are counted', async () => {
    const gone = await seed('gone', {
        entities: [['凯文·格兰特', 'CHARACTER', '凯文'], ['薇薇安', 'CHARACTER'], ['路人', 'CHARACTER']],
        moments: ['春', '夏'],
        facts: [
            ['g1', 'LOCATION', '凯文·格兰特', null, '凯文在村里。', '春', '夏'],
            ['g2', 'EVENT', '凯文·格兰特', '薇薇安', '凯文和薇薇安告别。', '夏'],
            ['g3', 'TRAIT', '薇薇安', null, '薇薇安爱笑。'],
        ],
    })
    const heading = '## 凯文·格兰特 [gone-凯文·格兰特]（CHARACTER，别名：凯文）'
    const lines = async (args) => (await gone.text(args)).split('\n').slice(2)
    const past = (count) => `没有现在成立的状态；已结束的状态和事件有 ${count} 条，加 includeEnded 可查`
    assert.deepEqual(await lines({ names: ['凯文', '路人', '薇薇安'] }), [
        heading, past(2), '', '## 路人 [gone-路人]（CHARACTER）', '没有符合条件的事实', '', '## 薇薇安 [gone-薇薇安]（CHARACTER）', '- [g3] TRAIT：薇薇安爱笑。',
    ])
    assert.deepEqual(await lines({ names: ['格兰特'] }), ['没有叫「格兰特」的，名字里带它的有：凯文·格兰特', past(2)])
    // Within the category that was asked for; and with nobody named.
    assert.deepEqual(await lines({ names: ['凯文'], category: 'LOCATION' }), [heading, past(1)])
    assert.deepEqual(await lines({ names: ['凯文'], category: 'TRAIT' }), [heading, '没有符合条件的事实'])
    assert.deepEqual(await lines({ category: 'LOCATION' }), [past(1)])
    assert.deepEqual(await lines({ names: ['凯文'], includeEnded: true }), [heading, '- [g1] LOCATION：凯文在村里。（自 春 至 夏）', '- [g2] EVENT → 薇薇安：凯文和薇薇安告别。（夏）'])
})

test('the limit is shared between the names, newest facts first; what one leaves goes to the others', async () => {
    const { shareLimit } = load('lib/server/agent/tools/story-state-query.ts')
    assert.deepEqual(shareLimit([70, 3, 40], 60), [29, 3, 28])
    assert.deepEqual(shareLimit([5, 0, 2], 60), [5, 0, 2])
    assert.deepEqual(shareLimit([5, 5, 5], 2), [1, 1, 0])
    assert.deepEqual(shareLimit([], 60), [])

    const facts = (name, count) => Array.from({ length: count }, (_, index) => [`${name}${index}`, 'OTHER', name, null, `${name}的第${index}件事。`])
    const crowd = await seed('crowd', {
        entities: [['甲', 'CHARACTER'], ['乙', 'CHARACTER'], ['丙', 'CHARACTER'], ...Array.from({ length: 12 }, (_, index) => [`客栈${'一'.repeat(index + 1)}号`, 'LOCATION'])],
        facts: [...facts('甲', 70), ...facts('乙', 1), ...facts('丙', 20)],
    })
    const text = await crowd.text({ names: ['甲', '乙', '丙'], limit: 21 })
    const count = (of, name) => of.split('\n').filter((line) => line.startsWith(`- [${name}`)).length
    assert.deepEqual([count(text, '甲'), count(text, '乙'), count(text, '丙')], [10, 1, 10])
    assert.ok(text.includes('[甲69]') && !text.includes('[甲59]'), 'the newest are kept')
    assert.match(text, /\n另有 60 条较早记下的未显示，可用 names、category 缩小范围，或调大 limit\n\n## 乙 /)
    assert.match(text, /\n另有 10 条较早记下的未显示[^\n]+$/)
    assert.equal(count(await crowd.text({ names: ['甲'] }), '甲'), 60)
    assert.match(await crowd.text({ category: 'OTHER' }), /\n另有 31 条较早记下的未显示/)
    // A part of very many names: ten are looked up, and the count says how many there are.
    assert.match(await crowd.text({ names: ['客栈'] }), /\n没有叫「客栈」的，名字里带它的有：客栈一号、(客栈一+号、){8}客栈一{10}号 等 12 个\n没有符合条件的事实$/)
})

test('a result that would be too long loses whole facts, not the end of the text', async () => {
    const long = await seed('long', {
        entities: [['甲', 'CHARACTER']],
        facts: Array.from({ length: 100 }, (_, index) => [`long${index}`, 'OTHER', '甲', null, '很长的一句话'.repeat(60)]),
    })
    const text = await long.text({ names: ['甲'], limit: 100 })
    assert.ok(text.length < 20_000, String(text.length))
    const shown = text.split('\n').filter((line) => line.startsWith('- [long')).length
    assert.ok(shown > 40, String(shown))
    assert.match(text, new RegExp(`另有 ${100 - shown} 条较早记下的未显示[^\\n]+$`))
})

test('an empty ledger is one line; an English novel gets English', async () => {
    const empty = await seed('empty')
    assert.equal(await empty.text({ names: ['甲'] }), '账本还是空的：4 章有摘要，都还没有记入。')
    const english = await seed('english', {
        language: 'en',
        entities: [['Mira Holt', 'CHARACTER', 'Mira'], ['Rusty Sword', 'ITEM'], ['Mira\'s inn', 'LOCATION']],
        moments: ['Rain night', 'Autumn'],
        facts: [
            ['f1', 'POSSESSION', 'Mira Holt', 'Rusty Sword', 'Mira carries the rusty sword.', 'Rain night', null, { source: 3 }],
            ['f2', 'CONDITION', 'Mira Holt', null, 'Mira is badly hurt.', 'Rain night', 'Autumn', { value: 'hurt' }],
            ['f3', 'EVENT', 'Mira Holt', null, 'Mira lost her home.'],
        ],
    })
    assert.equal(await english.text({ names: ['mira', 'rusty sword', 'Nobody'], includeEnded: true, limit: 2 }), [
        'Ledger: 4 chapters have a summary; 2 of them are recorded, the latest being chapter 3. The prose has reached chapter 5; what changed after chapter 3 is not in the ledger.',
        '',
        '## Mira Holt [english-Mira Holt] (CHARACTER; aliases: Mira)',
        '- [f2] CONDITION: Mira is badly hurt. (since Rain night, until Autumn)',
        '- [f3] EVENT: Mira lost her home. (at no known moment)',
        '1 more, recorded earlier, not shown; narrow it down with names or category, or raise limit',
        '',
        '## Rusty Sword [english-Rusty Sword] (ITEM)',
        '1 more about it, counted under a name above',
        '',
        'Not in the ledger: Nobody',
    ].join('\n'))
    assert.match(await english.text({ names: ['inn'] }), /\nNothing is named "inn"\. Names that contain it: Mira's inn\nNo fact matches$/)
    assert.match(await english.text({ names: ['Mira'] }), /\n- \[f1\] POSSESSION → Rusty Sword: Mira carries the rusty sword\. \(since Rain night\) \[stale\]$/)
})

test('it has to be asked for something; the repair parameters belong to inspect_story_ledger', async () => {
    const book = tool('book')
    for (const args of [{}, { limit: 5 }, { includeEnded: true }]) {
        assert.match(await book.fail(args), /^Pass at least one of names, category and atMomentId\. .*now\.md\.$/)
    }
    assert.match(await book.fail({ atMomentId: 'book-雨夜', includeEnded: true }), /not both/)
    assert.match(await book.fail({ names: ['洛海瑶', ' 。'] }), /names\[1\] must contain letters or digits/)
    assert.match(await book.fail({ category: 'UNCATEGORIZED' }), /category: must be one of LOCATION, .*OTHER\./)
    for (const args of [{ names: [] }, { names: Array(11).fill('甲') }, { names: ['甲'], limit: 101 }, { names: ['甲'], limit: 0 }, { pendingOnly: true }, { query: '甲' }]) await book.fail(args)

    const { spec } = book
    assert.deepEqual([spec.direct, spec.readOnly, spec.parameters.required], [true, true, undefined])
    assert.deepEqual(spec.parameters.properties.category.enum, [...STORY_FACT_CATEGORIES])
    assert.ok(spec.description.length + JSON.stringify(spec.parameters).length < 1_500, 'every session declares it')
})
