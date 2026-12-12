import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withChapterWriteLock } from './chapter-write-lock'

const tick = () => new Promise((resolve) => setTimeout(resolve, 1))

test('writers of one chapter go one at a time, in the order they came', async () => {
    const log: string[] = []
    const writer = (name: string) => withChapterWriteLock('c1', async () => {
        log.push(`${name} reads`)
        await tick()
        log.push(`${name} writes`)
        return name
    })
    assert.deepEqual(await Promise.all([writer('a'), writer('b'), writer('c')]), ['a', 'b', 'c'])
    assert.deepEqual(log, ['a reads', 'a writes', 'b reads', 'b writes', 'c reads', 'c writes'])
})

test('different chapters do not wait for each other', async () => {
    const log: string[] = []
    let releaseFirst!: () => void
    const first = withChapterWriteLock('c1', () => new Promise<void>((resolve) => { releaseFirst = resolve }))
    await withChapterWriteLock('c2', async () => { log.push('c2 written') })
    assert.deepEqual(log, ['c2 written'])
    releaseFirst()
    await first
})

test('a writer that fails lets the next one in', async () => {
    await assert.rejects(withChapterWriteLock('c1', async () => { throw new Error('boom') }), /boom/)
    assert.equal(await withChapterWriteLock('c1', async () => 'next'), 'next')
})

test('the lock can be taken again inside itself', async () => {
    const result = await withChapterWriteLock('c1', () => withChapterWriteLock('c1', async () => 'inner'))
    assert.equal(result, 'inner')
})
