import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMatcher, findSegmentMatches, type SegmentMatch } from './material-reader-highlight'

/** Each match as the text it covers, read back from the segments. */
function covered(segments: string[], matches: SegmentMatch[]) {
    return matches.map(({ start, end }) => {
        if (start.segment === end.segment) return segments[start.segment].slice(start.offset, end.offset)
        return [
            segments[start.segment].slice(start.offset),
            ...segments.slice(start.segment + 1, end.segment),
            segments[end.segment].slice(0, end.offset),
        ].join('')
    })
}

const texts = (text: string, query: string) => createMatcher(query)(text).map(({ start, end }) => text.slice(start, end))

test('matches are literal, case-insensitive and do not overlap', () => {
    assert.deepEqual(texts('Reform ACT and the reform act', 'reform act'), ['Reform ACT', 'reform act'])
    assert.equal(createMatcher('aa')('aaaaa').length, 2)
    assert.deepEqual(texts('a.c abc (a.c)', 'a.c'), ['a.c', 'a.c'])
    assert.deepEqual(texts('1/2 [x] {y} a|b \\', '[x] {y} a|b \\'), ['[x] {y} a|b \\'])
    assert.deepEqual(createMatcher('')('议会改革'), [])
    assert.deepEqual(createMatcher('改革法')('议会改革'), [])
    assert.deepEqual(createMatcher('贵族院')('贵族院在压力之下让步，贵族院'), [{ start: 0, end: 3 }, { start: 11, end: 14 }])
    // The same matcher runs again from the start of the next text.
    const match = createMatcher('Act')
    assert.equal(match('act act').length, 2)
    assert.equal(match('ACT').length, 1)
})

test('offsets are on the text as written, past characters whose lower case is longer', () => {
    // İ lower-cases to two characters; a lower-cased copy would put every later match one off.
    const text = 'İstanbul Act, and the act'
    assert.deepEqual(createMatcher('act')(text), [{ start: 9, end: 12 }, { start: 22, end: 25 }])
    assert.deepEqual(texts(text, 'act'), ['Act', 'act'])
    assert.deepEqual(texts(text, 'İSTANBUL'), ['İstanbul'])
})

test('a match may run across the text nodes of one block', () => {
    // "Bris<b>tol</b> riots": the rendered word is split by bold.
    const segments = ['the Bris', 'tol', ' riots']
    const matches = findSegmentMatches(segments, createMatcher('bristol riots'))
    assert.deepEqual(matches, [{ start: { segment: 0, offset: 4 }, end: { segment: 2, offset: 6 } }])
    assert.deepEqual(covered(segments, matches), ['Bristol riots'])
})

test('a match on a segment boundary starts in the segment after it and ends in the one before it', () => {
    const segments = ['abc', 'def']
    assert.deepEqual(findSegmentMatches(segments, createMatcher('abc')), [{ start: { segment: 0, offset: 0 }, end: { segment: 0, offset: 3 } }])
    assert.deepEqual(findSegmentMatches(segments, createMatcher('def')), [{ start: { segment: 1, offset: 0 }, end: { segment: 1, offset: 3 } }])
    const withEmpty = ['', 'ab', '', 'cd', '']
    assert.deepEqual(findSegmentMatches(withEmpty, createMatcher('bc')), [{ start: { segment: 1, offset: 1 }, end: { segment: 3, offset: 1 } }])
    assert.deepEqual(covered(withEmpty, findSegmentMatches(withEmpty, createMatcher('abcd'))), ['abcd'])
})

test('many matches over many segments come back in order', () => {
    const segments = ['的的', '一', '的', '', '二的']
    const matches = findSegmentMatches(segments, createMatcher('的'))
    assert.deepEqual(matches.map((match) => match.start), [
        { segment: 0, offset: 0 },
        { segment: 0, offset: 1 },
        { segment: 2, offset: 0 },
        { segment: 4, offset: 1 },
    ])
    assert.deepEqual(covered(segments, matches), ['的', '的', '的', '的'])
})
