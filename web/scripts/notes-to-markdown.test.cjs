/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/notes-to-markdown.cjs: Tiptap HTML of snippets and outlines to Markdown, and the finish step on
// database files built from the real migrations.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const { createJiti } = require('jiti')

const { PROMPT_TEMPLATE_SYNTAX, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, STORY_FACT_CATEGORIES, backup, finish, getPendingMigrations } = require('./data-migration.cjs')
const { countNoteWords, finishNotesToMarkdown, htmlToNoteMarkdown, isNoteHtml } = require('./notes-to-markdown.cjs')
const { MERGE, dump, insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../src') } })
const { countMarkdownWords, markdownToPlainText } = jiti('../src/lib/markdown/plain-text.ts')
const { lexMarkdown } = jiti('../src/lib/markdown/parser.ts')

const NOTES_MIGRATION = '20261207120000_notes_markdown'

function tempDir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-notes-markdown-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    return dir
}

function blockTypes(markdown) {
    return lexMarkdown(markdown).filter((token) => token.type !== 'space').map((token) => token.type)
}

// ---------------------------------------------------------------------------
// Conversion

test('paragraphs, line breaks and empty paragraphs', () => {
    assert.equal(htmlToNoteMarkdown('<p>第一段</p><p></p><p><br></p><p>第二段<br>换行</p>'), '第一段\n\n第二段\n换行')
    assert.equal(htmlToNoteMarkdown('<p>a<br><br><br><br>b</p>'), 'a\n\nb')
    assert.equal(htmlToNoteMarkdown('<p></p>'), '')
    assert.equal(htmlToNoteMarkdown(''), '')
    // ASCII spaces around lines go (four would start a code block); full-width indents stay.
    assert.equal(htmlToNoteMarkdown('<p>    缩进 </p><p>\u3000\u3000全角缩进</p><p> a<br>  b  </p>'), '缩进\n\n\u3000\u3000全角缩进\n\na\nb')
    assert.equal(htmlToNoteMarkdown('<p>&quot;引号&quot; &amp; &lt;旁白&gt;</p>'), '"引号" & <旁白>')
})

test('marks: emphasis, strikethrough, code, underline and links', () => {
    assert.equal(
        htmlToNoteMarkdown('<p><strong>粗</strong><b>体</b> <em>斜</em><i>体</i> <s>删</s><del>除</del><strike>线</strike> <u>下划线</u></p>'),
        '**粗体** *斜体* ~~删除线~~ 下划线',
    )
    // Adjacent different marks still parse as two.
    const adjacent = htmlToNoteMarkdown('<p>前<em>斜</em><strong>粗</strong><s>删</s>后</p>')
    assert.equal(adjacent, '前*斜***粗**~~删~~后')
    assert.deepEqual(lexMarkdown(adjacent)[0].tokens.map((token) => token.type), ['text', 'em', 'strong', 'del', 'text'])
    // Whitespace moves out of the marks; marks around nothing go.
    assert.equal(htmlToNoteMarkdown('<p><strong>x </strong>y<em> z</em> <strong> </strong><em></em>w</p>'), '**x** y *z*  w')
    assert.equal(htmlToNoteMarkdown('<p><strong>前<br>后</strong></p>'), '**前**\n**后**')
    assert.equal(htmlToNoteMarkdown('<p><strong><em>both</em></strong> <strong>a<b>b</b></strong></p>'), '***both*** **ab**')
    assert.equal(htmlToNoteMarkdown('<p><code>a</code> <code>a`b</code> <code>`x</code></p>'), '`a` ``a`b`` `` `x ``')
    assert.equal(
        htmlToNoteMarkdown('<p><a href="https://a.com">站点</a> <a href="https://a.com/a b">空格</a> <a>无链接</a> <a href="https://b.com"></a> <a href="javascript:x()">脚本</a></p>'),
        '[站点](https://a.com) [空格](<https://a.com/a b>) 无链接 [https://b.com](https://b.com) 脚本',
    )
    assert.equal(htmlToNoteMarkdown('<p><strong><a href="chapter:c1">第一章</a></strong></p>'), '**[第一章](chapter:c1)**')
    assert.equal(htmlToNoteMarkdown('<p><strong>本章核心</strong>：内容</p>'), '**本章核心**：内容')
    assert.equal(markdownToPlainText(htmlToNoteMarkdown('<p>“开头”<em>强调</em>，<strong>「引号」</strong>后文</p>')), '“开头”强调，「引号」后文')
})

