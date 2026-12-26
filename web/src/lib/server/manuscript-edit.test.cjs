/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const test = require('node:test')

const {
    applyHunk,
    htmlToManuscriptMarkdown,
    htmlToText,
    manuscriptMarkdownToHtml,
    mergeChapterContent,
    splitBlocks,
} = require('./manuscript-edit.cjs')
const { buildNovelWorkspaceChapterMarkdown } = require('./novel-workspace-projection.cjs')
const { jiti } = require('./agent/tools/test-harness.cjs')

const { diffManuscriptEdits, placeManuscriptEdits, undoManuscriptEdits } = jiti('@/lib/server/manuscript-edit-records')

test('bold and italic round-trip between TipTap HTML and manuscript Markdown', () => {
    const html = [
        '<p>普通 <strong>粗体</strong> 和 <em>斜体</em>，以及 <strong><em>两者</em></strong>。</p>',
        '<p>字面量 *、_ 和 \\。</p>',
    ].join('')
    const markdown = [
        '普通 **粗体** 和 *斜体*，以及 ***两者***。',
        '',
        '字面量 \\*、\\_ 和 \\\\。',
    ].join('\n')

    assert.equal(htmlToManuscriptMarkdown(html), markdown)
    assert.equal(manuscriptMarkdownToHtml(markdown), html)
})

test('chapter workspace projection preserves manuscript emphasis', () => {
    const projection = buildNovelWorkspaceChapterMarkdown({
        id: 'chapter-1',
        title: '测试章',
        language: 'zh',
        summary: null,
        content: '<p>她说：<strong>必须</strong><em>马上</em>离开。</p>',
    })

    assert.match(projection, /她说：\*\*必须\*\*\*马上\*离开。/)
    assert.doesNotMatch(projection, /<(strong|em)>/)
})

test('a section break is the line * * * in the Markdown projection and in plain text', () => {
    const html = '<p>上一节。</p><hr><p>下一节。</p>'
    assert.equal(htmlToManuscriptMarkdown(html), '上一节。\n\n* * *\n\n下一节。')
    assert.equal(htmlToText(html), '上一节。\n\n* * *\n\n下一节。')
    assert.equal(manuscriptMarkdownToHtml(htmlToManuscriptMarkdown(html)), html)
    // As TipTap or other writers may spell it.
    assert.deepEqual(splitBlocks('<p>一</p><hr/><p>二</p><hr class="x"><p>三</p>'), ['<p>一</p>', '<hr/>', '<p>二</p>', '<hr class="x">', '<p>三</p>'])
    assert.equal(htmlToManuscriptMarkdown('<p>一</p><hr class="x"><p>二</p>'), '一\n\n* * *\n\n二')
    // Inside a block it is a line of its own.
    assert.equal(htmlToManuscriptMarkdown('<blockquote><p>甲</p><hr><p>乙</p></blockquote>'), '甲\n* * *\n乙')
})

test('text that looks like a section break stays text through the projection', () => {
    const html = '<p>* * *</p><p>***</p><p>---</p><p>- - -</p><p>___</p><p>前<br>---<br>后</p><p>他说---不。</p>'
    const markdown = htmlToManuscriptMarkdown(html)
    assert.equal(markdown, [
        '\\* \\* \\*',
        '\\*\\*\\*',
        '\\---',
        '\\- - -',
        '\\_\\_\\_',
        '前\n\\---\n后',
        '他说---不。',
    ].join('\n\n'))
    assert.equal(manuscriptMarkdownToHtml(markdown), html)
    // The Agent rewrites the paragraph after them; they come back unchanged.
    const result = applyHunk(`${html}<p>结尾。</p>`, '他说---不。\n\n结尾。', '他说---不。\n\n新的结尾。')
    assert.equal(result.newHtml, `${html}<p>新的结尾。</p>`)
})

