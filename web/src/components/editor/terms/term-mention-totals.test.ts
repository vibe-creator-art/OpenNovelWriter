import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Chapter } from '@/lib/api'
import type { TermEntry } from './types'
import { scanEntryChapterMentionCounts } from './manuscript-mentions'
import { createTermMentionCounter } from './term-mention-totals'

const at = '2026-12-01T00:00:00.000Z'

function chapter(id: string, actNumber: number, order: number, content: string): Chapter {
    return {
        id, title: '', actNumber, order, content, summary: null, wordCount: 0, labelIds: [], termIds: [],
        novelId: 'novel', createdAt: at, updatedAt: at,
    }
}

function entry(id: string, title: string, more: Partial<TermEntry> = {}): TermEntry {
    return { id, categoryId: 'characters', title, ...more }
}

/** A count run to the end in one go. */
function countAll(counter: ReturnType<typeof createTermMentionCounter>, entries: TermEntry[], chapters: Chapter[]) {
    const totals = counter.begin(entries, chapters).step(() => false)
    assert.ok(totals)
    return totals
}

const book = [
    chapter('c3', 2, 0, '<p>白帝楼又起了火。李白看着白帝楼。</p>'),
    chapter('c1', 1, 0, '<p>白帝在<strong>白帝楼</strong>上饮酒，太白也在。</p><p>白小帝笑了。</p>'),
    chapter('c2', 1, 1, '<p>Li Bai met li bai &amp; 白帝。</p>'),
    chapter('c4', 2, 1, ''),
]

const terms = [
    entry('baidi', '白帝', { aliases: '白小帝' }),
    entry('tower', '白帝楼'),
    entry('libai', '李白', { aliases: '太白、Li Bai' }),
    entry('twin', '白帝'),
    entry('blank', '  '),
]

test('a term\'s total is the sum of the counts its panel shows, chapter by chapter', () => {
    const totals = countAll(createTermMentionCounter(), terms, book)
    for (const term of terms) {
        const panel = scanEntryChapterMentionCounts(term.title, term.aliases, book)
        assert.equal(panel.chapters.length, book.length)
        const sum = panel.chapters.reduce((total, item) => total + item.count, 0)
        assert.equal(sum, panel.totalCount)
        assert.equal(totals.get(term.id), sum, term.title)
    }
    // Each term counts on its own: 白帝 is also found inside 白帝楼.
    assert.deepEqual(Object.fromEntries(totals), { baidi: 6, tower: 3, libai: 4, twin: 5, blank: 0 })
})

test('the panel lists every chapter in reading order, with the real count', () => {
    const { totalCount, chapters } = scanEntryChapterMentionCounts('白帝楼', undefined, book)
    assert.equal(totalCount, 3)
    assert.deepEqual(
        chapters.map(({ chapterId, number, actNumber, count }) => [chapterId, number, actNumber, count]),
        [['c1', 1, 1, 1], ['c2', 2, 1, 0], ['c3', 3, 2, 2], ['c4', 4, 2, 0]],
    )
    const unnamed = scanEntryChapterMentionCounts('', undefined, book)
    assert.equal(unnamed.totalCount, 0)
    assert.deepEqual(unnamed.chapters.map((item) => item.count), [0, 0, 0, 0])
})

test('only a changed chapter, or a changed term, is searched again', () => {
    const counter = createTermMentionCounter()
    const entries = [entry('baidi', '白帝'), entry('libai', '李白')]
    countAll(counter, entries, book)
    assert.equal(counter.passes, 8)

    const edited = book.map((item) => item.id === 'c4' ? { ...item, content: '<p>李白、李白。</p>' } : item)
    const afterEdit = countAll(counter, entries, edited)
    assert.equal(counter.passes, 10)
    assert.equal(afterEdit.get('libai'), 3)

    const renamed = [entry('baidi', '白帝'), entry('libai', '李白', { aliases: '太白' })]
    const afterRename = countAll(counter, renamed, edited)
    assert.equal(counter.passes, 14)
    assert.equal(afterRename.get('libai'), 4)

    const again = countAll(counter, renamed, edited)
    assert.equal(counter.passes, 14)
    assert.equal(again, afterRename, 'the same numbers keep the same map')
})

test('a chapter that is gone leaves the cache', () => {
    const counter = createTermMentionCounter()
    const entries = [entry('baidi', '白帝')]
    countAll(counter, entries, book)
    assert.equal(counter.passes, 4)

    const shorter = book.filter((item) => item.id !== 'c1')
    assert.equal(countAll(counter, entries, shorter).get('baidi'), 3)
    assert.equal(counter.passes, 4)

    // Back with the same text, it has to be read again.
    assert.equal(countAll(counter, entries, book).get('baidi'), 5)
    assert.equal(counter.passes, 5)
})

test('archived terms are left out', () => {
    const totals = countAll(createTermMentionCounter(), [entry('baidi', '白帝'), entry('old', '李白', { archived: true })], book)
    assert.deepEqual([...totals.keys()], ['baidi'])
})

test('a count done in slices gives the same totals as one done at once', () => {
    const run = createTermMentionCounter().begin(terms, book)
    let slices = 1
    let totals = run.step(() => true)
    while (!totals) {
        slices += 1
        totals = run.step(() => true)
    }
    assert.ok(slices > book.length)
    assert.deepEqual(totals, countAll(createTermMentionCounter(), terms, book))
})
