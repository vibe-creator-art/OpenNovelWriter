/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { assignShortIds, resolveShortId } = require('./short-id.cjs')

const id = (ending) => `cmqwng5xq001xbl970${ending}`

test('a short id is the last six characters; an id shorter than that is used whole', () => {
    assert.deepEqual([...assignShortIds([id('sk9b7cr5'), '0f8fad5b-d9cb-469f-a165-70867728950e', 'c1'])], [
        [id('sk9b7cr5'), '9b7cr5'],
        ['0f8fad5b-d9cb-469f-a165-70867728950e', '28950e'],
        ['c1', 'c1'],
    ])
    assert.deepEqual([...assignShortIds([])], [])
})

test('only ids that end alike get longer ones, as long as it takes to tell them apart', () => {
    const shortIds = assignShortIds([id('x1aaaaaa'), id('sk9b7cr5'), id('x2aaaaaa'), id('1zbbbbbb'), id('2zbbbbbb'), id('x1aaaaaa')])
    assert.deepEqual([...shortIds.values()].sort(), ['1aaaaaa', '1zbbbbbb', '2aaaaaa', '2zbbbbbb', '9b7cr5'])
    // One id is the whole ending of another.
    assert.deepEqual([...assignShortIds(['abcdef', 'xabcdef']).values()], ['abcdef', 'xabcdef'])
})

test('an input is the id itself, or the ending of exactly one', () => {
    const ids = [id('sk9b7cr5'), id('x1aaaaaa'), id('x2aaaaaa')]
    assert.equal(resolveShortId(ids[0], ids).id, ids[0])
    assert.equal(resolveShortId('9b7cr5', ids).id, ids[0])
    assert.equal(resolveShortId('7cr5', ids).id, ids[0])
    assert.equal(resolveShortId('1aaaaaa', ids).id, ids[1])
    // Three characters are too few, unless they are the whole id.
    assert.equal(resolveShortId('cr5', ids).id, null)
    assert.equal(resolveShortId('cr5', [...ids, 'cr5']).id, 'cr5')
    // The whole id wins over another that ends in it.
    assert.equal(resolveShortId('abcdef', ['abcdef', 'xabcdef']).id, 'abcdef')
})

test('an ending of several ids gives them all, and is not chosen between', () => {
    const ids = [id('sk9b7cr5'), id('x1aaaaaa'), id('x2aaaaaa')]
    assert.deepEqual(resolveShortId('aaaaaa', ids), { id: null, matches: [ids[1], ids[2]], near: [] })
})

test('a miscopied id gives those one character away as a hint, never as the answer', () => {
    const ids = [id('sk9b7cr5'), id('00snip01'), id('00zzzzzz')]
    for (const input of ['9b7cr', '9b7cr55', '9b7xcr5', '9b7ct5']) {
        assert.deepEqual(resolveShortId(input, ids), { id: null, matches: [], near: [ids[0]] }, input)
    }
    assert.deepEqual(resolveShortId('9b7xx5', ids), { id: null, matches: [], near: [] })
    // At most three hints.
    const alike = ['a', 'b', 'c', 'd'].map((letter) => id(`00${letter}bcdef`))
    assert.equal(resolveShortId('xbcdef', alike).near.length, 3)
})
