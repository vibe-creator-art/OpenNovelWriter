import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { MaterialFormat, MaterialPageInfo } from '@/lib/materials'
import { analyzeMaterial, normalizeMaterialText, readMaterialPage, searchMaterial } from './material-text'

const SENTENCE = '他走过山路，看见了远处的村庄。'

/** A paragraph line of about `chars` characters of prose, indented the way Chinese novels are. */
function paragraph(chars: number): string {
    return `　　${SENTENCE.repeat(Math.ceil(chars / SENTENCE.length)).slice(0, chars)}\n`
}

/** About `chars` characters of prose in lines of about 100. */
function prose(chars: number): string {
    return Array.from({ length: Math.max(1, Math.round(chars / 100)) }, () => paragraph(98)).join('')
}

function headingsOf(text: string, format: MaterialFormat = 'text') {
    return analyzeMaterial(text, format).headings.map(({ title, level }) => [title, level])
}

function titlesOf(pages: MaterialPageInfo[]) {
    return pages.map(({ title, part, partCount }) => `${title} ${part}/${partCount}`)
}

/** Pages follow each other with no gap, cover the text, and (unless `lineStarts` is off) begin at line starts. */
function assertPagesCover(content: string, pages: MaterialPageInfo[], { lineStarts = true } = {}) {
    assert.ok(pages.length > 0)
    assert.equal(pages[0].start, 0)
    assert.equal(pages.at(-1)!.end, content.length)
    pages.forEach((page, index) => {
        assert.equal(page.index, index)
        if (index > 0) assert.equal(page.start, pages[index - 1].end, `page ${index} starts where the one before ends`)
        if (content.length > 0) assert.ok(page.end > page.start, `page ${index} is not empty`)
        if (lineStarts && page.start > 0) assert.equal(content[page.start - 1], '\n', `page ${index} starts a line`)
        assert.ok(page.part >= 1 && page.part <= page.partCount)
    })
}

test('stored text has no byte order mark, \\r or NUL', () => {
    assert.equal(normalizeMaterialText('\ufeff第一行\r\n第二行\r第三\0行\n'), '第一行\n第二行\n第三行\n')
    assert.equal(normalizeMaterialText('a\ufeffb'), 'a\ufeffb')
})

test('plain text: the chapter titles Chinese novels and textbooks use are headings', () => {
    const lines = [
        '第一章 风起',
        '第12章：风起',
        '第一章风起',
        '第三卷 金戈铁马',
        '第二回',
        '第一节 夏商周的更替',
        '第五话 雨夜',
        '第二部 归乡',
        '　　第二十三章　长夜',
        '  第１２章 全角数字',
        '第 3 章 空格',
        '第一千二百三十四章 终局',
        '正文 第一章 下载站的写法',
        '卷一 风起',
        '第3章 风起，云涌',
        '第十章 怎么可能？！',
        '序章',
        '楔子',
        '引子',
        '前言',
        '尾声',
        '后记',
        '番外 归来',
        '番外一：小师妹',
        '终章',
        '附录',
        '附录A 年表',
        'Chapter 12',
        'CHAPTER SEVEN',
        'Chapter Twenty-One: The Storm',
        'CHAPTER I.',
        'CHAPTER 1. Loomings.',
        'Book IV',
        'Part Two. The Return',
        'Volume 2',
        'Prologue',
        'Epilogue',
        'Appendix A: Tables',
    ]
    assert.deepEqual(headingsOf(lines.join('\n')), [
        ['第一章 风起', 2],
        ['第12章：风起', 2],
        ['第一章风起', 2],
        ['第三卷 金戈铁马', 1],
        ['第二回', 2],
        ['第一节 夏商周的更替', 2],
        ['第五话 雨夜', 2],
        ['第二部 归乡', 1],
        ['第二十三章 长夜', 2],
        ['第１２章 全角数字', 2],
        ['第 3 章 空格', 2],
        ['第一千二百三十四章 终局', 2],
        ['正文 第一章 下载站的写法', 2],
        ['卷一 风起', 1],
        ['第3章 风起，云涌', 2],
        ['第十章 怎么可能？！', 2],
        ['序章', 2],
        ['楔子', 2],
        ['引子', 2],
        ['前言', 2],
        ['尾声', 2],
        ['后记', 2],
        ['番外 归来', 2],
        ['番外一：小师妹', 2],
        ['终章', 2],
        ['附录', 2],
        ['附录A 年表', 2],
        ['Chapter 12', 2],
        ['CHAPTER SEVEN', 2],
        ['Chapter Twenty-One: The Storm', 2],
        ['CHAPTER I.', 2],
        ['CHAPTER 1. Loomings.', 2],
        ['Book IV', 1],
        ['Part Two. The Return', 1],
        ['Volume 2', 1],
        ['Prologue', 2],
        ['Epilogue', 2],
        ['Appendix A: Tables', 2],
    ])
})

