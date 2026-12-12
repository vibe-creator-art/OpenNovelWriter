/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { CONTENT_SEARCH_KINDS, searchContent } = require('./content-search.cjs')
const { buildTermProjectionSnapshots } = require('./novel-workspace-terms.cjs')
const {
    buildNovelWorkspaceOutlineMarkdown, buildNovelWorkspaceChapterMarkdown,
    buildNovelWorkspaceDetailedOutlineMarkdown, buildNovelWorkspaceSnippetMarkdown,
} = require('./novel-workspace-projection.cjs')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./agent/tools/test-harness.cjs')

function fixture(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-content-search-'))
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
    const workspaceRoot = path.join(directory, 'agent', 'novels', 'owner')
    const novelPath = path.join(workspaceRoot, 'novel')
    const sessionPath = path.join(directory, 'session')
    fs.mkdirSync(novelPath, { recursive: true })
    fs.mkdirSync(sessionPath)
    fs.symlinkSync(novelPath, path.join(sessionPath, 'novel'))
    const terms = [
        { id: 'term-b', title: '重逢', categoryId: 'characters', aliases: 'SECRET_ALIAS', description: 'SECRET_BODY', tags: ['重要', '共享'] },
        { id: 'term-a', title: '重逢', categoryId: 'characters', tags: ['重要'] },
        { id: 'term-0', title: '归档人物', archived: true, tags: ['归档专用', '共享'] },
    ]
    const novel = {
        id: 'novel', title: '重逢故事', language: 'zh-CN',
        acts: [{ id: 'act-id', number: 2, title: '重逢之路' }],
        chapters: [
            { id: 'chapter-b', title: '重逢', actNumber: 2, order: 1, content: '<p>SECRET_BODY</p>', summary: 'SECRET_SUMMARY' },
            { id: 'chapter-a', title: '重逢', actNumber: 2, order: 0, content: '<p>正文</p>', summary: null },
        ],
        outlines: [{ id: 'outline-act', type: 'ACT', actNumber: 2 }, { id: 'outline-chapter', type: 'CHAPTER', chapterId: 'chapter-a' }, { id: 'outline-empty', type: 'CHAPTER', chapterId: 'chapter-b' }],
        snippets: [{ id: 'snippet', title: '重逢笔记', content: '- SECRET_BODY' }],
        labels: [{ id: 'label', name: '重逢' }],
        termState: { stateJson: JSON.stringify({ entries: terms }) },
    }
    const queries = []
    const prisma = { novel: { findFirst: async (query) => {
        queries.push(query)
        return query.where.id === novel.id && query.where.ownerId === 'owner' ? novel : null
    } } }
    const write = (file, text) => {
        const filePath = path.join(novelPath, file)
        fs.mkdirSync(path.dirname(filePath), { recursive: true })
        fs.writeFileSync(filePath, text)
    }
    write('outline.md', buildNovelWorkspaceOutlineMarkdown(novel))
    for (const chapter of novel.chapters) write(`chapters/${chapter.id}.md`, buildNovelWorkspaceChapterMarkdown({ ...chapter, language: novel.language }))
    write('DetailedOutline/acts/2.md', buildNovelWorkspaceDetailedOutlineMarkdown({ language: novel.language, kind: 'act', outlineId: 'outline-act', actNumber: 2, title: '重逢之路', content: '卷纲' }))
    write('DetailedOutline/chapters/chapter-a.md', buildNovelWorkspaceDetailedOutlineMarkdown({ language: novel.language, kind: 'chapter', outlineId: 'outline-chapter', chapterId: 'chapter-a', chapterNumber: 1, title: '重逢', content: '章纲' }))
    write('snippets/snippet.md', buildNovelWorkspaceSnippetMarkdown({ language: novel.language, snippet: novel.snippets[0] }))
    for (const item of buildTermProjectionSnapshots({ language: novel.language, state: { entries: terms } })) write(`terms/${item.fileName}`, item.markdown)
    const search = (args = {}, novelId = novel.id) => searchContent({ prisma, ownerId: 'owner', novelId, workspaceRoot }, { query: '重逢', ...args })
    return { directory, workspaceRoot, novelPath, sessionPath, novel, prisma, queries, search, write }
}

