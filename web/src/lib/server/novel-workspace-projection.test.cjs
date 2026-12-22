/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
    buildNovelWorkspaceChapterMarkdown,
    buildNovelWorkspaceDetailedOutlineMarkdown,
    buildNovelWorkspaceChapterListMarkdown,
    buildNovelWorkspaceOutlineMarkdown,
    buildNovelWorkspaceSnippetIndexMarkdown,
    buildNovelWorkspaceSnippetMarkdown,
    buildNovelWorkspaceTermMarkdown,
} = require('./novel-workspace-projection.cjs')

const NOTE = '## 人物关系\n\n| 角色 | 立场 |\n| --- | --- |\n| 云依 | 主角 |\n\n- [x] 定下结局\n- [ ] 补完支线'
const snippet = {
    id: 'snippet', title: '', content: NOTE, plainText: '人物关系\n角色 立场\n云依 主角\n定下结局\n补完支线',
    pinned: true, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
}

test('a snippet projection carries its Markdown as written, under the content heading', () => {
    const markdown = buildNovelWorkspaceSnippetMarkdown({ language: 'zh-CN', snippet })
    assert.ok(markdown.endsWith(`### 内容\n\n${NOTE}\n`), markdown)
    // An untitled snippet is headed by the first line of its plain text, not by Markdown syntax.
    assert.match(markdown, /^# 人物关系$/m)
})

test('the snippet index previews the plain text on one line', () => {
    const markdown = buildNovelWorkspaceSnippetIndexMarkdown({ title: '书', language: 'zh-CN', snippets: [snippet] })
    assert.match(markdown, /### 预览\n\n人物关系 角色 立场 云依 主角 定下结局 补完支线\n/)
    assert.doesNotMatch(markdown, /\| 角色|\[x\]/)
})

test('a detailed outline projection carries its Markdown as written', () => {
    const markdown = buildNovelWorkspaceDetailedOutlineMarkdown({
        language: 'en', kind: 'chapter', chapterId: 'chapter', chapterNumber: 3, title: 'Return', content: `\n${NOTE}\n`,
    })
    assert.match(markdown, /<!-- chapter_id: chapter -->/)
    assert.ok(markdown.endsWith(`### Detailed Outline\n\n${NOTE}\n`), markdown)
})

const BOOK = {
    id: 'novel', title: '长夜', language: 'zh-CN',
    acts: [{ number: 1, title: '风起', summary: '卷一的摘要很长很长。' }, { number: 3, title: '', summary: null }],
    chapters: [
        { id: 'c-late', title: '夜谈', actNumber: 2, order: 0, wordCount: 0, summary: null, content: '' },
        { id: 'c-b', title: '下山', actNumber: 1, order: 1, wordCount: 3234, summary: '第一段的摘要。\n\n第二段的摘要。', content: '<p>正文一</p><hr><p>正文二</p>' },
        { id: 'c-a', title: '', actNumber: 1, order: 0, wordCount: 880, summary: '开场。', content: '<p>开场</p>' },
    ],
}

test('the chapter list has every act and chapter on one line each, with the ids and sizes to work from', () => {
    assert.equal(buildNovelWorkspaceChapterListMarkdown(BOOK), [
        '<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->',
        '',
        '# 长夜',
        '',
        '共 3 卷、3 章、4,114 字。每章一行：全书章号、章名、字数，注释里是 chapter_id。摘要在 outline.md，正文在 chapters/<chapter_id>.md。',
        '',
        '## 第 1 卷：风起（2 章，4,114 字） <!-- act_number: 1 -->',
        '',
        '1. （无标题） — 880 字 <!-- c-a -->',
        '2. 下山 — 3,234 字 <!-- c-b -->',
        '',
        // An act that exists only through its chapters is listed, and so is an act with no chapters yet.
        '## 第 2 卷（1 章，0 字） <!-- act_number: 2 -->',
        '',
        '3. 夜谈 — 0 字 <!-- c-late -->',
        '',
        '## 第 3 卷（0 章，0 字） <!-- act_number: 3 -->',
        '',
    ].join('\n'))
})

test('the outline puts each chapter\'s summary right under its heading', () => {
    const outline = buildNovelWorkspaceOutlineMarkdown(BOOK)
    assert.ok(outline.includes([
        '#### 第 2 章：下山 <!-- c-b -->',
        '第一段的摘要。',
        '',
        '第二段的摘要。',
    ].join('\n')), outline)
    // A chapter without a summary is its heading alone.
    assert.match(outline, /#### 第 3 章：夜谈 <!-- c-late -->\n\n<!-- act_number: 3 -->/)
})

test('a chapter file has one summary section and one prose section, with section breaks as * * *', () => {
    assert.equal(buildNovelWorkspaceChapterMarkdown({ ...BOOK.chapters[1], language: 'zh-CN' }), [
        '<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->',
        '',
        '<!-- chapter_id: c-b -->',
        '# 下山',
        '',
        '## 摘要',
        '',
        '第一段的摘要。',
        '',
        '第二段的摘要。',
        '',
        '## 正文',
        '',
        '正文一',
        '',
        '* * *',
        '',
        '正文二',
        '',
    ].join('\n'))
    // An empty chapter keeps both headings, so the file still says where its prose goes.
    assert.match(buildNovelWorkspaceChapterMarkdown({ ...BOOK.chapters[0], language: 'en' }), /# 夜谈\n\n## Summary\n\n## Content\n$/)
})

test('the chapter list carries no summaries or prose, so it stays small as the book grows', () => {
    const index = buildNovelWorkspaceChapterListMarkdown(BOOK)
    assert.doesNotMatch(index, /摘要很长|第一段的摘要|正文一|开场。/)
    const chapters = Array.from({ length: 300 }, (_, number) => ({
        id: `cmchapter${String(number).padStart(16, '0')}`, title: `第${number + 1}回 风雪夜归人`, actNumber: Math.floor(number / 50) + 1, order: number,
        wordCount: 3000, summary: '摘'.repeat(360), content: '',
    }))
    const large = { ...BOOK, acts: [], chapters }
    const outline = buildNovelWorkspaceOutlineMarkdown(large)
    const lean = buildNovelWorkspaceChapterListMarkdown(large)
    assert.ok(lean.length < 50_000, String(lean.length))
    assert.ok(lean.length * 3 < outline.length, `${lean.length} against ${outline.length}`)
    assert.equal(lean.split('\n').filter((line) => /^\d+\. /.test(line)).length, 300)
})

test('the chapter list numbers chapters the way the outline and chapter files do', () => {
    const outline = buildNovelWorkspaceOutlineMarkdown(BOOK)
    const index = buildNovelWorkspaceChapterListMarkdown(BOOK)
    // Chapter c-b is the second chapter of the book in both.
    assert.match(index, /^2\. 下山 .*<!-- c-b -->$/m)
    assert.match(outline, /第 2 章[^\n]*下山 <!-- c-b -->/)
    assert.match(buildNovelWorkspaceChapterMarkdown({ ...BOOK.chapters[1], language: 'zh-CN' }), /chapter_id: c-b/)
})

test('no projection names the novel: the tools work on the novel of the session', () => {
    const files = {
        outline: buildNovelWorkspaceOutlineMarkdown(BOOK),
        index: buildNovelWorkspaceChapterListMarkdown(BOOK),
        chapter: buildNovelWorkspaceChapterMarkdown({ ...BOOK.chapters[1], language: 'zh-CN' }),
        snippet: buildNovelWorkspaceSnippetMarkdown({ language: 'zh-CN', snippet }),
        snippetIndex: buildNovelWorkspaceSnippetIndexMarkdown({ title: '书', language: 'zh-CN', snippets: [snippet] }),
        actOutline: buildNovelWorkspaceDetailedOutlineMarkdown({ language: 'zh-CN', kind: 'act', actNumber: 1, title: '风起', content: NOTE }),
        term: buildNovelWorkspaceTermMarkdown({ language: 'zh-CN', term: { id: 'term', title: '楚天歌', categoryId: 'characters' } }),
    }
    for (const [name, markdown] of Object.entries(files)) assert.doesNotMatch(markdown, /novel_id/, name)
    // The ids the tools do take stay where they were.
    assert.match(files.outline, /^<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->\n\n# 长夜\n\n## 总结\n/)
    assert.match(files.term, /<!-- term_id: term -->\n<!-- category_id: characters -->\n# 楚天歌\n/)
    assert.match(files.snippet, /<!-- snippet_id: snippet -->\n# 人物关系\n/)
    assert.match(files.actOutline, /。 -->\n\n<!-- act_number: 1 -->\n# 第 1 卷：风起\n/)
})

test('an English novel gets an English chapter list', () => {
    const index = buildNovelWorkspaceChapterListMarkdown({ ...BOOK, language: 'en', acts: [{ number: 1, title: 'Rising' }], chapters: [BOOK.chapters[2]] })
    assert.match(index, /^1 acts, 1 chapters, 880 words\./m)
    assert.match(index, /^## .*Rising \(1 chapters, 880 words\) <!-- act_number: 1 -->$/m)
    assert.match(index, /^1\. \(untitled\) — 880 words <!-- c-a -->$/m)
})

test('the lists name chapters and snippets by short ids, longer only where two end alike', () => {
    const long = (ending) => `cmqwng5xq001xbl970${ending}`
    const chapters = [long('sk9b7cr5'), long('x1aaaaaa'), long('x2aaaaaa')].map((id, order) => ({ ...BOOK.chapters[2], id, order }))
    const list = buildNovelWorkspaceChapterListMarkdown({ ...BOOK, chapters })
    const outline = buildNovelWorkspaceOutlineMarkdown({ ...BOOK, chapters })
    for (const markdown of [list, outline]) {
        assert.deepEqual([...markdown.matchAll(/<!-- (\S+) -->$/gm)].map((match) => match[1]), ['9b7cr5', '1aaaaaa', '2aaaaaa'])
        assert.doesNotMatch(markdown, /cmqwng/)
    }
    const index = buildNovelWorkspaceSnippetIndexMarkdown({ title: '书', language: 'zh-CN', snippets: [{ ...snippet, id: long('00snip01') }] })
    assert.match(index, /^### 人物关系 <!-- snip01 -->$/m)
    assert.doesNotMatch(index, /cmqwng/)
})