test('plain text: prose that begins like a heading is not one', () => {
    const lines = [
        '第一章我们已经讲过，这里不再重复。',
        '第一章 我们已经讲过，这里不再重复。',
        '第一章中我们讨论了气候',
        '第三节课开始了',
        '第二天，他起得很早。',
        '第一次见面就吵架',
        '第一章讲了什么？',
        '第二章写得真好！',
        '第一章的内容很多',
        '第一章 这一章讲述了主人公如何从一个普通的山村少年一步一步成长为名震天下的一代宗师的故事',
        `第一章 ${'很长'.repeat(30)}`,
        '前言不搭后语',
        '尾声渐渐响起',
        '序幕拉开了，演员们上台。',
        '卷一卷铺盖走人',
        '番外之后还有很多',
        '第一章讲到以下几点：',
        'chapter 1',
        'Chapter 3 explains how the engine works.',
        'Part two of the book was written in Paris, where the',
        'Part did not matter',
        'Book one of the series sold well.',
        'Introduction to the topic was brief',
        'Chapter 12 Mr. Smith arrived.',
        '一 风起',
        '# 第一章 Markdown 的写法',
    ]
    assert.deepEqual(headingsOf(lines.join('\n')), [])
})

test('Markdown: ATX headings outside fenced code, titles without their marks', () => {
    const text = [
        '# 书名',
        '前言段落',
        '## 第一节 起源',
        '正文',
        '### 细节 ###',
        '```js',
        '# not a heading',
        '```',
        '~~~',
        '## also code',
        '```',
        '## still code: a ``` line does not close a ~~~ fence',
        '~~~',
        '````',
        '```',
        '# still code: three backticks do not close four',
        '````',
        '#hashtag',
        '    # indented code',
        '   ## Three spaces still count',
        '## Title with `code`, a [link](https://example.com) and **bold**',
        '#',
        '## Ends with a hash#',
        '###### Six',
        '####### Seven is not a heading',
        '```',
        '# unclosed fence runs to the end',
    ].join('\n')
    assert.deepEqual(headingsOf(text, 'markdown'), [
        ['书名', 1],
        ['第一节 起源', 2],
        ['细节', 3],
        ['Three spaces still count', 2],
        ['Title with code, a link and bold', 2],
        ['Ends with a hash#', 2],
        ['Six', 6],
    ])
    // Plain-text rules do not apply to Markdown, and the other way round.
    assert.deepEqual(headingsOf('第一章 风起\n正文', 'markdown'), [])
})

test('every heading starts a page; a short volume title joins the chapter after it', () => {
    const text = `第一卷 风起\n第一章 少年\n${prose(1000)}第二章 离乡\n${prose(1000)}第二卷 远方\n\n第三章 渡江\n${prose(1000)}`
    const { headings, pages } = analyzeMaterial(text, 'text')
    assertPagesCover(text, pages)
    assert.deepEqual(titlesOf(pages), ['第一卷 风起 · 第一章 少年 1/1', '第二章 离乡 1/1', '第二卷 远方 · 第三章 渡江 1/1'])
    assert.deepEqual(headings.map(({ title, pageIndex }) => [title, pageIndex]), [
        ['第一卷 风起', 0], ['第一章 少年', 0], ['第二章 离乡', 1], ['第二卷 远方', 2], ['第三章 渡江', 2],
    ])
    assert.deepEqual(headings.map(({ start }) => start), ['第一卷', '第一章', '第二章', '第二卷', '第三章'].map((title) => text.indexOf(title)))
})

