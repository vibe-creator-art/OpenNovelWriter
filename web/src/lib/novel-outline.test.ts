import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildNovelOutlineTexts } from './novel-outline'

const acts = [
    { number: 1, title: '起', summary: '' },
    { number: 2, title: '承', summary: '第二卷总结' },
]
const chapters = [
    { id: 'c3', title: '归来', actNumber: 2, order: 1, summary: '第三章总结' },
    { id: 'c1', title: '出发', actNumber: 1, order: 1, summary: '第一章总结' },
    { id: 'c2', title: '', actNumber: 1, order: 2, summary: '第二章总结' },
    { id: 'c4', title: '尾声', actNumber: 2, order: 2, summary: '  ' },
]

test('the full outline lists act summaries and chapter summaries under chapter headings', () => {
    const { full } = buildNovelOutlineTexts({ acts, chapters, language: 'zh-CN', collapseChaptersWhenActSummary: false })
    assert.equal(full, [
        '第 1 卷：起',
        '第 1 章 出发\n第一章总结',
        '第 2 章\n第二章总结',
        '第 2 卷：承\n第二卷总结',
        '第 3 章 归来\n第三章总结',
    ].join('\n\n'))
})

test('the story so far ends before the current chapter and withholds the current act summary', () => {
    const { storysofar } = buildNovelOutlineTexts({ acts, chapters, currentChapterId: 'c3', language: 'en' })
    assert.equal(storysofar, 'Act 1: 起\n\nChapter 1 出发\n第一章总结\n\nChapter 2\n第二章总结')

    const atStart = buildNovelOutlineTexts({ acts, chapters, currentChapterId: 'c1', language: 'en' })
    assert.equal(atStart.storysofar, '')
})

test('an act summary stands in for its chapters unless that is turned off', () => {
    const { full, storysofar } = buildNovelOutlineTexts({ acts, chapters, currentChapterId: 'c4', language: 'en' })
    assert.doesNotMatch(full, /第三章总结/)
    assert.match(storysofar, /Chapter 3 归来\n第三章总结/)
    assert.doesNotMatch(storysofar, /第二卷总结/)
})
