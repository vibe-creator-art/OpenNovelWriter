import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { MaterialSearchHit } from '@/lib/materials'
import { appendToComposerDraft } from './info-panel-store'
import {
    buildMaterialQuote,
    headingIndexAt,
    hitAt,
    lineIndexAt,
    lineStarts,
    MaterialPageCache,
    offsetInPage,
    pageIndexAt,
    pageTitle,
    ratioInPage,
    searchListParts,
    searchWindowStart,
} from './material-reader-utils'

const PAGES = [{ start: 0, end: 10 }, { start: 10, end: 25 }, { start: 25, end: 40 }]

test('the page that holds an offset', () => {
    assert.equal(pageIndexAt(PAGES, 0), 0)
    assert.equal(pageIndexAt(PAGES, 9), 0)
    assert.equal(pageIndexAt(PAGES, 10), 1)
    assert.equal(pageIndexAt(PAGES, 39), 2)
    // Past the end (an offset saved before the text changed) opens the last page.
    assert.equal(pageIndexAt(PAGES, 400), 2)
    // An empty material's single page.
    assert.equal(pageIndexAt([{ start: 0 }], 0), 0)
    assert.equal(pageIndexAt([], 5), -1)
})

test('the heading the reader is under', () => {
    const headings = [{ start: 5 }, { start: 30 }, { start: 31 }]
    assert.equal(headingIndexAt(headings, 0), -1)
    assert.equal(headingIndexAt(headings, 5), 0)
    assert.equal(headingIndexAt(headings, 29), 0)
    assert.equal(headingIndexAt(headings, 31), 2)
    assert.equal(headingIndexAt(headings, 1000), 2)
    assert.equal(headingIndexAt([], 10), -1)
})

test('a scroll position is an offset inside its page, and back', () => {
    const page = { start: 100, end: 200 }
    assert.equal(offsetInPage(page, 0), 100)
    assert.equal(offsetInPage(page, 0.38), 138)
    // The bottom of a page stays on it rather than naming the next page's first character.
    assert.equal(offsetInPage(page, 1), 199)
    assert.equal(offsetInPage(page, 7), 199)
    assert.equal(offsetInPage({ start: 0, end: 0 }, 0.5), 0)
    for (const offset of [100, 137, 199]) assert.equal(offsetInPage(page, ratioInPage(page, offset)), offset)
    assert.equal(ratioInPage({ start: 3, end: 3 }, 3), 0)
})

test('a page title names the part of a cut section', () => {
    assert.equal(pageTitle({ title: '', part: 1, partCount: 1 }), '')
    assert.equal(pageTitle({ title: '', part: 2, partCount: 3 }), '')
    assert.equal(pageTitle({ title: '第 7 章 议会改革', part: 1, partCount: 1 }), '第 7 章 议会改革')
    assert.equal(pageTitle({ title: '第 7 章 议会改革', part: 2, partCount: 3 }), '第 7 章 议会改革 (2/3)')
})

test('lines and the line that holds an offset', () => {
    const starts = lineStarts('ab\ncd\n\nef')
    assert.deepEqual(starts, [0, 3, 6, 7])
    assert.equal(lineIndexAt(starts, 0), 0)
    assert.equal(lineIndexAt(starts, 2), 0)
    assert.equal(lineIndexAt(starts, 3), 1)
    assert.equal(lineIndexAt(starts, 6), 2)
    assert.equal(lineIndexAt(starts, 8), 3)
    assert.deepEqual(lineStarts(''), [0])
})

test('a quote is the intro and every selected line as a Markdown quote, with a blank line to type below', () => {
    const quote = buildMaterialQuote(
        '引自资料《英国近代史教材》· 第 7 章 议会改革：',
        '法案通过前夕，布里斯托尔等地爆发骚乱，\n贵族院在压力之下让步。'
    )
    assert.equal(quote, [
        '> 引自资料《英国近代史教材》· 第 7 章 议会改革：',
        '> 法案通过前夕，布里斯托尔等地爆发骚乱，',
        '> 贵族院在压力之下让步。',
        '',
        '',
    ].join('\n'))
})

test('a quote drops blank lines around the selection and keeps the ones inside it', () => {
    assert.equal(buildMaterialQuote('From:', '\n\r\n　　第一段  \r\n\r\n第二段\n\n'), '> From:\n> 　　第一段\n>\n> 第二段\n\n')
})

test('a quote goes after what the message box already holds, past a blank line', () => {
    assert.equal(appendToComposerDraft('', '> a\n\n'), '> a\n\n')
    assert.equal(appendToComposerDraft('  \n', '> a\n\n'), '> a\n\n')
    assert.equal(appendToComposerDraft('请看这段：\n', '> a\n\n'), '请看这段：\n\n> a\n\n')
    assert.equal(appendToComposerDraft('> a\n\n', '> b\n\n'), '> a\n\n> b\n\n')
})