test('text before the first heading: a short one joins the first chapter, a long one is a page without a title', () => {
    const chapters = `第一章 少年\n${prose(1000)}第二章 离乡\n${prose(1000)}`
    const short = `《某书》\n作者：某人\n\n${chapters}`
    assert.deepEqual(titlesOf(analyzeMaterial(short, 'text').pages), ['第一章 少年 1/1', '第二章 离乡 1/1'])
    assert.equal(analyzeMaterial(short, 'text').pages[0].start, 0)

    const long = `《某书》\n${prose(500)}${chapters}`
    const { pages, headings } = analyzeMaterial(long, 'text')
    assertPagesCover(long, pages)
    assert.deepEqual(titlesOf(pages), [' 1/1', '第一章 少年 1/1', '第二章 离乡 1/1'])
    assert.deepEqual(headings.map(({ pageIndex }) => pageIndex), [1, 2])
})

test('a short section at the very end joins the page before it', () => {
    const text = `第一章 少年\n${prose(1000)}第二章 离乡\n${prose(1000)}后记\n写完了，谢谢大家。\n`
    const { pages, headings } = analyzeMaterial(text, 'text')
    assertPagesCover(text, pages)
    assert.deepEqual(titlesOf(pages), ['第一章 少年 1/1', '第二章 离乡 · 后记 1/1'])
    assert.equal(headings.at(-1)!.pageIndex, 1)
})

test('many short sections in a row (a table of contents) make one page titled by the first and last', () => {
    const contents = Array.from({ length: 30 }, (_, index) => `第${index + 1}章 标题${index + 1}`).join('\n')
    const text = `${contents}\n第1章 标题1\n${prose(1000)}`
    const { pages } = analyzeMaterial(text, 'text')
    assertPagesCover(text, pages)
    assert.match(pages[0].title, /^第1章 标题1 · … · 第\d+章 标题\d+$/)
})

test('a long section is cut at line starts into numbered parts of similar size', () => {
    const text = `第一章 少年\n${prose(1000)}第二章 长夜\n${prose(31_000)}第三章 天明\n${prose(1000)}`
    const { pages, headings } = analyzeMaterial(text, 'text')
    assertPagesCover(text, pages)
    assert.deepEqual(titlesOf(pages), [
        '第一章 少年 1/1',
        ...[1, 2, 3, 4, 5, 6].map((part) => `第二章 长夜 ${part}/6`),
        '第三章 天明 1/1',
    ])
    for (const page of pages.slice(1, -1)) {
        const length = page.end - page.start
        assert.ok(length >= 4500 && length <= 6500, `part of ${length} characters`)
    }
    assert.deepEqual(headings.map(({ pageIndex }) => pageIndex), [0, 1, 7])
})

test('a text without headings is cut the same way, into untitled pages that are each part 1 of 1', () => {
    const text = prose(30_000)
    const { pages, headings } = analyzeMaterial(text, 'text')
    assertPagesCover(text, pages)
    assert.deepEqual(headings, [])
    assert.equal(pages.length, Math.ceil(text.length / 6000))
    assert.deepEqual(titlesOf(pages), Array(pages.length).fill(' 1/1'))

    const short = '只有一段话。'
    assert.deepEqual(analyzeMaterial(short, 'text').pages, [{ index: 0, title: '', part: 1, partCount: 1, start: 0, end: short.length }])
})

test('an empty text has one empty page', () => {
    for (const format of ['text', 'markdown'] as const) {
        assert.deepEqual(analyzeMaterial('', format), { headings: [], pages: [{ index: 0, title: '', part: 1, partCount: 1, start: 0, end: 0 }] })
    }
})

test('paragraphs split by blank lines are cut between paragraphs, not inside one', () => {
    // Hard-wrapped English: each paragraph is several lines.
    const wrapped = Array.from({ length: 160 }, () => `${'word '.repeat(14)}\n`.repeat(5)).join('\n')
    const { pages } = analyzeMaterial(wrapped, 'text')
    assert.ok(pages.length > 1)
    assertPagesCover(wrapped, pages)
    for (const page of pages.slice(1)) assert.equal(wrapped.slice(page.start - 2, page.start), '\n\n')
})

test('Markdown pages break at the two outermost levels in use; deeper headings stay inside a page', () => {
    const text = `# 书名\n\n简介。\n\n## 第一节\n\n${prose(1000)}### 1.1\n\n${prose(1000)}## 第二节\n\n${prose(1000)}`
    const { pages, headings } = analyzeMaterial(text, 'markdown')
    assertPagesCover(text, pages)
    assert.deepEqual(titlesOf(pages), ['书名 · 第一节 1/1', '第二节 1/1'])
    assert.deepEqual(headings.map(({ title, level, pageIndex }) => [title, level, pageIndex]), [
        ['书名', 1, 0], ['第一节', 2, 0], ['1.1', 3, 0], ['第二节', 2, 1],
    ])

    const deeper = `## A\n${prose(1000)}### B\n${prose(1000)}#### C\n${prose(1000)}### D\n${prose(1000)}`
    assert.deepEqual(titlesOf(analyzeMaterial(deeper, 'markdown').pages), ['A 1/1', 'B 1/1', 'D 1/1'])
})