/** The one id a result's target carries: what other tools are called with. */
const targetId = (item) => Object.entries(item.target).find(([key]) => key !== 'kind')?.[1]
const ids = (result) => result.items.map(targetId)

test('search returns what the item is, where it sits, the target to pass on and its projection file', async (t) => {
    const f = fixture(t)
    const { items, hasMore } = await f.search()
    assert.equal(hasMore, false)
    assert.deepEqual(new Set(items.map((item) => item.kind)), new Set(CONTENT_SEARCH_KINDS.filter((kind) => kind !== 'term_tag')))
    for (const item of items) {
        assert.deepEqual(Object.keys(item), ['kind', 'title', 'context', 'target', 'relativePath'])
        assert.equal(item.kind, item.target.kind)
        if (item.relativePath) assert.ok(fs.statSync(path.join(f.sessionPath, item.relativePath)).isFile(), JSON.stringify(item))
    }
    const find = (kind, id) => items.find((item) => item.kind === kind && (id === undefined || targetId(item) === id))
    assert.deepEqual(find('act'), { kind: 'act', title: '重逢之路', context: { actNumber: 2, actTitle: '重逢之路' }, target: { kind: 'act', actNumber: 2 }, relativePath: 'novel/outline.md' })
    // A chapter's context says where it sits; its own id and title are in target and title.
    assert.deepEqual(find('chapter', 'chapter-b'), {
        kind: 'chapter', title: '重逢', context: { actNumber: 2, actTitle: '重逢之路', chapterNumber: 2 },
        target: { kind: 'chapter', chapterId: 'chapter-b' }, relativePath: 'novel/chapters/chapter-b.md',
    })
    assert.deepEqual(find('chapter_outline', 'chapter-a').context, { actNumber: 2, actTitle: '重逢之路', chapterNumber: 1 })
    assert.equal(find('chapter_outline', 'chapter-a').relativePath, 'novel/DetailedOutline/chapters/chapter-a.md')
    // An outline record whose file was never written is still found.
    assert.equal(find('chapter_outline', 'chapter-b').relativePath, null)
    assert.equal(find('label').relativePath, null)
    assert.equal(find('term', 'term-a').relativePath, 'novel/terms/重逢.md')
    assert.equal(find('term', 'term-b').relativePath, 'novel/terms/重逢-2.md')
})

test('search matches titles and structural names, with exact checks and stable ranked pagination', async (t) => {
    const f = fixture(t)
    f.novel.snippets = [
        { id: 's1', title: 'A reunion' }, { id: 's2', title: 'Reunion notes' },
        { id: 's3', title: 'Reunion' }, { id: 's4', title: 'Reunion' },
    ]
    const args = { query: '  REUNION  ', kinds: ['snippet'] }
    assert.deepEqual(ids(await f.search({ ...args, match: 'exact' })), ['s3', 's4'])
    const first = await f.search({ ...args, limit: 2 })
    assert.deepEqual(ids(first), ['s3', 's4'])
    assert.equal(first.hasMore, true)
    const second = await f.search({ ...args, limit: 2, offset: 2 })
    assert.deepEqual(ids(second), ['s2', 's1'])
    assert.equal(second.hasMore, false)
    assert.deepEqual((await f.search({ ...args, offset: 4 })).items, [])
    for (const query of ['SECRET_ALIAS', 'SECRET_BODY', 'SECRET_SUMMARY']) assert.deepEqual((await f.search({ query })).items, [])
    assert.deepEqual(ids(await f.search({ query: '第2卷', kinds: ['act'], match: 'exact' })), [2])
    assert.deepEqual(ids(await f.search({ query: '第2章', kinds: ['chapter'], match: 'exact' })), ['chapter-b'])
    assert.deepEqual(ids(await f.search({ query: '第2章 · 重逢', kinds: ['chapter'], match: 'exact' })), ['chapter-b'])
})

