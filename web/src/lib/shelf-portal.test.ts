import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { seededRandom } from './seeded-random'
import { useShelfPortalStore } from './shelf-portal'

describe('useShelfPortalStore', () => {
    const store = () => useShelfPortalStore.getState()

    beforeEach(() => store().finish())

    test('the way in starts with the bookshelf not ready and nothing revealed', () => {
        store().enter()

        assert.deepEqual(store().passage, { direction: 'in', signOut: false, ready: false, revealing: false })
    })

    test('the way out carries whether the account is signed out', () => {
        store().leave({ signOut: true })
        assert.deepEqual(store().passage, { direction: 'out', signOut: true, ready: false, revealing: false })

        store().finish()
        store().leave({ signOut: false })
        assert.deepEqual(store().passage, { direction: 'out', signOut: false, ready: false, revealing: false })
    })

    test('the page getting ready and the reveal are told apart', () => {
        store().enter()
        store().markReady('in')
        assert.deepEqual(store().passage, { direction: 'in', signOut: false, ready: true, revealing: false })

        store().reveal()
        assert.deepEqual(store().passage, { direction: 'in', signOut: false, ready: true, revealing: true })
    })

    test('the reveal can begin before the page is ready', () => {
        store().leave({ signOut: false })
        store().reveal()

        assert.deepEqual(store().passage, { direction: 'out', signOut: false, ready: false, revealing: true })
    })

    test('a page the passage does not lead to cannot mark it ready', () => {
        store().enter()
        store().markReady('out')
        assert.equal(store().passage?.ready, false)

        store().finish()
        store().leave({ signOut: true })
        store().markReady('in')
        assert.equal(store().passage?.ready, false)

        store().markReady('out')
        assert.equal(store().passage?.ready, true)
    })

    test('a passage under way is left as it is by another start, either way', () => {
        store().enter()
        store().markReady('in')
        store().reveal()
        store().enter()
        store().leave({ signOut: true })

        assert.deepEqual(store().passage, { direction: 'in', signOut: false, ready: true, revealing: true })
    })

    test('signals with no passage under way are dropped', () => {
        store().markReady('in')
        store().markReady('out')
        store().reveal()

        assert.equal(store().passage, null)
    })

    test('finishing clears the passage', () => {
        store().leave({ signOut: true })
        store().reveal()
        store().finish()

        assert.equal(store().passage, null)
    })
})

describe('seededRandom', () => {
    test('gives the same numbers for the same seed, all in [0, 1)', () => {
        const first = seededRandom(42)
        const second = seededRandom(42)
        const numbers = Array.from({ length: 200 }, () => first())

        assert.deepEqual(numbers, Array.from({ length: 200 }, () => second()))
        assert.ok(numbers.every((number) => number >= 0 && number < 1))
        assert.ok(new Set(numbers).size > 190)
    })

    test('gives other numbers for another seed', () => {
        assert.notEqual(seededRandom(1)(), seededRandom(2)())
    })
})