function hit(index: number): MaterialSearchHit {
    return { pageIndex: 0, pageTitle: '', start: index, offsetInPage: index, ordinalInPage: index, before: '', match: `#${index}`, after: '' }
}

function hits(from: number, count: number) {
    return Array.from({ length: count }, (_, offset) => hit(from + offset))
}

test('search windows: where a match is and which stretches are not loaded yet', () => {
    assert.equal(searchWindowStart(0), 0)
    assert.equal(searchWindowStart(49), 0)
    assert.equal(searchWindowStart(50), 50)
    assert.equal(searchWindowStart(126), 100)

    const first = { 0: hits(0, 50) }
    assert.equal(hitAt(first, 49)?.match, '#49')
    assert.equal(hitAt(first, 50), null)
    assert.deepEqual(searchListParts(first, 127).map((part) => part.kind === 'gap' ? ['gap', part.from, part.to] : ['hits', part.start, part.hits.length]), [
        ['hits', 0, 50],
        ['gap', 50, 127],
    ])

    const apart = { 0: hits(0, 50), 100: hits(100, 27) }
    assert.equal(hitAt(apart, 120)?.match, '#120')
    assert.deepEqual(searchListParts(apart, 127).map((part) => part.kind === 'gap' ? ['gap', part.from, part.to] : ['hits', part.start, part.hits.length]), [
        ['hits', 0, 50],
        ['gap', 50, 100],
        ['hits', 100, 27],
    ])

    const late = { 100: hits(100, 27) }
    assert.deepEqual(searchListParts(late, 127).map((part) => part.kind === 'gap' ? ['gap', part.from, part.to] : ['hits', part.start, part.hits.length]), [
        ['gap', 0, 100],
        ['hits', 100, 27],
    ])

    // Windows that overlap list each match once.
    const overlapping = { 0: hits(0, 50), 40: hits(40, 20) }
    const parts = searchListParts(overlapping, 60)
    assert.deepEqual(parts.map((part) => part.kind === 'gap' ? ['gap', part.from, part.to] : ['hits', part.start, part.hits.length]), [
        ['hits', 0, 50],
        ['hits', 50, 10],
    ])
    assert.equal(parts[1].kind === 'hits' ? parts[1].hits[0].match : '', '#50')
    assert.deepEqual(searchListParts({}, 0), [])
})

function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((done, fail) => {
        resolve = done
        reject = fail
    })
    return { promise, resolve, reject }
}

test('the page cache loads a page once, keeps the last few and stops loads it is told to', async () => {
    const calls: number[] = []
    const pending = new Map<number, ReturnType<typeof deferred<string>>>()
    const signals = new Map<number, AbortSignal>()
    const cache = new MaterialPageCache<string>((index, signal) => {
        calls.push(index)
        signals.set(index, signal)
        const load = deferred<string>()
        pending.set(index, load)
        signal.addEventListener('abort', () => load.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        return load.promise
    }, 2)

    const first = cache.fetch(1)
    const again = cache.fetch(1)
    assert.equal(first, again)
    pending.get(1)!.resolve('page 1')
    assert.equal(await first, 'page 1')
    assert.equal(cache.get(1), 'page 1')
    assert.equal(await cache.fetch(1), 'page 1')
    assert.deepEqual(calls, [1])

    const second = cache.fetch(2)
    const third = cache.fetch(3)
    cache.keepLoading([3])
    assert.equal(signals.get(2)!.aborted, true)
    assert.equal(signals.get(3)!.aborted, false)
    await assert.rejects(second, { name: 'AbortError' })
    pending.get(3)!.resolve('page 3')
    await third

    // Asking for page 1 again made it the latest, so it stays; page 2 was never stored.
    assert.equal(cache.get(1), 'page 1')
    void cache.fetch(4)
    pending.get(4)!.resolve('page 4')
    await cache.fetch(4)
    assert.equal(cache.get(3), undefined)
    assert.equal(cache.get(1), 'page 1')
    assert.equal(cache.get(4), 'page 4')

    // A failed load can be asked for again.
    const failing = cache.fetch(5)
    pending.get(5)!.reject(new Error('offline'))
    await assert.rejects(failing, /offline/)
    const retried = cache.fetch(5)
    assert.deepEqual(calls, [1, 2, 3, 4, 5, 5])
    cache.clear()
    await assert.rejects(retried, { name: 'AbortError' })
    assert.equal(signals.get(5)!.aborted, true)
    assert.equal(cache.get(1), undefined)
})