test('headings, rules, quotes and code blocks', () => {
    assert.equal(htmlToNoteMarkdown('<h1>标题</h1><h3>小<br>标题</h3><h2></h2><hr><p>正文</p>'), '# 标题\n\n### 小 标题\n\n---\n\n正文')
    assert.equal(htmlToNoteMarkdown('<blockquote><p>一</p><p>二<br>三</p></blockquote><p>后</p>'), '> 一\n>\n> 二\n> 三\n\n后')
    assert.equal(
        htmlToNoteMarkdown('<pre><code class="language-js">const a = 1\n\n\n  indented &lt;b&gt;\n</code></pre>'),
        '```js\nconst a = 1\n\n\n  indented <b>\n```',
    )
    assert.equal(htmlToNoteMarkdown('<pre><code>has ``` fence</code></pre>'), '````\nhas ``` fence\n````')
    assert.equal(htmlToNoteMarkdown('<pre><code></code></pre><p>x</p>'), 'x')
})

test('lists: tight items, nesting, numbering and task lists', () => {
    assert.equal(
        htmlToNoteMarkdown('<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li><li><p></p></li></ul>'),
        '- a\n  - b\n- c',
    )
    assert.equal(
        htmlToNoteMarkdown('<ol start="9"><li><p>九</p><ol><li><p>子</p></li></ol></li><li><p>十</p><p>续</p></li></ol><p>后</p>'),
        '9. 九\n   1. 子\n10. 十\n\n    续\n\n后',
    )
    // Adjacent lists of one kind merge in Markdown: numbers continue.
    assert.equal(htmlToNoteMarkdown('<ol><li><p>一</p></li></ol><ol><li><p>二</p></li></ol><ul><li><p>点</p></li></ul>'), '1. 一\n2. 二\n\n- 点')
    assert.equal(
        htmlToNoteMarkdown('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>完成</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>待办</p><ul data-type="taskList"><li data-type="taskItem"><label><input type="checkbox" checked></label><div><p>子项</p></div></li></ul></div></li></ul>'),
        '- [x] 完成\n- [ ] 待办\n  - [x] 子项',
    )
    // List items written by the old Markdown renderer: text and <br> straight in the <li>.
    assert.equal(htmlToNoteMarkdown('<ul><li>一行<br>两行<ul><li>嵌套</li></ul></li></ul>'), '- 一行\n  两行\n  - 嵌套')
    assert.deepEqual(blockTypes('- a\n  - b\n- c'), ['list'])
})

test('HTML tables become pipe tables', () => {
    const markdown = htmlToNoteMarkdown('<table><thead><tr><th style="text-align:center">名|字</th><th>说明</th></tr></thead><tbody><tr><td><p>甲</p><p>乙</p></td><td>丙</td></tr><tr><td>丁</td></tr></tbody></table>')
    assert.equal(markdown, '| 名\\|字 | 说明 |\n| :---: | --- |\n| 甲<br>乙 | 丙 |\n| 丁 |  |')
    assert.deepEqual(blockTypes(markdown), ['table'])
    assert.equal(markdownToPlainText(markdown), '名|字 说明\n甲 乙 丙\n丁')
})

test('Markdown stored literally inside paragraphs becomes formatting', () => {
    const table = '<p>| 章节 | 对手 |<br>| --- | --- |<br>| 第10章 | 蟒蛇 |</p>'
    assert.equal(htmlToNoteMarkdown(table), '| 章节 | 对手 |\n| --- | --- |\n| 第10章 | 蟒蛇 |')
    const split = htmlToNoteMarkdown('<p>前文</p><p>| 章节 | 对手 |</p><p>| --- | --- |</p><p>| 第10章 | 蟒蛇 |</p><p>后文</p>')
    assert.equal(split, '前文\n\n| 章节 | 对手 |\n| --- | --- |\n| 第10章 | 蟒蛇 |\n\n后文')
    assert.deepEqual(blockTypes(split), ['paragraph', 'table', 'paragraph'])

    const literal = htmlToNoteMarkdown('<p># 标题</p><p>**粗体**后文，~~删~~</p><p>- 一<br>  - 二<br>- 三</p><p>1. 甲</p><p>2. 乙</p><p>&gt; 引用</p>')
    assert.equal(literal, '# 标题\n\n**粗体**后文，~~删~~\n\n- 一\n  - 二\n- 三\n\n1. 甲\n2. 乙\n\n> 引用')
    assert.deepEqual(blockTypes(literal), ['heading', 'paragraph', 'list', 'list', 'blockquote'])
    assert.equal(markdownToPlainText(literal), '标题\n粗体后文，删\n一\n二\n三\n甲\n乙\n引用')
})

