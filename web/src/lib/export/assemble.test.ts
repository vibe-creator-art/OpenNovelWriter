import assert from 'node:assert/strict'
import test from 'node:test'

import { assembleManuscript } from './assemble'
import { renderTxt } from './render-txt'
import type { ExportAct, ExportChapter } from './types'

const acts: ExportAct[] = [
    { number: 1, title: '虚空之中' },
    { number: 2, title: null },
]

const chapters: ExportChapter[] = [
    {
        id: 'c1',
        title: '第 1 章',
        actNumber: 1,
        order: 1,
        content: '<p>第一节。</p><hr><p>第二节。</p><p>还有一段。</p>',
    },
    {
        id: 'c2',
        title: '第 2 章',
        actNumber: 1,
        order: 2,
        content: '<p></p>',
    },
    {
        id: 'c3',
        title: '第 3 章',
        actNumber: 2,
        order: 1,
        content: '<p>下一卷。</p>',
    },
]

/** Paragraphs without a color. */
const plain = (...lines: string[]) => lines.map((text) => [{ text, color: null }])

test('keeps empty chapter titles and puts * * * between sections', () => {
    const text = renderTxt(assembleManuscript(acts, chapters, ['c1', 'c2'], {
        includeActTitles: true,
        numberedHeadings: false,
        language: 'zh-CN',
    }))

    assert.equal(text, '虚空之中\n\n第 1 章\n\n第一节。\n\n* * *\n\n第二节。\n\n还有一段。\n\n第 2 章\n')
})

test('a section break exports as a divider; one at an edge or next to another is left out', () => {
    const chapter: ExportChapter = {
        id: 'b1',
        title: '分节',
        actNumber: 1,
        order: 1,
        content: '<hr><p>上一节。</p><p>还有一段。</p><hr><hr><p>下一节。</p><hr><p></p>',
    }
    const blocks = assembleManuscript([], [chapter], ['b1'], {
        includeActTitles: false,
        numberedHeadings: false,
        language: 'zh-CN',
    })
    assert.deepEqual(blocks, [
        { type: 'chapter-title', text: '分节' },
        { type: 'paragraphs', lines: plain('上一节。', '还有一段。') },
        { type: 'section-break' },
        { type: 'paragraphs', lines: plain('下一节。') },
    ])
    assert.equal(renderTxt(blocks), '分节\n\n上一节。\n\n还有一段。\n\n* * *\n\n下一节。\n')
})

test('text that only looks like a break stays a paragraph', () => {
    const blocks = assembleManuscript([], [{
        id: 'l1',
        title: '字面',
        actNumber: 1,
        order: 1,
        content: '<p>一。</p><p>* * *</p><p>二。</p>',
    }], ['l1'], { includeActTitles: false, numberedHeadings: false, language: 'zh-CN' })
    assert.deepEqual(blocks.slice(1), [{ type: 'paragraphs', lines: plain('一。', '* * *', '二。') }])
})

test('bold, italic and color leave no spaces in the text', () => {
    const content = '<p>他说：<strong>危险</strong>，<em>快</em>走。</p><p>系统：<span style="color: rgb(204, 0, 0);">危险</span>，快走。</p>'
    const text = renderTxt(assembleManuscript([], [{ id: 'm1', title: '格式', actNumber: 1, order: 1, content }], ['m1'], {
        includeActTitles: false,
        numberedHeadings: false,
        language: 'zh-CN',
    }))
    assert.equal(text, '格式\n\n他说：危险，快走。\n\n系统：危险，快走。\n')
})