test('new_text writes a section break from any thematic break line', () => {
    for (const spelling of ['* * *', '***', '---', '___', '  * * *  ', '- - -', '*****']) {
        assert.equal(manuscriptMarkdownToHtml(`一\n\n${spelling}\n\n二`), '<p>一</p><hr><p>二</p>', spelling)
    }
    // A break line needs no blank lines around it.
    assert.equal(manuscriptMarkdownToHtml('一\n* * *\n二'), '<p>一</p><hr><p>二</p>')
    assert.equal(manuscriptMarkdownToHtml('一\n二\n---\n三'), '<p>一<br>二</p><hr><p>三</p>')
    // Escaped, or not alone on its line, it is text.
    assert.equal(manuscriptMarkdownToHtml('\\* \\* \\*'), '<p>* * *</p>')
    assert.equal(manuscriptMarkdownToHtml('\\---'), '<p>---</p>')
    assert.equal(manuscriptMarkdownToHtml('***重点***'), '<p><strong><em>重点</em></strong></p>')
    assert.equal(manuscriptMarkdownToHtml('她停了 --- 又走。'), '<p>她停了 --- 又走。</p>')

    assert.equal(applyHunk('<p>一。</p><p>二。</p>', '一。', '一。\n\n* * *').newHtml, '<p>一。</p><hr><p>二。</p>')
    assert.equal(applyHunk('<p>一。</p>', '', '* * *\n\n二。').newHtml, '<p>一。</p><hr><p>二。</p>')
})

test('old_text can span a section break, or name it to move or remove it', () => {
    const html = '<p>上一节的结尾。</p><hr><p>下一节的开头。</p>'

    const spanned = applyHunk(html, '结尾。\n\n* * *\n\n下一节', '结尾，没有停顿。下一节')
    assert.equal(spanned.newHtml, '<p>上一节的结尾，没有停顿。下一节的开头。</p>')

    // Whitespace around and inside the break is flexible, like everywhere else in old_text.
    assert.equal(applyHunk(html, '结尾。\n* * *\n下一节的开头。', '结尾。\n\n* * *\n\n改过的开头。').newHtml, '<p>上一节的结尾。</p><hr><p>改过的开头。</p>')

    for (const spelling of ['* * *', '***', '---', ' ___ ']) {
        assert.deepEqual(applyHunk(html, spelling, ''), { ok: true, newHtml: '<p>上一节的结尾。</p><p>下一节的开头。</p>' }, spelling)
    }

    // Two breaks: naming one is ambiguous, context picks it.
    const twice = `${html}<hr><p>第三节。</p>`
    assert.equal(applyHunk(twice, '* * *', '').ok, false)
    assert.equal(applyHunk(twice, '开头。\n\n* * *', '开头。').newHtml, '<p>上一节的结尾。</p><hr><p>下一节的开头。</p><p>第三节。</p>')
    // A literal * * * paragraph is not the break, and neither are the asterisks of italics beside it.
    assert.equal(applyHunk('<p>* * *</p><hr><p>后。</p>', '* * *', '').newHtml, '<p>* * *</p><p>后。</p>')
    assert.equal(applyHunk('<p><em>难道是他？</em></p><hr><p><em>不是。</em></p>', '* * *', '').newHtml, '<p><em>难道是他？</em></p><p><em>不是。</em></p>')
    assert.equal(applyHunk('<p><em>难道是他？</em></p><hr><p>后。</p>', '他？*\n\n***', '他？*').newHtml, '<p><em>难道是他？</em></p><p>后。</p>')
})

test('chapter workspace projection shows a section break as * * *', () => {
    const projection = buildNovelWorkspaceChapterMarkdown({
        id: 'chapter-1',
        title: '测试章',
        language: 'zh',
        summary: null,
        content: '<p>上一节。</p><hr><p>下一节。</p>',
    })

    assert.match(projection, /上一节。\n\n\* \* \*\n\n下一节。/)
})

test('editing text inside an emphasized span keeps the surrounding mark', () => {
    const result = applyHunk(
        '<p>她说：<em>现在就走</em>。</p>',
        '现在就走',
        '马上就走'
    )

    assert.equal(result.ok, true)
    assert.equal(result.newHtml, '<p>她说：<em>马上就走</em>。</p>')
})