test('a marked note is HTML when it starts with a block tag; tags written as text stay text', () => {
    for (const html of ['<p>a</p>', ' \n<h2>a</h2>', '<UL><li>a</li></UL>', '<hr>', '<hr/>', '<div class="x">a</div>', '<table><tr><td>a</td></tr></table>', '<pre><code>a</code></pre>']) {
        assert.ok(isNoteHtml(html), html)
    }
    for (const markdown of ['', '纯文本\n\n第二段', '# 标题', '<span>a</span>', '<pre-amble> text', '<br>a', 'a <p>b</p>', '\\<p>literal']) {
        assert.ok(!isNoteHtml(markdown), markdown)
    }
    // The app's Markdown does not parse raw HTML: a tag at the start of the text is written and read as text.
    const markdown = htmlToNoteMarkdown('<p>&lt;p&gt;标签&lt;/p&gt;</p>')
    assert.equal(markdown, '<p>标签</p>')
    assert.deepEqual(blockTypes(markdown), ['paragraph'])
    assert.equal(markdownToPlainText(markdown), '<p>标签</p>')
})

test('word counts match countMarkdownWords', () => {
    const notes = [
        '<h1>洛海瑶战斗统计</h1><p>按“单独一次交手”<em>拆分统计</em>，共 24 段。</p><p>| # | 章节 | 对手 |<br>| --- | --- | --- |<br>| 1 | 第10章 | 练气初期蟒蛇 |</p>',
        '<p><strong>本章核心</strong>：盖尔醒来。</p><ol><li><p><strong>苏醒</strong>：又睡去。</p></li></ol><ol><li><p>second item with English words</p></li></ol>',
        '<blockquote><p>quoted text</p></blockquote><pre><code class="language-js">const x = 1 * 2\n- not a list</code></pre><hr><p><a href="https://a.com/x">link label</a> and <code>code span</code></p>',
        '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox"></label><div><p>done task</p></div></li></ul><table><tr><th>名</th><th>值</th></tr><tr><td>a|b</td><td>3</td></tr></table>',
        '<p>Hello, world! 你好，世界。<br>안녕하세요 こんにちは</p><p>&nbsp;&nbsp;indented&nbsp;text</p>',
    ]
    for (const html of notes) {
        const markdown = htmlToNoteMarkdown(html)
        assert.equal(countNoteWords(markdown), countMarkdownWords(markdown), markdown)
    }
    assert.equal(countNoteWords(htmlToNoteMarkdown('<p><strong>粗体</strong>后文 hello world</p>')), 6)
    assert.equal(countNoteWords(''), 0)
})

// ---------------------------------------------------------------------------
// Finish step

