/* eslint-disable @typescript-eslint/no-require-imports */
// The index.md at the root of an Agent session: the text built from plain data, and the file written
// from a SQLite database built from the real migrations, next to the novel workspace it describes.
// Needs the generated Prisma client.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, before, describe, test } = require('node:test')
const { jiti } = require('./agent/tools/test-harness.cjs')
const { migrate, openDatabase } = require('./migration-test-db.cjs')
const { createPrismaSqliteAdapter } = require('./prisma-sqlite.cjs')

const OWNER = 'owner'
const NOVEL = 'novel'

let folder
let prisma
let index
let workspace
let storyState
/** SQL the client ran, while `recording` is on. */
const statements = []
let recording = false

before(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-workspace-index-')))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const { PrismaClient } = jiti('@/generated/prisma/client')
    prisma = new PrismaClient({
        adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()),
        log: [{ emit: 'event', level: 'query' }],
    })
    prisma.$on('query', (event) => {
        if (recording) statements.push(event.query)
    })
    // The modules read their client and their data folder from here when they are first loaded.
    globalThis.prisma = prisma
    process.env.OPENNOVELWRITER_DATA_DIR = path.join(folder, 'data')
    index = jiti('@/lib/server/agent-workspace-index')
    workspace = jiti('@/lib/server/novel-workspace')
    storyState = jiti('@/lib/server/story-state')
})

after(async () => {
    await prisma?.$disconnect()
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
})

// ---------------------------------------------------------------------------------------------
// The text

function chapter(id, actNumber, order, title, wordCount, hasSummary = false, recorded = false) {
    return { id, actNumber, order, title, wordCount, hasSummary, recorded }
}

/** A novel like a real one, small enough to read whole. Chapters are listed out of book order. */
function novel(overrides = {}) {
    return {
        title: '剑起星河',
        language: 'zh-CN',
        acts: [
            { number: 1, title: '风起宁州' },
            { number: 2, title: '星河初渡' },
            { number: 3, title: null },
            { number: 4, title: '尾声' },
        ],
        chapters: [
            chapter('ch-c', 1, 2, '盛会', 2500, true, true),
            chapter('ch-a', 1, 0, '少年', 1000, true, true),
            chapter('ch-b', 1, 1, '空章', 0),
            chapter('ch-d', 2, 0, '渡河', 3000, true),
            chapter('ch-e', 2, 1, '盛大开幕', 1234, true),
            chapter('ch-f', 3, 0, '', 0),
            chapter('ch-g', 3, 1, '终章', 0),
        ],
        outlineLength: 41102,
        // A file of a chapter that is gone is not counted.
        detailedOutlines: { chapterIds: ['ch-e', 'ch-d', 'ch-gone'], actNumbers: [2] },
        termCategories: [
            { label: '角色', terms: [{ title: '洛海瑶', fileName: '洛海瑶.md' }, { title: '魏无极', fileName: '魏无极.md' }] },
            { label: '物品', terms: [{ title: '锈剑', fileName: '锈剑.md' }] },
        ],
        snippetCount: 15,
        storyState: { entityCount: 73, factCount: 216 },
        materials: { count: 1, pageCount: 223 },
        ...overrides,
    }
}

const build = (input) => index.buildAgentWorkspaceIndexMarkdown(input)
const lines = (input) => build(input).split('\n')
const lineStarting = (input, prefix) => lines(input).find((line) => line.startsWith(prefix))
const opening = (input) => lines(input)[4]

/** Chapters 1…count in one act, each with `words(number)` words. */
function chaptersOf(count, words) {
    return Array.from({ length: count }, (_, index) => chapter(`ch-${index + 1}`, 1, index, `第${index + 1}章`, words(index + 1)))
}