test('Agent can add and remove the two supported marks', () => {
    const added = applyHunk('<p>这很重要。</p>', '很重要', '很**重要**')
    assert.equal(added.ok, true)
    assert.equal(added.newHtml, '<p>这很<strong>重要</strong>。</p>')

    const removed = applyHunk('<p>她说：<em>现在就走</em>。</p>', '*现在就走*', '现在就走')
    assert.equal(removed.ok, true)
    assert.equal(removed.newHtml, '<p>她说：现在就走。</p>')
})

test('adjacent bold and italic spans remain distinct', () => {
    const markdown = '**粗体***斜体* / *斜体***粗体**'

    assert.equal(
        manuscriptMarkdownToHtml(markdown),
        '<p><strong>粗体</strong><em>斜体</em> / <em>斜体</em><strong>粗体</strong></p>'
    )
})

test('unbalanced Markdown markers stay literal', () => {
    assert.equal(manuscriptMarkdownToHtml('这不是 *完整格式'), '<p>这不是 *完整格式</p>')
})

const RED = '<span style="color: rgb(204, 0, 0);">'

test('colored text round-trips between TipTap HTML and manuscript Markdown', () => {
    const html = `<p>他说：${RED}危险</span>，<strong>快${RED}走</span></strong>。</p>`
    const markdown = '他说：<span style="color:#cc0000">危险</span>，**快<span style="color:#cc0000">走</span>**。'
    assert.equal(htmlToManuscriptMarkdown(html), markdown)
    assert.equal(manuscriptMarkdownToHtml(markdown), html)
    assert.equal(htmlToText(html), '他说：危险，快走。')
})

test('editing a paragraph with a color keeps it, and Agent can add and remove one', () => {
    const html = `<p>他说：${RED}危险</span>，快走。</p>`
    assert.equal(applyHunk(html, '快走', '快跑').newHtml, `<p>他说：${RED}危险</span>，快跑。</p>`)
    assert.equal(applyHunk(html, '危险', '小心').newHtml, `<p>他说：${RED}小心</span>，快走。</p>`)
    assert.equal(applyHunk(html, '<span style="color:#cc0000">危险</span>', '危险').newHtml, '<p>他说：危险，快走。</p>')
    assert.equal(applyHunk('<p>他说：危险。</p>', '危险', '<span style="color:#C00">危险</span>').newHtml, `<p>他说：${RED}危险</span>。</p>`)
})

test('a color Agent sets over several paragraphs is set on each, and not on the section break between them', () => {
    assert.equal(
        manuscriptMarkdownToHtml('<span style="color:#c00">\n【系统】\n\n* * *\n\n第二段\n第三行</span>\n\n后文'),
        `<p>${RED}【系统】</span></p><hr><p>${RED}第二段<br>第三行</span></p><p>后文</p>`
    )
})

test('a color tag that stands in a chapter as text stays text through an edit beside it', () => {
    const html = '<p>旧：&lt;span style="color:red"&gt;字&lt;/span&gt;，走。</p>'
    assert.equal(htmlToManuscriptMarkdown(html), '旧：\\<span style="color:red">字\\</span>，走。')
    assert.equal(applyHunk(html, '，走', '，跑').newHtml, html.replace('走', '跑'))
    // One that is not closed is text as well.
    assert.equal(manuscriptMarkdownToHtml('<span style="color:red">字'), '<p>&lt;span style="color:red"&gt;字</p>')
})