test('a long Markdown section is cut after blank lines and outside fenced code', () => {
    const code = `\`\`\`ts\n${'const value = compute(value) + 1\n'.repeat(25)}\`\`\`\n`
    const block = `${'段落文字。'.repeat(60)}\n\n${code}\n`
    const text = `# 长文\n\n${block.repeat(25)}`
    const { pages } = analyzeMaterial(text, 'markdown')
    assert.ok(pages.length >= 4)
    assertPagesCover(text, pages)
    for (const page of pages.slice(1)) {
        assert.equal(text.slice(page.start - 2, page.start), '\n\n', 'cut after a blank line')
        const fenceLines = text.slice(0, page.start).split('\n').filter((line) => line.startsWith('```')).length
        assert.equal(fenceLines % 2, 0, 'cut outside fenced code')
    }
})

test('one line longer than a page is cut after a sentence end, else anywhere but inside a surrogate pair', () => {
    const line = SENTENCE.repeat(2000)
    const { pages } = analyzeMaterial(line, 'text')
    assert.ok(pages.length > 1)
    assertPagesCover(line, pages, { lineStarts: false })
    for (const page of pages.slice(1)) assert.equal(line[page.start - 1], '。')

    const emoji = '😀'.repeat(15_000)
    const cut = analyzeMaterial(emoji, 'text').pages
    assert.ok(cut.length > 1)
    assertPagesCover(emoji, cut, { lineStarts: false })
    for (const page of cut.slice(1)) assert.equal(page.start % 2, 0, 'no page starts with half an emoji')
})

test('readMaterialPage gives the text of one page, null for a page that does not exist', () => {
    const text = `第一章 少年\n${prose(1000)}第二章 离乡\n${prose(1000)}`
    const { pages } = analyzeMaterial(text, 'text')
    const page = readMaterialPage(text, pages, 1)!
    assert.deepEqual({ ...page, text: undefined }, { ...pages[1], text: undefined })
    assert.ok(page.text.startsWith('第二章 离乡\n'))
    assert.equal(pages.map((info) => readMaterialPage(text, pages, info.index)!.text).join(''), text)
    assert.equal(readMaterialPage(text, pages, 2), null)
    assert.equal(readMaterialPage(text, pages, -1), null)
})

/** Where the `ordinal`-th match is in a page's text, found the way a reader would: case-insensitive, non-overlapping, from the page start. */
function nthInPage(pageText: string, query: string, ordinal: number): number {
    const haystack = pageText.toLowerCase()
    const needle = query.toLowerCase()
    let at = haystack.indexOf(needle)
    for (let count = 0; count < ordinal; count++) at = haystack.indexOf(needle, at + needle.length)
    return at
}

test('search hits name their page, their place on it and which match on the page they are', () => {
    const text = `第一章 少年\n${prose(1000)}第二章 离乡\n${prose(1000)}`
    const { pages } = analyzeMaterial(text, 'text')
    const result = searchMaterial(text, pages, '村庄', { offset: 0, limit: 1000 })
    const expected = [...text.matchAll(/村庄/g)].map((match) => match.index)
    assert.equal(result.total, expected.length)
    assert.deepEqual(result.hits.map((hit) => hit.start), expected)
    assert.equal(result.fromIndex, null)

    const perPage = new Map<number, number>()
    for (const hit of result.hits) {
        const page = pages[hit.pageIndex]
        assert.ok(hit.start >= page.start && hit.start < page.end)
        assert.equal(hit.pageTitle, page.title)
        assert.equal(hit.offsetInPage, hit.start - page.start)
        assert.equal(hit.ordinalInPage, perPage.get(hit.pageIndex) ?? 0)
        perPage.set(hit.pageIndex, hit.ordinalInPage + 1)
        assert.equal(nthInPage(readMaterialPage(text, pages, hit.pageIndex)!.text, '村庄', hit.ordinalInPage), hit.offsetInPage)
        assert.equal(hit.match, '村庄')
    }
    assert.deepEqual([...perPage.keys()], [0, 1])
})

