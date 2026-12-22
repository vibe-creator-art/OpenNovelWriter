import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { CHAPTER_EXCERPT_CHARACTERS, CHAPTER_EXCERPT_COUNT, pickChapterExcerpts, quoteChapterEnding } from './chapter-excerpt'
import { rankBm25WithWeights } from './retrieval-algorithms'

const require = createRequire(import.meta.url)
const { buildNovelWorkspaceChapterFile } = require('./novel-workspace-projection.cjs') as {
    buildNovelWorkspaceChapterFile: (chapter: Record<string, unknown>) => { markdown: string; firstProseLine: number }
}

const filler = (count: number) => Array.from({ length: count }, (_, index) => `他沿着山路往前走，第${index}棵松树在风里摇晃。`)

function excerptsOf(paragraphs: string[], query: string, chapter: Record<string, unknown> = {}) {
    const content = paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('')
    const file = buildNovelWorkspaceChapterFile({ id: 'c1', title: '夜宿', language: 'zh-CN', summary: '摘要第一段。\n\n摘要第二段。', content, ...chapter })
    const { tokenWeights } = rankBm25WithWeights(query, [{ id: 'c1', text: file.markdown }, { id: 'c2', text: '别的一章' }], 10)
    const lines = file.markdown.split('\n')
    return pickChapterExcerpts(file, tokenWeights).map((excerpt) => ({
        ...excerpt,
        inFile: lines.slice(excerpt.firstLine - 1, excerpt.lastLine).join('\n'),
    }))
}

test('a question in one unbroken run of Chinese is answered from the passage, not from the opening', () => {
    const excerpts = excerptsOf(
        [...filler(40), '客栈掌柜把锈剑递给林羽，嘱咐他不要拔出来。', ...filler(40)],
        '林羽是怎么从客栈掌柜手里拿到锈剑的'
    )
    const found = excerpts.find((excerpt) => excerpt.text.includes('把锈剑递给林羽'))
    assert.ok(found)
    // What matched has text on both sides.
    assert.doesNotMatch(found.text, /^客栈掌柜/)
    assert.doesNotMatch(found.text, /不要拔出来。$/)
})

test('an excerpt is the lines of the chapter file it names, punctuation, marks and blank lines included', () => {
    const paragraphs = [...filler(30), '“锈剑？”林羽<strong>猛地</strong>站起来……', '掌柜说：“正是。”', ...filler(30)]
    for (const chapter of [{}, { summary: null }, { language: 'en' }, { title: '## 正文' }]) {
        const excerpts = excerptsOf(paragraphs, '林羽问锈剑，掌柜答正是', chapter)
        assert.ok(excerpts.some((excerpt) => excerpt.text.includes('“锈剑？”林羽**猛地**站起来……\n\n掌柜说：“正是。”')))
        for (const excerpt of excerpts) assert.equal(excerpt.text, excerpt.inFile)
    }
})

test('two excerpts stand in file order, never overlap, and stay within the size', () => {
    const excerpts = excerptsOf(
        [...filler(20), '林羽在庙里捡到半块玉佩。', ...filler(40), '林羽把半块玉佩和锈剑一起交给掌柜。', ...filler(20)],
        '林羽 玉佩 锈剑 掌柜'
    )
    assert.equal(excerpts.length, CHAPTER_EXCERPT_COUNT)
    assert.match(excerpts[0].text, /捡到半块玉佩/)
    assert.match(excerpts[1].text, /交给掌柜/)
    assert.ok(excerpts[0].lastLine < excerpts[1].firstLine)
    for (const excerpt of excerpts) assert.ok(excerpt.text.replace(/\n/g, '').length <= CHAPTER_EXCERPT_CHARACTERS)
})

test('a paragraph longer than an excerpt is cut between sentences, with … where it goes on', () => {
    const long = [...filler(30), '林羽终于找到了锈剑。', ...filler(30)].join('')
    const [excerpt, ...others] = excerptsOf(['开头一段。', long], '林羽找到锈剑')
    assert.equal(others.length, 0)
    assert.match(excerpt.text, /^…他沿着山路.*林羽终于找到了锈剑。.*摇晃。…$/)
    assert.ok(excerpt.text.length <= CHAPTER_EXCERPT_CHARACTERS + 2)
    assert.equal(excerpt.firstLine, excerpt.lastLine)

    // A single sentence that long is cut too, and nothing of the line is lost.
    const unbroken = excerptsOf([`${'山'.repeat(700)}锈剑${'水'.repeat(700)}`], '锈剑')
    assert.equal(unbroken.length, 1)
    assert.match(unbroken[0].text, /^…山*锈剑水*…$/)
})

test('a chapter whose prose holds none of the query is quoted from its opening, once', () => {
    const excerpts = excerptsOf([...filler(40)], '玄铁')
    assert.equal(excerpts.length, 1)
    assert.match(excerpts[0].text, /^他沿着山路往前走，第0棵/)
    // Words that stand only in the summary do not make an excerpt of it.
    assert.match(excerptsOf([...filler(40)], '摘要第二段')[0].text, /第0棵/)
})

test('a short chapter is quoted whole, and an empty one not at all', () => {
    assert.deepEqual(excerptsOf(['只有一句锈剑。'], '锈剑').map(({ text }) => text), ['只有一句锈剑。'])
    assert.deepEqual(excerptsOf([], '锈剑'), [])
})

test('of two excerpts, the score tells which holds more of the query', () => {
    const excerpts = excerptsOf([...filler(20), '林羽路过。', ...filler(20), '掌柜把锈剑递给林羽。', ...filler(20)], '掌柜把锈剑递给林羽')
    assert.equal(excerpts.length, 2)
    const best = excerpts.reduce((left, right) => (right.score > left.score ? right : left))
    assert.match(best.text, /掌柜把锈剑递给林羽。/)
})

test('the end of a chapter: whole when it fits, otherwise from the start of a line or sentence, at the line it names', () => {
    const endingOf = (paragraphs: string[], most: number, language = 'zh-CN') => {
        const content = paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('')
        const file = buildNovelWorkspaceChapterFile({ id: 'c1', title: '夜宿', language, summary: '摘要。', content })
        const ending = quoteChapterEnding(file, most)
        const rest = file.markdown.split('\n').slice(ending.firstLine - 1).join('\n').trimEnd()
        assert.ok(rest.endsWith(ending.text.replace(/^…/, '')))
        assert.ok(ending.text.length <= most, `${ending.text.length} > ${most}`)
        return { ...ending, startsLine: rest === ending.text }
    }
    const whole = endingOf(['第一段。', '第二段。'], 100)
    assert.deepEqual([whole.whole, whole.text], [true, '第一段。\n\n第二段。'])

    const paragraphs = filler(40)
    const lines = endingOf(paragraphs, 300)
    assert.deepEqual([lines.whole, lines.startsLine], [false, true])
    assert.ok(lines.text.endsWith(paragraphs[39]) && lines.text.length > 200)

    // One paragraph longer than all of it: from a sentence, with its closing quote left behind.
    const sentences = endingOf([`${'他说：“走吧。”她点头。'.repeat(60)}`], 200)
    assert.match(sentences.text, /^…(?:他说|她点头)/)
    assert.ok(sentences.text.length > 180)
    assert.match(endingOf([`${'She said "go now." He left. '.repeat(40)}`.trim()], 200, 'en').text, /^…(?:She|He) /)
    // No sentence ends near: cut where the room does.
    const unbroken = endingOf(['啊'.repeat(500)], 200)
    assert.equal(unbroken.text, `…${'啊'.repeat(199)}`)
})