test('a paragraph reads the same however its marks are nested, so its records are found again after a save', () => {
    const same = [
        [`<p><strong>${RED}危险</span></strong></p>`, `<p>${RED}<strong>危险</strong></span></p>`],
        [`<p>${RED}甲<strong>乙</strong></span></p>`, `<p>${RED}甲</span><strong>${RED}乙</span></strong></p>`],
        ['<p><em>甲<strong>乙</strong>丙</em></p>', '<p><em>甲</em><strong><em>乙</em></strong><em>丙</em></p>'],
        [`<p>${RED}甲<br>乙</span></p>`, `<p>${RED}甲</span><br>${RED}乙</span></p>`],
    ]
    for (const [written, saved] of same) {
        const markdown = htmlToManuscriptMarkdown(written)
        assert.equal(htmlToManuscriptMarkdown(saved), markdown)
        // And what is written back from it reads that way again.
        assert.equal(htmlToManuscriptMarkdown(manuscriptMarkdownToHtml(markdown)), markdown)
    }
})

test('a change of color alone is a change to review', () => {
    const before = '<p>他说：危险。</p>'
    const after = `<p>他说：${RED}危险</span>。</p>`
    assert.deepEqual(diffManuscriptEdits(before, after).map((edit) => [edit.beforeHtml, edit.afterHtml]), [[before, after]])
})

test('text appended to a chapter follows its last paragraph with text, never an empty one', () => {
    // The editor stores a chapter emptied by hand as one empty paragraph.
    assert.deepEqual(applyHunk('<p></p>', '', '第一段\n\n第二段'), { ok: true, newHtml: '<p>第一段</p><p>第二段</p>' })
    assert.deepEqual(applyHunk('', '', '第一段'), { ok: true, newHtml: '<p>第一段</p>' })
    // Empty paragraphs at the end stay after the new text.
    assert.equal(applyHunk('<p>一</p><p></p><p></p>', '', '二').newHtml, '<p>一</p><p>二</p><p></p><p></p>')
    assert.equal(applyHunk('<p></p><p></p>', '', '一').newHtml, '<p>一</p><p></p><p></p>')
    // A divider is not empty: the new text goes after it.
    assert.equal(applyHunk('<p>一</p><hr>', '', '二').newHtml, '<p>一</p><hr><p>二</p>')
})

const p = (...texts) => texts.map((text) => `<p>${text}</p>`).join('')

test('merging keeps the author\'s typing and Agent\'s edit when they touch different paragraphs', () => {
    const base = p('一', '二', '三', '四')
    const mine = p('一', '二', '三', '四，作者接着写')
    const theirs = p('一', 'Agent 改过的二', '三', '四')

    assert.deepEqual(mergeChapterContent(base, mine, theirs), {
        html: p('一', 'Agent 改过的二', '三', '四，作者接着写'),
        dropped: [],
    })
})

test('merging keeps changes to neighbouring paragraphs apart', () => {
    const base = p('一', '二', '三')
    const mine = p('一', '作者的二', '三')
    const theirs = p('一', '二', 'Agent 的三', 'Agent 加的四')

    assert.deepEqual(mergeChapterContent(base, mine, theirs), {
        html: p('一', '作者的二', 'Agent 的三', 'Agent 加的四'),
        dropped: [],
    })
})

test('merging keeps both when the author and Agent add text at the same place', () => {
    assert.equal(mergeChapterContent(p('一'), p('一', '作者新段'), p('一', 'Agent 新段')).html, p('一', '作者新段', 'Agent 新段'))
    // An empty chapter the author started typing into while Agent wrote its text.
    assert.deepEqual(mergeChapterContent('<p></p>', p('作者开头'), p('Agent 正文')), {
        html: p('作者开头', 'Agent 正文'),
        dropped: [],
    })
    assert.equal(mergeChapterContent('', p('作者开头'), p('Agent 正文')).html, p('作者开头', 'Agent 正文'))
    // The same text from both sides is written once.
    assert.equal(mergeChapterContent(p('一'), p('一', '同一段'), p('一', '同一段')).html, p('一', '同一段'))
})

test('the empty paragraph an emptied editor saves is not text the author added', () => {
    // Agent wrote into an empty chapter while its editor, emptied by hand, saved.
    assert.deepEqual(mergeChapterContent('', '<p></p>', p('Agent 正文')), { html: p('Agent 正文'), dropped: [] })
})