test('search is literal, case-insensitive and finds matches that do not overlap', () => {
    const text = 'Peak PEAK peak pEaK\naaaa a.b axb (1) [x]'
    const pages = analyzeMaterial(text, 'text').pages
    const run = (query: string) => searchMaterial(text, pages, query, { offset: 0, limit: 50 })
    assert.deepEqual(run('peak').hits.map((hit) => hit.match), ['Peak', 'PEAK', 'peak', 'pEaK'])
    assert.deepEqual(run('aa').hits.map((hit) => hit.start), [20, 22])
    assert.deepEqual(run('a.b').hits.map((hit) => hit.start), [25])
    assert.equal(run('(1)').total, 1)
    assert.equal(run('[x]').total, 1)
    assert.equal(run('  peak  ').query, 'peak')
    assert.equal(run('  peak  ').total, 4)
    assert.equal(run('   ').total, 0)
})

test('case-insensitive search keeps offsets where characters change length when lower-cased', () => {
    // 'İ'.toLowerCase() is two characters: offsets taken from a lower-cased copy would be off by one after each.
    const text = 'İİİ Peak İ peak'
    const pages = analyzeMaterial(text, 'text').pages
    const result = searchMaterial(text, pages, 'PEAK', { offset: 0, limit: 10 })
    assert.deepEqual(result.hits.map((hit) => [hit.start, hit.match]), [[4, 'Peak'], [11, 'peak']])
})

test('search answers a window of the matches, and fromIndex for a place in the text', () => {
    const text = `第一章 少年\n${prose(3000)}`
    const pages = analyzeMaterial(text, 'text').pages
    const starts = [...text.matchAll(/山路/g)].map((match) => match.index)
    const all = searchMaterial(text, pages, '山路', { offset: 0, limit: 1000 })
    assert.equal(all.total, starts.length)

    const window = searchMaterial(text, pages, '山路', { offset: 10, limit: 5 })
    assert.equal(window.total, starts.length)
    assert.equal(window.offset, 10)
    assert.deepEqual(window.hits, all.hits.slice(10, 15))

    const past = searchMaterial(text, pages, '山路', { offset: starts.length + 5, limit: 5 })
    assert.deepEqual(past.hits, [])
    assert.equal(past.total, starts.length)

    const from = (place: number) => searchMaterial(text, pages, '山路', { offset: 0, limit: 0, from: place }).fromIndex
    assert.equal(from(0), 0)
    assert.equal(from(starts[7]), 7)
    assert.equal(from(starts[7] + 1), 8)
    assert.equal(from(text.length), 0, 'every match comes before it')
    assert.equal(searchMaterial(text, pages, '不存在', { offset: 0, limit: 10, from: 5 }).fromIndex, null)
})

test('search context is short, on one line, and never cuts a surrogate pair in half', () => {
    const text = `第一章\n\n  开头\t\t就是  目标，后面还有很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多字。\n${'😀'.repeat(40)}目标${'😀'.repeat(40)}`
    const pages = analyzeMaterial(text, 'text').pages
    const [first, second] = searchMaterial(text, pages, '目标', { offset: 0, limit: 10 }).hits
    assert.equal(first.before, '第一章 开头 就是 ')
    assert.equal(first.after, '，后面还有很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多很多字。 😀😀😀')
    assert.ok(second.before.length <= 24 && second.after.length <= 48)
    assert.equal(second.before, '😀'.repeat(12))
    assert.equal(second.after, '😀'.repeat(24))
    assert.equal(searchMaterial('目标在开头', analyzeMaterial('目标在开头', 'text').pages, '目标', { offset: 0, limit: 1 }).hits[0].before, '')
})

test('search stays fast on a text of millions of characters with a hundred thousand matches', () => {
    const text = `第一章 开始\n${prose(3_000_000)}`
    const { pages } = analyzeMaterial(text, 'text')
    const started = performance.now()
    const result = searchMaterial(text, pages, '的', { offset: 50_000, limit: 200, from: 1_500_000 })
    const elapsed = performance.now() - started
    assert.ok(result.total > 90_000)
    assert.equal(result.hits.length, 200)
    assert.ok(elapsed < 500, `search took ${elapsed} ms`)
})