describe('the text', () => {
    test('a novel like a real one, in Chinese', () => {
        assert.equal(build(novel()), [
            '<!-- 由 OpenNovelWriter 生成：每轮对话开始和每次用工具修改小说之后更新。请勿直接编辑此文件。 -->',
            '',
            '# 工作区索引',
            '',
            '《剑起星河》：4 卷，7 章，7,734 字。正文写到第 5 章「盛大开幕」，之后的第 6、7 章还没有正文；它之前另有 1 章没有正文。',
            '',
            '路径都从工作目录写起。`novel/` 只读，改小说用 ONW 工具；只有 `artifacts/` 可写。',
            '',
            '## 文件',
            '',
            '- `novel/chapters.md`：章节目录，7 章，每章一行：全书章号、章名、字数、chapter_id。按章号或章名找 chapter_id 时，在里面搜那一行。',
            '- `novel/outline.md`：卷摘要和各章摘要，41,102 字符，4 章有摘要。要知道「发生过什么」时用；按章号搜，不要通读；只为找 id 不要读它。找某人某物第一次出现、某件事在哪一章，在里面搜名字，从最前面的几处看起。',
            '- `novel/chapters/<chapter_id>.md`：一章的摘要和正文，7 个文件。文件名是 chapter_id，不是章名；按内容找（一句原话、一个名字）直接搜；记不清原词，用 `retrieve_story_context`。正文里单独一行的 `* * *` 是章内的分隔线。',
            '- `novel/DetailedOutline/chapters/<chapter_id>.md`、`novel/DetailedOutline/acts/<卷号>.md`：细纲。章纲 2 篇（第 4–5 章），卷纲 1 篇（第 2 卷）；没写的没有文件。',
            '- `novel/terms/<词条名>.md`：词条，3 个，名单见下。',
            '- `novel/snippets.md`：片段索引，15 条；正文在 `novel/snippets/<snippet_id>.md`。',
            '- `novel/story-state/`：剧情状态，人物与事物 73 个，事实 216 条。4 章有摘要，其中 2 章已记入，最靠后的是第 3 章；正文已到第 5 章，第 3 章之后的变化不在里面。查某人某物的状态用 `query_story_state`，不用翻这些文件。',
            '    - `now.md`：现在成立的状态，按人物与事物分组。',
            '    - `timeline.md`：按故事里的先后列出时间点，和每个时间点上发生、开始、结束的事。查「什么时候发生了什么」搜它。',
            '    - `entities.md`：人物与事物和它们的别名。',
            '    - `pending.md`：待处理的问题，和有摘要却还没记入的章。',
            '- `novel/materials/`：作者导入的参考资料，1 份，共 223 页。可能是整本书，不要整份通读。任务要用到史实、设定出处或原文措辞时，先读 `novel/materials/index.md`（每份资料的名称、作者写的用途和规模）；有对得上的，就在它的目录 `novel/materials/<material_id>/` 里搜关键词，只读相关的几页（该目录的 `index.md` 是分页目录，正文按页分成 `0001.md`、`0002.md`……），并在回复里说明出自哪份资料的哪一章或第几页。与资料无关的任务不要翻这个目录。',
            '- `artifacts/`：你的草稿，以及工具的输入和输出。',
            '',
            '## 各卷',
            '',
            '| 卷 | 章号 | 章数 | 字数 |',
            '| --- | --- | --- | --- |',
            '| 第 1 卷：风起宁州 | 1–3 | 3 | 3,500 |',
            '| 第 2 卷：星河初渡 | 4–5 | 2 | 4,234 |',
            '| 第 3 卷 | 6–7 | 2 | 0 |',
            '| 第 4 卷：尾声 | — | 0 | 0 |',
            '',
            '## 词条名单',
            '',
            '文件名就是词条名。',
            '',
            '- 角色（2）：洛海瑶、魏无极',
            '- 物品（1）：锈剑',
            '',
        ].join('\n'))
    })

    test('no ids anywhere', () => {
        const text = build(novel())
        for (const id of ['ch-a', 'ch-c', 'ch-e', 'ch-gone']) assert.ok(!text.includes(id), id)
    })

    test('no chapters', () => {
        const input = novel({ acts: [], chapters: [], detailedOutlines: { chapterIds: [], actNumbers: [] } })
        assert.equal(opening(input), '《剑起星河》：0 卷，0 章，0 字。还没有章节。')
        assert.ok(lines(input).includes('还没有卷。'))
        assert.ok(!lines(input).some((line) => line.startsWith('| ')))
        assert.equal(lineStarting(input, '- `novel/outline.md`'), '- `novel/outline.md`：卷摘要和各章摘要，41,102 字符，还没有哪一章有摘要。要知道「发生过什么」时用；按章号搜，不要通读；只为找 id 不要读它。找某人某物第一次出现、某件事在哪一章，在里面搜名字，从最前面的几处看起。')
        assert.equal(lineStarting(input, '- `novel/DetailedOutline/'), '- `novel/DetailedOutline/chapters/<chapter_id>.md`、`novel/DetailedOutline/acts/<卷号>.md`：细纲。章纲 0 篇，卷纲 0 篇；没写的没有文件。')
        // An act with no chapters still counts as one, as novel/chapters.md counts it.
        assert.equal(opening(novel({ acts: [{ number: 1, title: '风起' }], chapters: [] })), '《剑起星河》：1 卷，0 章，0 字。还没有章节。')
    })

    test('chapters but no text', () => {
        assert.equal(opening(novel({ chapters: chaptersOf(3, () => 0), acts: [] })), '《剑起星河》：1 卷，3 章，0 字。还没有哪一章有正文。')
    })

    test('the last written chapter is the last one', () => {
        assert.equal(opening(novel({ chapters: chaptersOf(3, () => 10), acts: [] })), '《剑起星河》：1 卷，3 章，30 字。正文写到第 3 章「第3章」。')
        const untitled = [chapter('ch-1', 1, 0, '  ', 10)]
        assert.equal(opening(novel({ chapters: untitled, acts: [] })), '《剑起星河》：1 卷，1 章，10 字。正文写到第 1 章。')
    })

    test('empty chapters after the last written one are named up to five, then counted', () => {
        const five = chaptersOf(8, (number) => (number <= 3 ? 100 : 0))
        assert.equal(opening(novel({ chapters: five, acts: [] })), '《剑起星河》：1 卷，8 章，300 字。正文写到第 3 章「第3章」，之后的第 4、5、6、7、8 章还没有正文。')
        const six = chaptersOf(9, (number) => (number <= 3 ? 100 : 0))
        assert.equal(opening(novel({ chapters: six, acts: [] })), '《剑起星河》：1 卷，9 章，300 字。正文写到第 3 章「第3章」，之后还有 6 章没有正文。')
    })

    test('empty chapters before the last written one are counted', () => {
        const words = { 1: 100, 2: 0, 3: 0, 4: 200, 5: 0, 6: 300 }
        const before = chaptersOf(6, (number) => words[number])
        assert.equal(opening(novel({ chapters: before, acts: [] })), '《剑起星河》：1 卷，6 章，600 字。正文写到第 6 章「第6章」；它之前另有 3 章没有正文。')
        const both = chaptersOf(14, (number) => (number === 1 || number === 4 ? 100 : 0))
        assert.equal(opening(novel({ chapters: both, acts: [] })), '《剑起星河》：1 卷，14 章，200 字。正文写到第 4 章「第4章」，之后还有 10 章没有正文；它之前另有 2 章没有正文。')
    })

    test('book-wide numbers follow the acts, then the order inside each act, as novel/chapters.md numbers them', () => {
        const input = novel({
            acts: [{ number: 2, title: '后' }, { number: 1, title: '前' }],
            chapters: [chapter('z', 2, 0, '丙', 5), chapter('y', 1, 1, '乙', 0), chapter('x', 1, 1, '甲', 0)],
        })
        // Order is not unique: a tie goes by id, x before y.
        assert.equal(opening(input), '《剑起星河》：2 卷，3 章，5 字。正文写到第 3 章「丙」；它之前另有 2 章没有正文。')
        assert.ok(lines(input).includes('| 第 1 卷：前 | 1–2 | 2 | 0 |'))
        assert.ok(lines(input).includes('| 第 2 卷：后 | 3 | 1 | 5 |'))
    })

    test('a | in an act title does not break the table', () => {
        assert.ok(lines(novel({ acts: [{ number: 1, title: '甲|乙' }], chapters: [] })).includes('| 第 1 卷：甲\\|乙 | — | 0 | 0 |'))
    })

    test('detailed outlines are listed in ranges up to twenty, then counted', () => {
        const chapters = chaptersOf(60, () => 10)
        const every = (count, step) => Array.from({ length: count }, (_, index) => `ch-${1 + index * step}`)
        const listed = lineStarting(novel({ chapters, acts: [], detailedOutlines: { chapterIds: [...every(20, 2), 'ch-2', 'ch-3'], actNumbers: [1, 2, 3, 5] } }), '- `novel/DetailedOutline/')
        assert.match(listed, /章纲 21 篇（第 1–3、5、7、9、11、13、15、17、19、21、23、25、27、29、31、33、35、37、39 章），卷纲 4 篇（第 1–3、5 卷）；/)
        const counted = lineStarting(novel({ chapters, acts: [], detailedOutlines: { chapterIds: every(21, 2), actNumbers: [] } }), '- `novel/DetailedOutline/')
        assert.match(counted, /细纲。章纲 21 篇，卷纲 0 篇；没写的没有文件。$/)
    })

    test('a category of more than fifty terms lists the first fifty', () => {
        const terms = Array.from({ length: 120 }, (_, index) => ({ title: `人物${index + 1}`, fileName: `人物${index + 1}.md` }))
        const line = lineStarting(novel({ termCategories: [{ label: '角色', terms }] }), '- 角色')
        assert.equal(line, `- 角色（120）：${terms.slice(0, 50).map((term) => term.title).join('、')}……等共 120 个，其余见 \`novel/terms/\``)
        assert.equal(lineStarting(novel({ termCategories: [{ label: '角色', terms }] }), '- `novel/terms/'), '- `novel/terms/<词条名>.md`：词条，120 个，名单见下。')
    })

    test('a term whose file name is not its title says so', () => {
        const input = novel({
            termCategories: [{ label: '物品', terms: [{ title: 'A/B', fileName: 'A-B.md' }, { title: '锈剑', fileName: '锈剑.md' }, { title: '锈 剑', fileName: '锈 剑-2.md' }] }],
        })
        assert.ok(lines(input).includes('文件名就是词条名，注明的除外。'))
        assert.ok(lines(input).includes('- 物品（3）：A/B（文件名 A-B.md）、锈剑、锈 剑（文件名 锈 剑-2.md）'))
        // A title with runs of spaces has them as one in its file name, so it is not noted.
        const spaced = novel({ termCategories: [{ label: '角色', terms: [{ title: '白  露', fileName: '白 露.md' }] }] })
        assert.ok(lines(spaced).includes('文件名就是词条名。'))
        assert.ok(lines(spaced).includes('- 角色（1）：白 露'))
    })

    test('no terms', () => {
        const input = novel({ termCategories: [] })
        assert.equal(lineStarting(input, '- `novel/terms/'), '- `novel/terms/<词条名>.md`：词条，还没有。')
        const text = build(input)
        assert.ok(text.endsWith('## 词条名单\n\n还没有词条。\n'))
        assert.ok(!text.includes('文件名就是词条名'))
    })

    test('an empty ledger is said to be empty, without its files', () => {
        const chapters = novel().chapters.map((item) => ({ ...item, recorded: false }))
        const input = novel({ chapters, storyState: { entityCount: 0, factCount: 0 } })
        assert.equal(lineStarting(input, '- `novel/story-state/`'), '- `novel/story-state/`：剧情状态，还是空的。4 章有摘要，都还没有记入。')
        assert.ok(!build(input).includes('now.md'))
        assert.ok(!build(input).includes('pending.md'))
        const unsummarized = novel({ chapters: chaptersOf(2, () => 10), acts: [], storyState: { entityCount: 0, factCount: 0 } })
        assert.equal(lineStarting(unsummarized, '- `novel/story-state/`'), '- `novel/story-state/`：剧情状态，还是空的。还没有哪一章有摘要。')
    })

    test('how far the ledger reaches', () => {
        const allRecorded = novel().chapters.map((item) => ({ ...item, recorded: item.hasSummary }))
        assert.equal(
            lineStarting(novel({ chapters: allRecorded }), '- `novel/story-state/`'),
            '- `novel/story-state/`：剧情状态，人物与事物 73 个，事实 216 条。4 章有摘要，都已记入，最靠后的是第 5 章。查某人某物的状态用 `query_story_state`，不用翻这些文件。',
        )
        const toTheEnd = chaptersOf(3, () => 10).map((item) => ({ ...item, hasSummary: true, recorded: true }))
        assert.equal(
            lineStarting(novel({ chapters: toTheEnd, acts: [] }), '- `novel/story-state/`'),
            '- `novel/story-state/`：剧情状态，人物与事物 73 个，事实 216 条。3 章有摘要，都已记入，最靠后的是第 3 章。查某人某物的状态用 `query_story_state`，不用翻这些文件。',
        )
        // A source of a chapter whose summary was emptied since does not count, as in pending.md.
        const emptied = novel().chapters.map((item) => ({ ...item, recorded: item.id === 'ch-b' }))
        assert.equal(
            lineStarting(novel({ chapters: emptied }), '- `novel/story-state/`'),
            '- `novel/story-state/`：剧情状态，人物与事物 73 个，事实 216 条。4 章有摘要，都还没有记入。查某人某物的状态用 `query_story_state`，不用翻这些文件。',
        )
    })

    test('no materials', () => {
        const input = novel({ materials: { count: 0, pageCount: 0 } })
        assert.equal(lineStarting(input, '- `novel/materials/`'), '- `novel/materials/`：没有参考资料。')
        assert.ok(!build(input).includes('material_id'))
    })

    test('no snippets', () => {
        assert.equal(lineStarting(novel({ snippetCount: 0 }), '- `novel/snippets.md`'), '- `novel/snippets.md`：片段索引，还没有片段。')
    })

    test('an English novel says the same things in the same places', () => {
        const english = novel({
            title: 'The Star River',
            language: 'en',
            acts: [{ number: 1, title: 'Wind over Ningzhou' }, { number: 2, title: 'First Crossing' }, { number: 3, title: null }, { number: 4, title: 'Epilogue' }],
            chapters: novel().chapters.map((item) => ({ ...item, title: { 盛大开幕: 'Grand Opening' }[item.title] ?? item.title })),
            termCategories: [
                { label: 'Character', terms: [{ title: 'Luo Haiyao', fileName: 'Luo Haiyao.md' }, { title: 'Wei Wuji', fileName: 'Wei Wuji.md' }] },
                { label: 'Item', terms: [{ title: 'A/B', fileName: 'A-B.md' }] },
            ],
        })
        const text = lines(english)
        assert.equal(text[0], '<!-- Generated by OpenNovelWriter: updated at the start of every turn and after every tool that changes the novel. Do not edit this file directly. -->')
        assert.equal(text[4], '"The Star River": 4 acts, 7 chapters, 7,734 words. The prose reaches chapter 5, "Grand Opening". Chapters 6 and 7 after it have no prose yet. 1 chapter before it has no prose either.')
        assert.ok(text.includes('Paths are written from the working directory. `novel/` is read-only: change the novel with ONW\'s tools. Only `artifacts/` is writable.'))
        assert.equal(lineStarting(english, '- `novel/outline.md`'), '- `novel/outline.md`: the act summaries and chapter summaries, 41,102 characters; 4 chapters have a summary. Use it to learn what has happened; search it by chapter number instead of reading it through; do not read it only to find an id. To find where someone or something first appears, or in which chapter something happens, search the name here and start from the first matches.')
        assert.equal(lineStarting(english, '- `novel/DetailedOutline/'), '- `novel/DetailedOutline/chapters/<chapter_id>.md`, `novel/DetailedOutline/acts/<act number>.md`: detailed outlines. 2 chapter outlines (chapters 4–5), 1 act outline (act 2); an outline that is not written has no file.')
        assert.equal(lineStarting(english, '- `novel/story-state/`'), '- `novel/story-state/`: the Story State ledger: 73 people and things, 216 facts. 4 chapters have a summary; 2 of them are recorded, the latest being chapter 3. The prose has reached chapter 5; what changed after chapter 3 is not in the ledger. To look up the state of someone or something, use `query_story_state` rather than these files.')
        assert.match(lineStarting(english, '- `novel/materials/`'), /^- `novel\/materials\/`: reference materials the author imported, 1 material, 223 pages in all\. /)
        assert.ok(text.includes('| Act 1: Wind over Ningzhou | 1–3 | 3 | 3,500 |'))
        assert.ok(text.includes('| Act 4: Epilogue | — | 0 | 0 |'))
        assert.ok(text.includes('File names are the term names, except where noted.'))
        assert.ok(text.includes('- Item (1): A/B (file A-B.md)'))

        // The same lines in the same places: every line that is a heading, a table row, a list item or blank in one is so in the other.
        const shape = (line) => (line === '' ? 'blank' : /^#+ /.test(line) ? line.match(/^#+/)[0] : line.startsWith('|') ? 'row' : /^ *- /.test(line) ? line.match(/^ *- /)[0] : 'text')
        assert.deepEqual(text.map(shape), lines(novel({ termCategories: [{ label: '角色', terms: [{ title: '洛海瑶', fileName: '洛海瑶.md' }, { title: '魏无极', fileName: '魏无极.md' }] }, { label: '物品', terms: [{ title: 'A/B', fileName: 'A-B.md' }] }] })).map(shape))
    })

    test('English counts and lists', () => {
        const en = (overrides) => novel({ title: 'T', language: 'en-US', acts: [], ...overrides })
        assert.equal(opening(en({ chapters: [] })), '"T": 0 acts, 0 chapters, 0 words. There are no chapters yet.')
        assert.equal(opening(en({ chapters: chaptersOf(1, () => 0) })), '"T": 1 act, 1 chapter, 0 words. No chapter has any prose yet.')
        assert.equal(opening(en({ chapters: chaptersOf(2, (number) => (number === 1 ? 1 : 0)) })), '"T": 1 act, 2 chapters, 1 word. The prose reaches chapter 1, "第1章". Chapter 2 after it has no prose yet.')
        assert.equal(opening(en({ chapters: chaptersOf(4, (number) => (number === 1 ? 5 : 0)) })), '"T": 1 act, 4 chapters, 5 words. The prose reaches chapter 1, "第1章". Chapters 2, 3 and 4 after it have no prose yet.')
        assert.equal(opening(en({ chapters: chaptersOf(9, (number) => (number === 3 ? 5 : 0)) })), '"T": 1 act, 9 chapters, 5 words. The prose reaches chapter 3, "第3章". The 6 chapters after it have no prose yet. 2 chapters before it have no prose either.')
        const terms = Array.from({ length: 51 }, (_, item) => ({ title: `N${item + 1}`, fileName: `N${item + 1}.md` }))
        assert.match(lineStarting(en({ termCategories: [{ label: 'Character', terms }] }), '- Character'), /^- Character \(51\): N1, N2, .*, N50 and 1 more; the rest are in `novel\/terms\/`$/)
        assert.equal(lineStarting(en({ materials: { count: 0, pageCount: 0 } }), '- `novel/materials/`'), '- `novel/materials/`: no reference materials.')
        const empty = en({ chapters: [], storyState: { entityCount: 0, factCount: 0 } })
        assert.equal(lineStarting(empty, '- `novel/story-state/`'), '- `novel/story-state/`: the Story State ledger, still empty. No chapter has a summary yet.')
        assert.equal(build(en({ termCategories: [] })).split('## Terms\n\n')[1], 'No terms yet.\n')
    })
})

describe('the terms by category', () => {
    test('categories in the panel\'s order, terms by name, only active ones, with their file names', () => {
        const state = {
            customCategories: [{ id: 'realm', label: '境界' }, { id: 'sect', label: '门派' }],
            entries: [
                { id: 't1', title: '魏无极', categoryId: 'characters' },
                { id: 't2', title: '流云宗', categoryId: 'sect' },
                { id: 't3', title: '筑基', categoryId: 'realm' },
                { id: 't4', title: '剑意', categoryId: 'gone' },
                { id: 't5', title: 'A/B', categoryId: 'items' },
                { id: 't6', title: 'Bai Lu', categoryId: 'characters' },
                { id: 't7', title: '白露', categoryId: 'characters' },
                { id: 't8', title: '旧稿', categoryId: 'lore', archived: true },
                { id: 't9', title: '洛海瑶' },
            ],
        }
        assert.deepEqual(index.groupAgentWorkspaceIndexTerms('zh-CN', state), [
            { label: '角色', terms: [{ title: 'Bai Lu', fileName: 'Bai Lu.md' }, { title: '白露', fileName: '白露.md' }, { title: '洛海瑶', fileName: '洛海瑶.md' }, { title: '魏无极', fileName: '魏无极.md' }] },
            { label: '物品', terms: [{ title: 'A/B', fileName: 'A-B.md' }] },
            { label: '境界', terms: [{ title: '筑基', fileName: '筑基.md' }] },
            { label: '门派', terms: [{ title: '流云宗', fileName: '流云宗.md' }] },
            // A category no longer shown in the panel still has its terms' files.
            { label: 'gone', terms: [{ title: '剑意', fileName: '剑意.md' }] },
        ])
        assert.deepEqual(index.groupAgentWorkspaceIndexTerms('en', null), [])
    })
})

// ---------------------------------------------------------------------------------------------
// The file

describe('the file, from the database', () => {
    let sessionPath
    let indexPath

    before(async () => {
        sessionPath = path.join(folder, 'session')
        fs.mkdirSync(sessionPath)
        indexPath = path.join(sessionPath, 'index.md')

        await prisma.user.create({ data: { id: OWNER, username: OWNER, email: 'owner@example.com', password: 'x' } })
        await prisma.novel.create({ data: { id: NOVEL, title: '剑起星河', language: 'zh-CN', ownerId: OWNER } })
        await prisma.act.createMany({ data: [{ novelId: NOVEL, number: 1, title: '风起宁州' }, { novelId: NOVEL, number: 2, title: '星河初渡' }] })
        await prisma.chapter.createMany({
            data: [
                { id: 'c1', novelId: NOVEL, actNumber: 1, order: 0, title: '少年', wordCount: 1200, summary: '洛海瑶入草药堂。', content: '<p>正文一。</p>' },
                // A summary of nothing but spaces is no summary, to outline.md and to the ledger.
                { id: 'c2', novelId: NOVEL, actNumber: 1, order: 1, title: '空章', wordCount: 0, summary: ' \n　', content: '' },
                { id: 'c3', novelId: NOVEL, actNumber: 2, order: 0, title: '渡河', wordCount: 3000, summary: '众人渡河。', content: '<p>正文三。</p>' },
                { id: 'c4', novelId: NOVEL, actNumber: 2, order: 1, title: '盛大开幕', wordCount: 0, content: '' },
            ],
        })
        await prisma.outline.createMany({
            data: [
                { novelId: NOVEL, type: 'CHAPTER', chapterId: 'c3', content: '渡河之前先写清楚谁在船上。', wordCount: 12 },
                { novelId: NOVEL, type: 'CHAPTER', chapterId: 'c4', content: '', wordCount: 0 },
                { novelId: NOVEL, type: 'ACT', actNumber: 2, content: '第二卷的走向。', wordCount: 6 },
            ],
        })
        await prisma.snippet.createMany({ data: [{ novelId: NOVEL, content: '片段一' }, { novelId: NOVEL, content: '片段二' }] })
        await prisma.novelTermState.create({
            data: {
                novelId: NOVEL,
                stateJson: JSON.stringify({ entries: [
                    { id: 't1', title: '洛海瑶', categoryId: 'characters', description: '草药堂的学徒。' },
                    { id: 't2', title: '锈剑/残魂', categoryId: 'items', description: '魏无极的残魂寄居其中。' },
                    { id: 't3', title: '旧稿', categoryId: 'lore', archived: true },
                ] }),
            },
        })
        await prisma.storyEntity.createMany({
            data: [
                { id: 'e1', novelId: NOVEL, name: '洛海瑶', normalizedName: '洛海瑶', kind: 'CHARACTER' },
                { id: 'e2', novelId: NOVEL, name: '锈剑', normalizedName: '锈剑', kind: 'ITEM' },
            ],
        })
        await prisma.storyFact.createMany({
            data: [
                { id: 'f1', novelId: NOVEL, subjectEntityId: 'e1', category: 'LOCATION', factText: '洛海瑶在草药堂。' },
                { id: 'f2', novelId: NOVEL, subjectEntityId: 'e2', category: 'POSSESSION', factText: '锈剑在洛海瑶手里。' },
                { id: 'f3', novelId: NOVEL, subjectEntityId: 'e1', category: 'UNCATEGORIZED', factText: '没有来源。' },
            ],
        })
        await prisma.storyEpisode.createMany({
            data: [
                { id: 'ep1', novelId: NOVEL, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c1', content: '洛海瑶入草药堂。', contentHash: 'h1' },
                // No longer counts: chapter 3 is not recorded.
                { id: 'ep2', novelId: NOVEL, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c3', content: '众人渡河。', contentHash: 'h3', inactiveAt: new Date(), inactiveReason: 'SUPERSEDED' },
                // Read from a summary that has since been blanked: chapter 2 has none, so it is not counted.
                { id: 'ep3', novelId: NOVEL, sourceKind: 'CHAPTER_SUMMARY', sourceChapterId: 'c2', content: '旧摘要。', contentHash: 'h2' },
                { id: 'ep4', novelId: NOVEL, sourceKind: 'MANUAL', content: '作者补记。', contentHash: 'h4' },
            ],
        })
        await prisma.material.create({
            data: { id: 'm1', novelId: NOVEL, name: '宁州志', format: 'markdown', content: ['# 卷一', '', '宁州在南。', '', '# 卷二', '', '星河在北。', ''].join('\n') },
        })
        await workspace.ensureNovelWorkspace(OWNER, NOVEL)
    })

    const write = (ownerId = OWNER, novelId = NOVEL) => index.writeAgentWorkspaceIndex({ ownerId, novelId, filePath: indexPath })
    const read = () => fs.readFileSync(indexPath, 'utf8').split('\n')
    const startingWith = (prefix) => read().find((line) => line.startsWith(prefix))

    test('the numbers are the novel workspace\'s and the ledger\'s', async () => {
        recording = true
        statements.length = 0
        try {
            await write()
        } finally {
            recording = false
        }
        // One statement per table, each held to this novel; the materials were measured by the
        // workspace sync, so no text of theirs is read again.
        assert.equal(statements.length, 9, statements.join('\n'))
        for (const statement of statements) {
            assert.doesNotMatch(statement, /`(content|factText|description)`|WHERE 1=1/, statement)
            assert.match(statement, /`novelId` (= \?|IN \(\?\))|`Novel`.`id` = \?/, statement)
        }

        const stat = fs.lstatSync(indexPath)
        assert.ok(stat.isFile())
        assert.equal(stat.mode & 0o777, 0o444)

        const root = workspace.getNovelWorkspacePath(OWNER, NOVEL)
        const outline = fs.readFileSync(path.join(root, 'outline.md'), 'utf8')
        const pages = fs.readFileSync(path.join(root, 'materials', 'index.md'), 'utf8').match(/(\d+) 页/)[1]
        const scope = { ownerId: OWNER, novelId: NOVEL }
        const pending = await storyState.getStoryStatePending(prisma, scope)
        const snapshot = await storyState.getStoryStateSnapshot(prisma, scope)
        assert.deepEqual(pending.chapters, { withSummary: 2, recorded: 1, latestRecorded: 1, latestWritten: 3 })
        assert.deepEqual(await storyState.getStoryStateCoverage(prisma, scope), { ...pending.chapters, entityCount: snapshot.entities.length, factCount: snapshot.facts.length })

        assert.equal(read()[4], '《剑起星河》：2 卷，4 章，4,200 字。正文写到第 3 章「渡河」，之后的第 4 章还没有正文；它之前另有 1 章没有正文。')
        assert.equal(startingWith('- `novel/outline.md`'), `- \`novel/outline.md\`：卷摘要和各章摘要，${outline.length} 字符，${pending.chapters.withSummary} 章有摘要。要知道「发生过什么」时用；按章号搜，不要通读；只为找 id 不要读它。找某人某物第一次出现、某件事在哪一章，在里面搜名字，从最前面的几处看起。`)
        assert.match(startingWith('- `novel/DetailedOutline/'), /细纲。章纲 1 篇（第 3 章），卷纲 1 篇（第 2 卷）；没写的没有文件。$/)
        assert.equal(startingWith('- `novel/terms/'), '- `novel/terms/<词条名>.md`：词条，2 个，名单见下。')
        assert.equal(startingWith('- `novel/snippets.md`'), '- `novel/snippets.md`：片段索引，2 条；正文在 `novel/snippets/<snippet_id>.md`。')
        assert.equal(
            startingWith('- `novel/story-state/`'),
            `- \`novel/story-state/\`：剧情状态，人物与事物 ${snapshot.entities.length} 个，事实 ${snapshot.facts.length} 条。2 章有摘要，其中 1 章已记入，最靠后的是第 1 章；正文已到第 3 章，第 1 章之后的变化不在里面。查某人某物的状态用 \`query_story_state\`，不用翻这些文件。`,
        )
        assert.match(startingWith('- `novel/materials/`'), new RegExp(`^- \`novel/materials/\`：作者导入的参考资料，1 份，共 ${pages} 页。`))
        assert.ok(read().includes('| 第 1 卷：风起宁州 | 1–2 | 2 | 1,200 |'))
        assert.ok(read().includes('| 第 2 卷：星河初渡 | 3–4 | 2 | 3,000 |'))
        assert.ok(read().includes('文件名就是词条名，注明的除外。'))
        assert.ok(read().includes('- 角色（1）：洛海瑶'))
        assert.ok(read().includes('- 物品（1）：锈剑/残魂（文件名 锈剑-残魂.md）'))
        assert.ok(fs.existsSync(path.join(workspace.getNovelWorkspaceTermsPath(OWNER, NOVEL), '锈剑-残魂.md')))
        assert.deepEqual(fs.readdirSync(sessionPath), ['index.md'])
    })

    test('nothing changed, the file is not written again', async () => {
        await write()
        const longAgo = new Date('2020-01-01T00:00:00Z')
        fs.utimesSync(indexPath, longAgo, longAgo)
        const inode = fs.statSync(indexPath).ino
        await write()
        assert.equal(fs.statSync(indexPath).mtimeMs, longAgo.getTime())
        assert.equal(fs.statSync(indexPath).ino, inode)
    })

    test('a change in the database shows at the next write', async () => {
        await prisma.chapter.update({ where: { id: 'c4' }, data: { wordCount: 800 } })
        await prisma.storyEpisode.update({ where: { id: 'ep2' }, data: { inactiveAt: null, inactiveReason: null } })
        try {
            await write()
            assert.equal(read()[4], '《剑起星河》：2 卷，4 章，5,000 字。正文写到第 4 章「盛大开幕」；它之前另有 1 章没有正文。')
            assert.match(startingWith('- `novel/story-state/`'), /2 章有摘要，都已记入，最靠后的是第 3 章；正文已到第 4 章，第 3 章之后的变化不在里面。查/)
        } finally {
            await prisma.chapter.update({ where: { id: 'c4' }, data: { wordCount: 0 } })
            await prisma.storyEpisode.update({ where: { id: 'ep2' }, data: { inactiveAt: new Date(), inactiveReason: 'SUPERSEDED' } })
        }
    })

    test('another owner\'s novel, or none, leaves no file', async () => {
        await write()
        assert.ok(fs.existsSync(indexPath))
        await write('someone-else')
        assert.equal(fs.lstatSync(indexPath, { throwIfNoEntry: false }), undefined)
        await write(OWNER, 'no-such-novel')
        assert.equal(fs.lstatSync(indexPath, { throwIfNoEntry: false }), undefined)
        await write()
        assert.ok(fs.lstatSync(indexPath).isFile())
    })
})