test('merging keeps the author\'s version where both changed the same paragraph and reports what Agent lost', () => {
    const base = p('一', '二', '三')
    const mine = p('一', '作者的二', '三')
    const theirs = p('一', 'Agent 的二', 'Agent 接的一段', '三改')

    assert.deepEqual(mergeChapterContent(base, mine, theirs), {
        html: p('一', '作者的二', '三'),
        // Agent's blocks stood at blocks 1 to 4 of its text.
        dropped: [{ beforeHtml: p('二', '三'), afterHtml: p('Agent 的二', 'Agent 接的一段', '三改'), start: 1, end: 4 }],
    })
})

test('merging treats text typed inside a passage Agent rewrote as a collision', () => {
    const base = p('一', '二', '三', '四')
    const mine = p('一', '二', '作者插的', '三', '四')
    const theirs = p('一', 'Agent 把二三合成一段', '四')

    assert.deepEqual(mergeChapterContent(base, mine, theirs), {
        html: mine,
        dropped: [{ beforeHtml: p('二', '三'), afterHtml: p('Agent 把二三合成一段'), start: 1, end: 2 }],
    })
})

test('merging an Agent deletion the author typed over keeps the author\'s paragraph', () => {
    const base = p('一', '二', '三')
    const merged = mergeChapterContent(base, p('一', '作者的二', '三'), p('一', '三'))

    // The removal stood in front of block 1 of Agent's text.
    assert.deepEqual(merged, { html: p('一', '作者的二', '三'), dropped: [{ beforeHtml: p('二'), afterHtml: '', start: 1, end: 1 }] })
})

test('merging compares paragraphs by their text, not their markup', () => {
    const base = '<p>他说：&quot;走。&quot;</p><p>二</p>'
    // The editor writes the same paragraph with a literal quote.
    const mine = '<p>他说："走。"</p><p>二，作者接着写</p>'
    const theirs = '<p>他说：&quot;走。&quot;</p><p>Agent 加的</p><p>二</p>'

    assert.deepEqual(mergeChapterContent(base, mine, theirs), {
        html: '<p>他说："走。"</p><p>Agent 加的</p><p>二，作者接着写</p>',
        dropped: [],
    })
})

test('merging with nothing changed on one side returns the other side', () => {
    const base = p('一', '二')
    assert.equal(mergeChapterContent(base, p('一', '二改'), base).html, p('一', '二改'))
    assert.equal(mergeChapterContent(base, base, p('零', '一', '二')).html, p('零', '一', '二'))
})

test('an Agent change an author\'s save left out is reported where it stood, which is where its records are placed', () => {
    const p = (...texts) => texts.map((text) => `<p>${text}</p>`).join('')
    const original = p('第一段。', '第二段。', '第三段。', '第四段。', '第五段。')

    // Agent, through the same steps as edit_chapter_content: rewrite paragraph 2, delete paragraph 4, append one.
    let agentHtml = original
    for (const [oldText, newText] of [['第二段。', 'Agent 改的第二段。'], ['第四段。', ''], ['', '最后加一段。']]) {
        const result = applyHunk(agentHtml, oldText, newText)
        assert.equal(result.ok, true)
        agentHtml = result.newHtml
    }
    const records = diffManuscriptEdits(original, agentHtml)
    assert.deepEqual(records.map((record) => [record.beforeText, record.afterText]), [
        ['第二段。', 'Agent 改的第二段。'],
        ['第四段。', ''],
        ['', '最后加一段。'],
    ])

    // The author, from the same starting text, rewrote paragraphs 2 and 4 before their save arrived.
    const mine = p('第一段。', '作者改的第二段。', '第三段。', '作者改的第四段。', '第五段。')
    const { html, dropped } = mergeChapterContent(original, mine, agentHtml)
    assert.equal(html, p('第一段。', '作者改的第二段。', '第三段。', '作者改的第四段。', '第五段。', '最后加一段。'))
    assert.deepEqual(dropped, [
        { beforeHtml: p('第二段。'), afterHtml: p('Agent 改的第二段。'), start: 1, end: 2 },
        { beforeHtml: p('第四段。'), afterHtml: '', start: 3, end: 3 },
    ])
    const placed = placeManuscriptEdits(splitBlocks(agentHtml), records.map((record, index) => ({ id: `e${index}`, ...record })))
    assert.deepEqual(placed.map(({ id, start, end }) => [id, start, end]), [['e0', 1, 2], ['e1', 3, 3], ['e2', 4, 5]])

    // Nothing collided: nothing is left out.
    const apart = mergeChapterContent(original, p('作者改的第一段。', '第二段。', '第三段。', '第四段。', '第五段。'), agentHtml)
    assert.deepEqual(apart.dropped, [])
})