function fillNotes(db) {
    insert(db, 'User', { id: 'u1', username: 'u1', email: 'u1@example.com', password: 'x' })
    insert(db, 'Novel', { id: 'n1', title: 'Novel', ownerId: 'u1', updatedAt: 1 })
    insert(db, 'Chapter', { id: 'c1', title: '第一章', order: 1, novelId: 'n1', updatedAt: 1 })
    const history = (...values) => JSON.stringify(values.map((value, index) => ({ id: `r${index}`, ts: 100 - index, value })))
    insert(db, 'Snippet', {
        id: 's-html', title: '战斗', novelId: 'n1', wordCount: 999, createdAt: 1, updatedAt: 2,
        content: '<h1>战斗</h1><p><strong>粗</strong>体 text</p><p>| a | b |<br>| --- | --- |<br>| 1 | 2 |</p>',
        historyJson: JSON.stringify([
            { id: 'r0', ts: 5, value: '<p>旧<em>版本</em></p>', extra: { kept: true } },
            { id: 'r1', ts: 4, value: '已经是 **Markdown**' },
            { id: 'r2', ts: 3, value: 42 },
        ]),
    })
    insert(db, 'Snippet', { id: 's-md', title: 'md', novelId: 'n1', wordCount: 7, createdAt: 1, updatedAt: 3, content: '# 已是 Markdown\n\n<p> 中间的标签', historyJson: history('# 旧版') })
    insert(db, 'Snippet', { id: 's-text', title: '', novelId: 'n1', wordCount: 3, createdAt: 1, updatedAt: 4, content: '纯文本\n\n第二段', historyJson: 'not json <p>x</p>' })
    insert(db, 'Snippet', { id: 's-history', title: '', novelId: 'n1', wordCount: 1, createdAt: 1, updatedAt: 5, content: '新的', historyJson: history('<p>旧的</p>', '<p></p>') })
    insert(db, 'Outline', { id: 'o-chapter', type: 'CHAPTER', chapterId: 'c1', novelId: 'n1', wordCount: 0, createdAt: 1, updatedAt: 6, content: '<ol><li><p>一</p></li></ol><ol><li><p>二</p></li></ol>', historyJson: history('<p>一</p>') })
    insert(db, 'Outline', { id: 'o-act', type: 'ACT', actNumber: 1, novelId: 'n1', wordCount: 0, createdAt: 1, updatedAt: 7, content: '<p></p>', historyJson: '[]' })
    insert(db, 'Outline', { id: 'o-md', type: 'ACT', actNumber: 2, novelId: 'n1', wordCount: 2, createdAt: 1, updatedAt: 8, content: '- 第二幕', historyJson: '[]' })
}

/**
 * A database file as an update finds it: migrated through the migration before the notes one, the notes
 * written, then the notes migration applied unless `applyNotesMigration` is false; closed again.
 */
function notesFile(t, applyNotesMigration = true) {
    const file = path.join(tempDir(t), 'dev.db')
    const db = openDatabase(file)
    try {
        migrate(db, MERGE)
        fillNotes(db)
        if (applyNotesMigration) migrate(db, NOTES_MIGRATION)
    } finally {
        db.close()
    }
    return file
}

const SUMMARY = 'Notes to Markdown: converted 2 snippet(s) and 2 outline(s), 4 history revision(s) among them; recounted the words of 7 note(s).'

function rows(db, table) {
    return Object.fromEntries(db.prepare(`SELECT * FROM "${table}" ORDER BY id`).all().map((row) => [row.id, row]))
}