test('colored text keeps its color; a tag that stands in the text stays text', () => {
    const red = 'color: rgb(204, 0, 0);'
    const linesOf = (content: string) => {
        const block = assembleManuscript([], [{ id: 'k1', title: '颜色', actNumber: 1, order: 1, content }], ['k1'], {
            includeActTitles: false,
            numberedHeadings: false,
            language: 'zh-CN',
        })[1]
        assert.ok(block.type === 'paragraphs')
        return block.lines
    }
    assert.deepEqual(linesOf(`<p>他说：<strong><span style="${red}">危险</span></strong>，快走。</p>`), [
        [{ text: '他说：', color: null }, { text: '危险', color: '#cc0000' }, { text: '，快走。', color: null }],
    ])
    // Two line breaks inside a color make two paragraphs of it.
    assert.deepEqual(linesOf(`<p><span style="${red}">甲<br><br>乙</span>丙</p><p><span style="${red}"></span></p>`), [
        [{ text: '甲', color: '#cc0000' }],
        [{ text: '乙', color: '#cc0000' }, { text: '丙', color: null }],
    ])
    assert.deepEqual(linesOf('<p>&lt;span style="color:red"&gt;字&lt;/span&gt;</p>'), plain('<span style="color:red">字</span>'))
})

test('omits act titles when the switch is off', () => {
    const text = renderTxt(assembleManuscript(acts, chapters, ['c1', 'c3'], {
        includeActTitles: false,
        numberedHeadings: false,
        language: 'zh-CN',
    }))

    assert.doesNotMatch(text, /虚空之中/)
    assert.doesNotMatch(text, /第 2 卷/)
    assert.match(text, /第 1 章/)
    assert.match(text, /第 3 章/)
})

test('uses localized default act titles', () => {
    const text = renderTxt(assembleManuscript(acts, chapters, ['c3'], {
        includeActTitles: true,
        numberedHeadings: false,
        language: 'zh-CN',
    }))

    assert.equal(text, '第 2 卷\n\n第 3 章\n\n下一卷。\n')
})

test('does not put a book title or author at the start', () => {
    const text = renderTxt(assembleManuscript(acts, chapters, ['c1'], {
        includeActTitles: true,
        numberedHeadings: false,
        language: 'zh-CN',
    }))

    assert.ok(text.startsWith('虚空之中'))
})

test('prefixes 第X卷 and 第X章 without duplicating placeholder titles', () => {
    const text = renderTxt(assembleManuscript(acts, chapters, ['c1', 'c3'], {
        includeActTitles: true,
        numberedHeadings: true,
        language: 'zh-CN',
    }))

    assert.match(text, /第1卷 虚空之中/)
    assert.match(text, /第1章/)
    assert.match(text, /第2卷/)
    assert.match(text, /第3章/)
    assert.doesNotMatch(text, /第1章 第 1 章/)
    assert.doesNotMatch(text, /第3章 第 3 章/)
    assert.doesNotMatch(text, /第2卷 第 2 卷/)
})

test('keeps custom names after the numbered prefix', () => {
    const named: ExportChapter[] = [
        {
            id: 'n1',
            title: '细雨中的仙霞派',
            actNumber: 1,
            order: 1,
            content: '<p>开篇。</p>',
        },
        {
            id: 'n2',
            title: '藏经阁捉贼',
            actNumber: 2,
            order: 1,
            chapterNumber: 76,
            content: '<p>中段。</p>',
        },
    ]
    const text = renderTxt(assembleManuscript(
        [{ number: 1, title: '序章' }, { number: 2, title: '江湖初涉篇' }],
        named,
        ['n1', 'n2'],
        {
            includeActTitles: true,
            numberedHeadings: true,
            language: 'zh-CN',
        },
    ))

    assert.match(text, /第1卷 序章/)
    assert.match(text, /第1章 细雨中的仙霞派/)
    assert.match(text, /第2卷 江湖初涉篇/)
    assert.match(text, /第76章 藏经阁捉贼/)
})

test('uses English numbered headings with a colon', () => {
    const text = renderTxt(assembleManuscript(
        [{ number: 1, title: 'The Void' }],
        [{
            id: 'e1',
            title: 'First Light',
            actNumber: 1,
            order: 1,
            content: '<p>Hello.</p>',
        }],
        ['e1'],
        {
            includeActTitles: true,
            numberedHeadings: true,
            language: 'en',
        },
    ))

    assert.match(text, /Act 1: The Void/)
    assert.match(text, /Chapter 1: First Light/)
})
