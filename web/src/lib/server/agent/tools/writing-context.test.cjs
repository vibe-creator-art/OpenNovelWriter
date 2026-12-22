/* eslint-disable @typescript-eslint/no-require-imports */
// get_writing_context as the model reads it, over the real server core and a SQLite database built from the real
// migrations. Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, test } = require('node:test')
const { createLoader, createToolRunner, jiti } = require('./test-harness.cjs')
const { migrate, openDatabase } = require('../../migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('../../prisma-sqlite.cjs')

const OWNER = 'owner'
let folder
let prisma
let load

const html = (paragraphs) => paragraphs.map((text) => `<p>${text}</p>`).join('')
const long = (text, count) => Array.from({ length: count }, (_, index) => `${text}第${index + 1}段，说了些话。`)

/**
 * A novel. Chapters are numbered in the order given: `prose` (paragraphs), `summary`, `outline`, and `moments`, the
 * labels of the moments its recorded summary tells of ([] : recorded, tells of none; left out: not recorded).
 * Facts are `[id, category, subject, object, text, from, to, chapter number]`.
 */
async function seed(novelId, { language = 'zh-CN', chapters, moments = [], entities = [], facts = [], terms = [], actOutline }) {
    const { hashStoryContent, normalizeStoryName } = jiti('@/lib/server/story-state')
    await prisma.novel.create({ data: { id: novelId, title: novelId, language, ownerId: OWNER } })
    await prisma.act.create({ data: { novelId, number: 1, title: language === 'en' ? 'North' : '北境' } })
    if (actOutline) await prisma.outline.create({ data: { novelId, type: 'ACT', actNumber: 1, content: actOutline } })
    const cid = (number) => `${novelId}-c${number}`
    for (const [index, { prose = [], summary = '', outline }] of chapters.entries()) {
        await prisma.chapter.create({ data: {
            id: cid(index + 1), novelId, title: language === 'en' ? `Title ${index + 1}` : `章名${index + 1}`, order: index, content: html(prose), wordCount: prose.join('').length, summary,
        } })
        if (outline) await prisma.outline.create({ data: { novelId, type: 'CHAPTER', chapterId: cid(index + 1), content: outline } })
    }
    for (const [index, label] of moments.entries()) {
        const teller = chapters.findIndex((chapter) => chapter.moments?.includes(label)) + 1
        await prisma.storyMoment.create({ data: { id: `${novelId}-${label}`, novelId, label, storyOrder: index, sourceChapterId: teller ? cid(teller) : null } })
    }
    for (const [index, chapter] of chapters.entries()) {
        if (!chapter.moments) continue
        await prisma.storyEpisode.create({ data: { id: `${novelId}-s${index + 1}`, novelId, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: cid(index + 1), content: chapter.summary, contentHash: hashStoryContent(chapter.summary) } })
    }
    const at = (index) => new Date(Date.UTC(2026, 0, 1) + index * 1000)
    for (const [index, [name, kind, aliases = [], termId = null]] of entities.entries()) {
        await prisma.storyEntity.create({ data: {
            id: `${novelId}-${name}`, novelId, name, normalizedName: normalizeStoryName(name), kind, termId, createdAt: at(index),
            aliases: { create: aliases.map((alias) => ({ novelId, alias, normalizedAlias: normalizeStoryName(alias) })) },
        } })
    }
    for (const [index, [id, category, subject, object, factText, from, to, chapter]] of facts.entries()) {
        await prisma.storyFact.create({ data: {
            id, novelId, category, factText, createdAt: at(index), subjectEntityId: `${novelId}-${subject}`, objectEntityId: object ? `${novelId}-${object}` : null,
            validFromMomentId: from ? `${novelId}-${from}` : null, validToMomentId: to ? `${novelId}-${to}` : null,
            evidence: { create: { episodeId: `${novelId}-s${chapter}` } },
        } })
    }
    if (terms.length > 0) await prisma.novelTermState.create({ data: { novelId, stateJson: JSON.stringify({ entries: terms }) } })
    const tools = createToolRunner(load, { ownerId: OWNER, novelId, sessionId: 'session', cwd: folder }, (context) => [load('lib/server/agent/tools/writing-context.ts').createWritingContextTool(context)])
    const text = async (number, args = {}) => (await tools.tool('get_writing_context').execute('call', { chapterId: cid(number), ...args })).content[0].text
    return {
        text,
        spec: tools.specs[0],
        fail: (args) => tools.fail('get_writing_context', args),
        /** The part under a heading that starts with this; undefined when there is none. */
        part: async (number, heading, args) => (await text(number, args)).split(/\n\n(?=## )/).find((part) => part.startsWith(`## ${heading}`)),
    }
}

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-writing-context-')))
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
        real: ['@/lib/server/story-state', '@/lib/server/story-shapes', '@/lib/server/hybrid-retrieval', '@/components/editor/terms/term-mentions-utils', '@/lib/markdown/plain-text', '@/lib/server/novel-workspace-terms.cjs', '@/lib/term-state'],
    })
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

test('an empty chapter: the end of the last chapter with prose, the outline, the chapters before, and everyone who appears', async () => {
    const book = await seed('empty', {
        chapters: [
            { prose: ['很早以前。'], summary: '摘要一' },
            { prose: ['林羽进了山门。'], summary: '林羽拜师。', moments: ['拜师'] },
            { prose: ['山里下雪，小羽在剑冢里找到一把锈剑。', '他把剑带下了山。'] },
            { summary: '写了摘要却没有正文' },
            { prose: ['苏雪在山下等他。'] },
            { outline: '苏雪把**信**交给林羽。' },
            { prose: ['后来的事。'], summary: '后面的摘要' },
        ],
        moments: ['拜师'],
        entities: [['林羽', 'CHARACTER', ['小羽']], ['苏雪', 'CHARACTER'], ['锈剑', 'ITEM']],
        facts: [['f1', 'IDENTITY', '林羽', null, '林羽是青云宗弟子。', '拜师', null, 2]],
        terms: [{ id: 't1', title: '林羽', categoryId: 'characters', subtitle: '主角', description: '**出身**寒微的少年。\n\n话不多。' }],
    })
    assert.equal(await book.text(6), [
        '第 6 章：章名6 [empty-c6]，第 1 卷：北境。还没有正文。',
        '上一章：第 5 章：章名5 [empty-c5]，8 字；下一章：第 7 章：章名7 [empty-c7]，5 字。',
        '账本：4 章有摘要，其中 1 章已记入，最靠后的是第 2 章；正文已到第 7 章，第 2 章之后的变化不在里面。',
        '本卷没有卷纲。',
        '',
        '## 上文：第 5 章：章名5 [empty-c5]',
        '（本章还没有正文。这是那一章的全文，不用再读 novel/chapters/empty-c5.md）',
        '',
        '苏雪在山下等他。',
        '',
        '## 本章章纲',
        '苏雪把**信**交给林羽。',
        '',
        '## 前面 3 章的摘要',
        '### 第 2 章：章名2 [empty-c2]',
        '林羽拜师。',
        '### 第 3 章：章名3 [empty-c3]',
        '（没有摘要，取结尾）山里下雪，小羽在剑冢里找到一把锈剑。',
        '',
        '他把剑带下了山。',
        '### 第 5 章：章名5 [empty-c5]',
        '（没有摘要，正文见上文）',
        '',
        '## 出场的人和物',
        '状态是账本里现在成立的，只记到第 2 章，其后的变化看上面的摘要。',
        '### 林羽 [empty-林羽]（词条 novel/terms/林羽.md）',
        '主角 出身寒微的少年。 话不多。',
        '- [f1] IDENTITY：林羽是青云宗弟子。（自 拜师）',
        '还提到：苏雪',
    ].join('\n'))
})

test('a chapter with prose: all of it while there is room, else its end', async () => {
    const prose = long('正文', 1_200)
    const book = await seed('prose', { chapters: [{ prose: ['短章，写到一半。'] }, { prose }, { prose: long('中等', 300) }, {}] })
    assert.equal(await book.part(1, '本章'), '## 本章正文\n（到目前为止的全文，不用再读 novel/chapters/prose-c1.md）\n\n短章，写到一半。')
    assert.match(await book.text(1), /^上一章：没有；下一章：第 2 章/m)
    assert.doesNotMatch(await book.text(1), /前面|上文/)

    const ending = await book.part(2, '本章正文的结尾')
    const [, line, text] = ending.match(/^## 本章正文的结尾\n（本章共 [\d,]+ 字，这里是结尾，从 novel\/chapters\/prose-c2\.md 的第 (\d+) 行起；往下接着写，看这些就够）\n\n([^]*)$/)
    const all = await book.text(2)
    assert.ok(all.length <= 12_000 && all.length > 11_900, String(all.length))
    // Whole paragraphs, up to the very last one, from the line it says.
    const { buildNovelWorkspaceChapterFile } = require('../../novel-workspace-projection.cjs')
    const row = await prisma.chapter.findUnique({ where: { id: 'prose-c2' } })
    assert.equal(buildNovelWorkspaceChapterFile({ ...row, language: 'zh-CN' }).markdown.split('\n').slice(Number(line) - 1).join('\n').trimEnd(), text)
    assert.ok(text.endsWith(prose.at(-1)))

    // Nothing else needs the room: all 300 paragraphs, for the chapter itself and for the empty one after it.
    assert.match(await book.part(3, '本章正文'), /^## 本章正文\n（到目前为止的全文，[^]*中等第1段[^]*中等第300段，说了些话。$/)
    assert.match(await book.part(4, '上文'), /^## 上文：第 3 章：章名3 \[prose-c3\]\n（本章还没有正文。这是那一章的全文，[^]*中等第1段[^]*中等第300段，说了些话。$/)
    assert.match(await book.part(4, '上文', { maxChars: 2_000 }), /的结尾\n（本章还没有正文。那一章共 [\d,]+ 字，这里从 [^]*中等第300段，说了些话。$/)

    const blank = await seed('blank', { chapters: [{ outline: '开头。' }, { prose: ['后面的。'] }] })
    assert.match(await blank.text(1), /\n## 上文\n本章和前面的章都还没有正文。\n\n## 本章章纲\n开头。/)
})

/** Ten written chapters, the first three recorded: the ledger is `chapter - 4` written chapters behind. */
const LEDGER = {
    chapters: Array.from({ length: 10 }, (_, index) => ({ prose: ['盖尔走着。'], summary: `摘要${index + 1}`, ...(index < 3 ? { moments: [`第${index + 1}天`] } : {}) })),
    moments: ['第1天', '第2天', '第3天'],
    entities: [['盖尔·雷格纳', 'CHARACTER', ['盖尔']]],
    facts: [['g1', 'LOCATION', '盖尔·雷格纳', null, '盖尔在村里。', '第1天', null, 1]],
}

test('states are given while the ledger is at most three chapters behind, and not when it is four', async () => {
    const book = await seed('behind', LEDGER)
    assert.equal(await book.part(4, '出场的人和物'), '## 出场的人和物\n状态是账本里现在成立的。\n### 盖尔·雷格纳 [behind-盖尔·雷格纳]\n- [g1] LOCATION：盖尔在村里。（自 第1天）')
    assert.match(await book.part(7, '出场的人和物'), /只记到第 3 章，其后的变化看上面的摘要。\n[^]*g1/)
    assert.equal(await book.part(8, '出场的人和物'), '## 出场的人和物\n账本只记到第 3 章，到本章还隔着 4 章正文，状态太旧，没有附上。\n还提到：盖尔·雷格纳')
})

test('a chapter in the middle is given the states of its own time, without what only later chapters tell', async () => {
    const book = await seed('middle', {
        chapters: [
            // Chapter 1 also looks far ahead; that moment is not where chapter 3 begins.
            { prose: ['盖尔醒来。'], summary: '一', moments: ['醒来', '多年以后'] },
            { prose: ['盖尔进村。'], summary: '二', moments: ['进村'] },
            { prose: ['盖尔在村里过夜。'], summary: '三', moments: ['过夜'] },
            { prose: ['盖尔离开。'], summary: '四', moments: ['离开'] },
        ],
        moments: ['醒来', '进村', '过夜', '离开', '多年以后'],
        entities: [['盖尔', 'CHARACTER']],
        facts: [
            ['m-old', 'LOCATION', '盖尔', null, '盖尔在洞里。', '醒来', '进村', 1],
            ['m-then', 'LOCATION', '盖尔', null, '盖尔在村里。', '进村', '离开', 2],
            ['m-event', 'EVENT', '盖尔', null, '盖尔进了村。', '进村', null, 2],
            ['m-later', 'LOCATION', '盖尔', null, '盖尔在路上。', '离开', null, 4],
            ['m-secret', 'IDENTITY', '盖尔', null, '盖尔本是王子。', null, null, 4],
        ],
    })
    const people = await book.part(3, '出场的人和物')
    assert.equal(people, '## 出场的人和物\n状态取自本章之前的时间点「进村」[middle-进村]，之后才发生的不在里面。\n### 盖尔 [middle-盖尔]\n- [m-then] LOCATION：盖尔在村里。（自 进村）')
    assert.match(await book.part(1, '出场的人和物'), /^## 出场的人和物\n账本里没有本章之前的内容，没有附上状态。\n还提到：盖尔$/)
    // The nearest recorded chapter tells of no moment: the one before it does.
    const quiet = await seed('quiet', {
        chapters: ['一', '二', '三', '四'].map((summary, index) => ({ prose: ['盖尔走着。'], summary, moments: [['清晨'], [], ['黄昏'], []][index] })),
        moments: ['清晨', '黄昏'],
        entities: [['盖尔', 'CHARACTER']],
        facts: [['q1', 'LOCATION', '盖尔', null, '盖尔在家。', '清晨', '黄昏', 1]],
    })
    assert.match(await quiet.part(3, '出场的人和物'), /时间点「清晨」[^]*- \[q1\] LOCATION：盖尔在家。（自 清晨）$/)
    // With no moment to look at, no states rather than today's.
    const timeless = await seed('timeless', {
        chapters: [{ prose: ['盖尔走着。'], summary: '一', moments: [] }, { prose: ['盖尔走着。'], summary: '二', moments: ['后来'] }],
        moments: ['后来'],
        entities: [['盖尔', 'CHARACTER']],
        facts: [['t1', 'LOCATION', '盖尔', null, '盖尔在城里。', '后来', null, 2]],
    })
    assert.match(await timeless.part(2, '出场的人和物'), /没有附上状态。\n还提到：盖尔$/)
})

test('related passages come from the chapters before, one from each, and repeat nothing that is quoted already', async () => {
    const book = await seed('related', {
        chapters: [
            { prose: [...long('闲话', 30), '林羽在剑冢里拔出锈剑，剑身嗡鸣。', ...long('别的', 30)], summary: '一' },
            { prose: ['集市上人很多。'], summary: '二' },
            { prose: ['林羽摸了摸锈剑。'], summary: '三' },
            { outline: '林羽练剑。' },
            { prose: ['锈剑断了，剑冢塌了，林羽拔出锈剑。'], summary: '后面的事' },
        ],
    })
    assert.equal(await book.part(4, '相关前文'), undefined)
    const related = await book.part(4, '相关前文', { focus: '林羽在剑冢拔出锈剑' })
    assert.match(related, /^## 相关前文\n（按 focus 检索，只找本章之前的章）\n### 第 1 章：章名1 \[related-c1\]，novel\/chapters\/related-c1\.md 第 \d+–\d+ 行\n[^]*林羽在剑冢里拔出锈剑，剑身嗡鸣。/)
    assert.deepEqual(related.match(/^### 第 \d+ 章/gm), ['### 第 1 章'])
    assert.doesNotMatch(await book.text(4, { focus: '林羽在剑冢拔出锈剑' }), /剑冢塌了|后面的事/)
    assert.equal(await book.part(4, '相关前文', { focus: 'zebra' }), '## 相关前文\n（按 focus 检索，只找本章之前的章）\n没有找到。')
    assert.equal(await book.part(1, '相关前文', { focus: '锈剑' }), undefined)
})

test('who appears: focus first, then people, then what is named most; terms and the ledger are one, and the author\'s tracking setting counts', async () => {
    const term = (id, title, more = {}) => ({ id, title, categoryId: 'characters', description: `${title}的简介。`, ...more })
    const book = await seed('people', {
        chapters: [{ prose: ['客栈里，乙和乙哥说话，苏雪听着。苏雪笑了。客栈，客栈。小林路过。anna said hi to Annabel. 密探在暗处。旧人也在。'] }],
        entities: [['林羽', 'CHARACTER', ['小林']], ['密探首领', 'CHARACTER', ['密探'], 't-secret']],
        terms: [
            term('t-inn', '客栈', { categoryId: 'locations' }), term('t-su', '苏雪'), term('t-lin', '林羽', { aliases: '羽哥' }), term('t-one', '乙'), term('t-far', '远客'),
            term('t-ann', 'Ann'), term('t-anna', 'Anna'), term('t-secret', '暗桩', { aiContextPolicy: 'never' }), term('t-always', '天道', { categoryId: 'lore', aiContextPolicy: 'always' }), term('t-old', '旧人', { archived: true }),
        ],
    })
    const names = async (args) => (await book.part(1, '出场的人和物', args)).match(/(?<=^### )[^（\n]+/gm)
    assert.deepEqual(await names(), ['苏雪', '林羽 [people-林羽]', 'Anna', '客栈', '天道'])
    assert.deepEqual((await names({ focus: '远客住进客栈' })).slice(0, 3), ['远客', '客栈', '苏雪'])
    const nobody = await seed('nobody', { chapters: [{ prose: ['风很大。'] }] })
    assert.equal(await nobody.part(1, '出场的人和物'), '## 出场的人和物\n本章正文、章纲和 focus 里没有认出词条或账本里的名字。')
})

test('when the room is short, whoever comes first gets three states before anyone further down is described', async () => {
    const people = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六']
    const book = await seed('scarce', {
        chapters: [{ prose: ['开场。'], summary: '一', moments: [] }, { prose: [`${people.join('、')}都来了，还有庚七。`] }],
        entities: [...people, '庚七'].map((name) => [name, 'CHARACTER']),
        facts: people.flatMap((name) => ['LOCATION', 'CONDITION', 'POSSESSION', 'RELATION', 'INTENT'].map((category, index) => [`少${name}${index}`, category, name, null, `${name}的${'长'.repeat(90)}。`, null, null, 1])),
    })
    const part = await book.part(2, '出场的人和物')
    assert.ok(part.length <= 1_600, String(part.length))
    const shown = people.map((name) => (part.match(new RegExp(`^- \\[少${name}\\d\\] `, 'gm')) ?? []).length)
    assert.deepEqual(shown.slice(0, 3), [3, 3, 3])
    // No one is described by a bare name: those without room are named at the end.
    for (const [index, name] of people.entries()) assert.equal(part.includes(`### ${name} `), shown[index] > 0, name)
    assert.equal(shown.at(-1), 0)
    assert.match(part, /\n还提到：[^\n]*己六、庚七$/)
})

test('states share the room in turns, one of each kind before a second of any', async () => {
    const people = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六', '庚七', '辛八', '壬九']
    const facts = people.flatMap((name) => ['TRAIT', 'INTENT', 'RELATION', 'LOCATION', 'CONDITION', 'POSSESSION', 'LOCATION'].map((category, index) =>
        [`${name}${index}`, category, name, null, `${name}的第${index}条，写得稍微长一点。`, null, null, 1]))
    const book = await seed('crowd', {
        chapters: [{ prose: ['开场。'], summary: '一', moments: [] }, { prose: [`${people.join('、')}都来了。`] }],
        entities: people.map((name) => [name, 'CHARACTER']),
        facts,
    })
    const part = await book.part(2, '出场的人和物')
    assert.ok(part.length <= 1_600, String(part.length))
    const shown = people.slice(0, 8).map((name) => (part.match(new RegExp(`(?<=^- \\[${name}\\d\\] )\\w+`, 'gm')) ?? []))
    assert.ok(Math.max(...shown.map((list) => list.length)) - Math.min(...shown.map((list) => list.length)) <= 1, JSON.stringify(shown))
    assert.deepEqual(shown[0], ['LOCATION', 'CONDITION', 'POSSESSION', 'RELATION', 'INTENT'].slice(0, shown[0].length))
    assert.ok(shown[0].length >= 3)
    assert.match(part, /^- \[甲一6\] LOCATION/m)
    assert.match(part, new RegExp(`### 甲一 \\[crowd-甲一\\]（状态共 7 条，列出 ${shown[0].length} 条）`))
    assert.match(part, /\n列得不全的，用 query_story_state 查。\n/)
    assert.match(part, /\n还提到：壬九$/)
})

test('the outlines get the room the rest leaves; under a tight limit the least important goes first and nothing exceeds it', async () => {
    const book = await seed('room', {
        chapters: [
            ...Array.from({ length: 3 }, (_, index) => ({ prose: [`林羽在剑冢练剑，第${index + 1}回。`, ...long('经过', 240)], summary: `摘要${index + 1}：${'林羽练剑。'.repeat(80)}`, moments: [] })),
            { outline: `章纲开头。${'林羽和苏雪去剑冢。'.repeat(300)}章纲结尾。` },
        ],
        actOutline: `卷纲开头。${'一路向北。'.repeat(1_200)}卷纲结尾。`,
        entities: [['林羽', 'CHARACTER'], ['苏雪', 'CHARACTER']],
        facts: [['r1', 'LOCATION', '林羽', null, '林羽在山上。', null, null, 1]],
    })
    const focus = '林羽在剑冢练剑'
    const usual = await book.text(4, { focus })
    assert.ok(usual.length <= 12_000 && usual.length > 11_900, String(usual.length))
    assert.match(usual, /章纲开头。[^]*章纲结尾。/)
    assert.match(usual, /## 第 1 卷：北境的卷纲\n卷纲开头。[^]*…\n（共 6,010 字符，这里没有给全，全文在 novel\/DetailedOutline\/acts\/1\.md）/)
    assert.match(usual, /（有删节，摘要全文在 novel\/outline\.md）/)

    for (const maxChars of [2_000, 2_500, 3_000, 4_000, 5_000, 7_000, 9_000]) {
        const text = await book.text(4, { focus, maxChars })
        assert.ok(text.length <= maxChars, `${maxChars}: ${text.length}`)
        assert.match(text, /练剑|经过/, 'the ending is always there')
    }
    const tight = await book.text(4, { focus, maxChars: 4_000 })
    assert.match(tight, /的卷纲\n（共 6,010 字符/)
    assert.match(tight, /## 相关前文\n（没有放下，用 retrieve_story_context 查）/)
    // The ending gives way before the people do, and keeps its last paragraphs.
    assert.match(tight, /r1/)
    const ending = tight.split(/\n\n(?=## )/)[1]
    assert.match(ending, /^## 上文：第 3 章[^]*经过第240段，说了些话。$/)
    assert.ok(ending.length < 2_000 && ending.length > 1_100, String(ending.length))
    assert.ok(usual.split(/\n\n(?=## )/)[1].length > 2_400)
    assert.match(tight, /章纲开头。[^]*…\n（共 2,710 字符，这里没有给全，全文在 novel\/DetailedOutline\/chapters\/room-c4\.md）/)
})

test('an English novel gets English', async () => {
    const book = await seed('english', {
        language: 'en',
        chapters: [{ prose: ['Mira left the inn.'], summary: 'Mira leaves.', moments: ['Dawn'] }, { prose: ['Mira walked all day.'] }, {}],
        moments: ['Dawn'],
        entities: [['Mira Holt', 'CHARACTER', ['Mira']]],
        facts: [['e1', 'LOCATION', 'Mira Holt', null, 'Mira is on the road.', 'Dawn', null, 1]],
        terms: [{ id: 't1', title: 'Mira Holt', categoryId: 'characters', description: 'A smith.' }],
    })
    assert.equal(await book.text(3, { focus: 'Mira at the inn' }), [
        'Chapter 3: Title 3 [english-c3], in Act 1: North. No prose yet.',
        'Previous: Chapter 2: Title 2 [english-c2], 20 words. Next: none.',
        'Ledger: 1 chapter has a summary; it is recorded, the latest being chapter 1. The prose has reached chapter 2; what changed after chapter 1 is not in the ledger.',
        'Neither the chapter nor its act has a detailed outline.',
        '',
        '## What comes before: Chapter 2: Title 2 [english-c2]',
        '(This chapter has no prose yet. This is all of that one; no need to read novel/chapters/english-c2.md.)',
        '',
        'Mira walked all day.',
        '',
        '## Summaries of the 2 chapters before',
        '### Chapter 1: Title 1 [english-c1]',
        'Mira leaves.',
        '### Chapter 2: Title 2 [english-c2]',
        '(No summary; its prose is above.)',
        '',
        '## People and things that appear',
        'The states are those that hold now in the ledger, which reaches chapter 1 only; see the summaries above for what changed since.',
        '### Mira Holt [english-Mira Holt] (term novel/terms/Mira Holt.md)',
        'A smith.',
        '- [e1] LOCATION: Mira is on the road. (since Dawn)',
        '',
        '## Related passages',
        '(Found by focus, in the chapters before this one only.)',
        '### Chapter 1: Title 1 [english-c1], novel/chapters/english-c1.md line 12',
        'Mira left the inn.',
    ].join('\n'))
})

test('it takes a chapter of the novel and limits within range; every session declares it', async () => {
    const book = await seed('args', { chapters: [{ prose: ['一。'] }] })
    for (const args of [{}, { chapterId: 'args-c1', maxChars: 1_999 }, { chapterId: 'args-c1', maxChars: 12_001 }, { chapterId: 'args-c1', topK: 3 }]) await book.fail(args)
    assert.match(await book.fail({ chapterId: 'elsewhere' }), /elsewhere was not found in this novel/)
    assert.deepEqual([book.spec.direct, book.spec.readOnly, book.spec.parameters.required], [true, true, ['chapterId']])
    assert.ok(book.spec.description.length + JSON.stringify(book.spec.parameters).length < 1_600)
})