test('the finish step converts and recounts the notes the migration marked, once, in place', (t) => {
    const db = openDatabase(notesFile(t))
    t.after(() => db.close())
    const before = { Snippet: rows(db, 'Snippet'), Outline: rows(db, 'Outline') }
    // The migration marks every note that exists when it runs.
    for (const table of ['Snippet', 'Outline']) {
        for (const [id, row] of Object.entries(before[table])) assert.equal(row.wordCount, -1, id)
    }

    assert.equal(finishNotesToMarkdown(db), SUMMARY)
    const snippets = rows(db, 'Snippet')
    const outlines = rows(db, 'Outline')

    const converted = snippets['s-html']
    assert.equal(converted.content, '# 战斗\n\n**粗**体 text\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
    assert.equal(converted.wordCount, countMarkdownWords(converted.content))
    assert.equal(converted.wordCount, 9)
    assert.deepEqual(JSON.parse(converted.historyJson), [
        { id: 'r0', ts: 5, value: '旧*版本*', extra: { kept: true } },
        { id: 'r1', ts: 4, value: '已经是 **Markdown**' },
        { id: 'r2', ts: 3, value: 42 },
    ])
    // Only the history held HTML: the content stays and is recounted.
    assert.deepEqual(
        { ...snippets['s-history'], historyJson: JSON.parse(snippets['s-history'].historyJson) },
        { ...before.Snippet['s-history'], wordCount: 2, historyJson: [{ id: 'r0', ts: 100, value: '旧的' }, { id: 'r1', ts: 99, value: '' }] },
    )
    // Old notes saved as Markdown or plain text keep their content and history; only the word count is written.
    assert.deepEqual(snippets['s-md'], { ...before.Snippet['s-md'], wordCount: 9 })
    assert.deepEqual(snippets['s-text'], { ...before.Snippet['s-text'], wordCount: 6 })
    assert.deepEqual(outlines['o-md'], { ...before.Outline['o-md'], wordCount: 3 })

    assert.equal(outlines['o-chapter'].content, '1. 一\n2. 二')
    assert.equal(outlines['o-chapter'].wordCount, 2)
    assert.deepEqual(JSON.parse(outlines['o-chapter'].historyJson), [{ id: 'r0', ts: 100, value: '一' }])
    assert.deepEqual([outlines['o-act'].content, outlines['o-act'].wordCount], ['', 0])

    for (const table of ['Snippet', 'Outline']) {
        const after = table === 'Snippet' ? snippets : outlines
        for (const [id, row] of Object.entries(before[table])) {
            // Every mark is cleared with the note's real word count; updatedAt is not bumped.
            assert.equal(after[id].wordCount, countMarkdownWords(after[id].content), id)
            assert.equal(after[id].updatedAt, row.updatedAt, id)
        }
    }

    // A second run finds no marked note and changes nothing.
    const done = dump(db)
    assert.equal(finishNotesToMarkdown(db), null)
    assert.deepEqual(dump(db), done)
})

test('notes written after the migration are left alone, whatever they start with', (t) => {
    const db = openDatabase(notesFile(t))
    t.after(() => db.close())
    // Markdown stored verbatim by the editor, the agent or "save reply as snippet" that starts like HTML,
    // with HTML-looking history. A word count of 0 is not a mark.
    insert(db, 'Snippet', {
        id: 's-new-table', title: '表格', novelId: 'n1', wordCount: 5, createdAt: 10, updatedAt: 10,
        content: '<table><tr><td>表</td></tr></table>\n\n后文', historyJson: JSON.stringify([{ id: 'r0', ts: 10, value: '<div class="x">旧</div>' }]),
    })
    insert(db, 'Snippet', { id: 's-new-empty', title: '', novelId: 'n1', wordCount: 0, createdAt: 10, updatedAt: 11, content: '<p></p>', historyJson: '[]' })
    insert(db, 'Outline', {
        id: 'o-new-p', type: 'ACT', actNumber: 3, novelId: 'n1', wordCount: 7, createdAt: 10, updatedAt: 12,
        content: '<p>字面的标签</p>', historyJson: JSON.stringify([{ id: 'r0', ts: 10, value: '<p>旧</p>' }]),
    })
    const written = { Snippet: rows(db, 'Snippet'), Outline: rows(db, 'Outline') }
    const fresh = [['Snippet', 's-new-table'], ['Snippet', 's-new-empty'], ['Outline', 'o-new-p']]

    assert.equal(finishNotesToMarkdown(db), SUMMARY)
    for (const [table, id] of fresh) assert.deepEqual(rows(db, table)[id], written[table][id], id)

    const done = dump(db)
    assert.equal(finishNotesToMarkdown(db), null)
    assert.deepEqual(dump(db), done)
})

test('a failing conversion leaves every row as it was', (t) => {
    const db = openDatabase(notesFile(t))
    t.after(() => db.close())
    const before = dump(db)
    db.exec(`CREATE TRIGGER fail_outline BEFORE UPDATE ON "Outline" BEGIN SELECT RAISE(ABORT, 'outline update refused'); END`)
    assert.throws(() => finishNotesToMarkdown(db), /outline update refused/)
    db.exec('DROP TRIGGER fail_outline')
    assert.deepEqual(dump(db), before)
})

test('data-migration.cjs backs up before the notes migration and runs the step in finish', async (t) => {
    const pending = openDatabase()
    migrate(pending, MERGE)
    assert.deepEqual(getPendingMigrations(pending), [NOTES_MIGRATION, REMOVE_AI_CHAT, REMOVE_AI_CHAT_COMPONENTS, REMOVE_SCENES, PROMPT_TEMPLATE_SYNTAX, STORY_FACT_CATEGORIES])
    pending.close()

    const databasePath = notesFile(t, false)
    const dir = path.dirname(databasePath)
    const dataDir = path.join(dir, 'data')
    const result = await backup({ databasePath, dataDir, backupDir: path.join(dir, 'backup'), uploadsDir: path.join(dir, 'uploads') })
    assert.ok(result && fs.existsSync(path.join(result.target, 'dev.db')))
    await assert.rejects(finish({ databasePath, dataDir }), /not applied yet \(20261207120000_notes_markdown, /)

    const db = openDatabase(databasePath)
    migrate(db)
    db.close()
    assert.deepEqual(await finish({ databasePath, dataDir }), [SUMMARY])
    assert.deepEqual(await finish({ databasePath, dataDir }), [])
})