test('a dropped change that split a paragraph with a break is reported at its own blocks, not at a break elsewhere', () => {
    const base = p('甲。', '乙。', '丙。', '丁。')
    // Agent split 乙 into two sections and, in the same call, put a break in front of 丁.
    let theirs = applyHunk(base, '乙。', '乙上。\n\n* * *\n\n乙下。').newHtml
    theirs = applyHunk(theirs, '丙。', '丙。\n\n* * *').newHtml
    assert.equal(theirs, `${p('甲。', '乙上。')}<hr>${p('乙下。', '丙。')}<hr>${p('丁。')}`)
    const { html, dropped } = mergeChapterContent(base, p('甲。', '乙改。', '丙。', '丁。'), theirs)
    assert.equal(html, `${p('甲。', '乙改。', '丙。')}<hr>${p('丁。')}`)
    assert.deepEqual(dropped, [{ beforeHtml: p('乙。'), afterHtml: `${p('乙上。')}<hr>${p('乙下。')}`, start: 1, end: 4 }])
})

test('merging tells a section break apart from an empty paragraph, and two breaks apart by place', () => {
    const hr = '<hr>'
    // Agent turned the blank line into a break while the author typed below it.
    assert.deepEqual(
        mergeChapterContent(`${p('一')}<p></p>${p('二')}`, `${p('一')}<p></p>${p('二改')}`, `${p('一')}${hr}${p('二')}`),
        { html: `${p('一')}${hr}${p('二改')}`, dropped: [] }
    )
    // Agent removed the first of two breaks while the author rewrote the last paragraph.
    const base = `${p('一')}${hr}${p('二')}${hr}${p('三')}`
    assert.deepEqual(
        mergeChapterContent(base, `${p('一')}${hr}${p('二')}${hr}${p('三改')}`, `${p('一')}${p('二')}${hr}${p('三')}`),
        { html: `${p('一')}${p('二')}${hr}${p('三改')}`, dropped: [] }
    )
})

test('a break Agent adds is one pending record, placed by the block after it among equal breaks', () => {
    const original = `${p('一。')}<hr>${p('二。', '三。')}`
    const result = applyHunk(original, '二。', '二。\n\n* * *')
    assert.equal(result.newHtml, `${p('一。')}<hr>${p('二。')}<hr>${p('三。')}`)

    const records = diffManuscriptEdits(original, result.newHtml)
    assert.deepEqual(records, [{ beforeHtml: '', afterHtml: '<hr>', beforeText: '', afterText: '* * *', afterAnchorHtml: '<p>三。</p>' }])

    const blocks = splitBlocks(result.newHtml)
    const placed = placeManuscriptEdits(blocks, [{ id: 'break', ...records[0] }])
    assert.deepEqual(placed.map(({ id, start, end }) => [id, start, end]), [['break', 3, 4]])
    assert.equal(undoManuscriptEdits(blocks, placed).join(''), original)

    // Agent removed the first break: the record is anchored to the paragraph it stood in front of.
    const removed = diffManuscriptEdits(result.newHtml, applyHunk(result.newHtml, '一。\n\n* * *', '一。').newHtml)
    assert.deepEqual(removed, [{ beforeHtml: '<hr>', afterHtml: '', beforeText: '* * *', afterText: '', afterAnchorHtml: '<p>二。</p>' }])
})