test('a name is found however it is spaced and separated, in the projection\'s wording or the search\'s', async (t) => {
    const f = fixture(t)
    // The projection files write 「第 2 章：重逢」; this search names it 「第2章 · 重逢」.
    for (const query of ['第 2 章', '第2章', '第 2 章：重逢', '第2章:重逢', '第2章·重逢', '第 2 章 重逢']) {
        assert.deepEqual(ids(await f.search({ query, kinds: ['chapter'], match: 'exact' })), ['chapter-b'], query)
    }
    assert.deepEqual(ids(await f.search({ query: '第 2 卷', kinds: ['act'], match: 'exact' })), [2])
})

test('archived terms and exclusive tags are excluded; shared tags need no file', async (t) => {
    const f = fixture(t)
    for (const query of ['归档人物', '归档专用']) assert.deepEqual((await f.search({ query, match: 'exact' })).items, [])
    const shared = await f.search({ query: '共享', kinds: ['term_tag'], match: 'exact' })
    assert.deepEqual(shared.items, [{ kind: 'term_tag', title: '共享', context: {}, target: { kind: 'term_tag', tag: '共享' }, relativePath: null }])
    const tags = await f.search({ query: '重要', kinds: ['term_tag'] })
    assert.equal(tags.items.length, 1)
})

test('ownership, invalid inputs and unavailable files do not become false existence results', async (t) => {
    const f = fixture(t)
    await assert.rejects(f.search({}, 'other'), /Novel not found/)
    await assert.rejects(searchContent({ prisma: f.prisma, ownerId: 'other-owner', novelId: 'novel', workspaceRoot: f.workspaceRoot }, { query: '重逢' }), /Novel not found/)
    // The novel comes from the session, never from the arguments.
    for (const args of [{ query: '' }, { kinds: [] }, { kinds: ['material'] }, { kinds: ['scene'] }, { match: 'fuzzy' }, { limit: 0 }, { limit: 101 }, { offset: -1 }, { offset: 1.5 }, { includeArchived: true }, { novelId: 'novel' }]) await assert.rejects(f.search(args))
    fs.unlinkSync(path.join(f.novelPath, 'terms/重逢.md'))
    const term = (await f.search({ kinds: ['term'], match: 'exact' })).items.find((item) => item.target.termId === 'term-a')
    assert.equal(term.relativePath, null)
    assert.deepEqual(term.target, { kind: 'term', termId: 'term-a' })
    assert.deepEqual(f.queries[0].where, { id: 'other', ownerId: 'owner' })
    // Titles are searched, never prose or summaries, so neither is loaded.
    for (const field of ['content', 'summary']) assert.equal(Object.hasOwn(f.queries[0].select.chapters.select, field), false)
})

test('the search_content tool is direct, read-only and searches the session\'s novel only', async (t) => {
    const f = fixture(t)
    const workspace = createSessionWorkspace(t)
    const load = createLoader({ mocks: {
        '@/lib/db': { prisma: f.prisma },
        '@/lib/server/hybrid-retrieval': { CHAPTER_EXCERPT_CHARACTERS: 600 },
        '@/lib/server/novel-workspace': { getNovelWorkspacesRoot: () => path.dirname(f.workspaceRoot) },
    } })
    const retrieval = load('lib/server/agent/tools/retrieval.ts')
    const tools = createToolRunner(load, workspace.context, retrieval.createRetrievalTools)
    const tool = tools.tool('search_content')
    assert.equal(tool.exposure, 'direct')
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.executionMode, 'parallel')
    assert.equal(Object.hasOwn(tool.parameters.properties, 'novelId'), false)
    const payload = await tools.call('search_content', { query: '重逢', kinds: ['term'], match: 'exact' })
    assert.equal(payload.items.length, 2)
    assert.equal(payload.items[0].relativePath, 'novel/terms/重逢.md')
    // Naming another novel is an invalid argument, not a way into it.
    await tools.fail('search_content', { novelId: 'foreign', query: '重逢' })
    assert.deepEqual(f.queries.map((query) => query.where.id), ['novel'])
    const foreign = createToolRunner(load, { ...workspace.context, novelId: 'foreign' }, retrieval.createRetrievalTools)
    assert.match(await foreign.fail('search_content', { query: '重逢' }), /Novel not found/)
})
