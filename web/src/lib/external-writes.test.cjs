/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createJiti } = require('jiti')

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '..') } })
const { externalWorkspaceApi } = jiti('./api.ts')
const { watchExternalWrites } = jiti('./external-writes.ts')
const { NOVEL_REFRESH_REQUESTED_EVENT } = jiti('./novel-refresh-events.ts')

const settle = () => new Promise((resolve) => setImmediate(resolve))

/** An open editor: `answers.next` is what the server says, a number, null or an error. */
function setup(t) {
    t.mock.timers.enable({ apis: ['setInterval'] })
    const page = Object.assign(new EventTarget(), { setInterval, clearInterval })
    const dom = Object.assign(new EventTarget(), { visibilityState: 'visible' })
    Object.assign(globalThis, { window: page, document: dom })
    const answers = { next: 0, asked: 0 }
    t.mock.method(externalWorkspaceApi, 'countWrites', async (novelId) => {
        assert.equal(novelId, 'novel')
        answers.asked += 1
        const answer = await answers.next
        if (answer instanceof Error) throw answer
        return answer
    })
    const refreshed = []
    page.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, (event) => refreshed.push(event.detail.novelId))
    return {
        answers,
        refreshed,
        page,
        dom,
        wait: async (seconds) => { for (let i = 0; i < seconds; i += 3) { t.mock.timers.tick(3000); await settle() } },
        show: async (state) => { dom.visibilityState = state; dom.dispatchEvent(new Event('visibilitychange')); await settle() },
    }
}

test('an open editor loads again when an agent outside has written, once for each new number', async (t) => {
    const f = setup(t)
    f.answers.next = 4
    const stop = watchExternalWrites('novel')
    await settle()
    await f.wait(6)
    assert.deepEqual([f.answers.asked, f.refreshed.length], [3, 0], 'what was there on opening is loaded already')
    f.answers.next = 7
    await f.wait(9)
    assert.deepEqual(f.refreshed, ['novel'])
    f.answers.next = 1
    await f.wait(3)
    assert.equal(f.refreshed.length, 2, 'a workspace made anew counts from the start')

    stop()
    f.answers.next = 9
    await f.wait(6)
    f.page.dispatchEvent(new Event('focus'))
    await settle()
    assert.deepEqual([f.answers.asked, f.refreshed.length], [7, 2])
})

test('a page nobody sees does not ask, and catches up when it is seen again', async (t) => {
    const f = setup(t)
    t.after(watchExternalWrites('novel'))
    await settle()
    await f.show('hidden')
    f.answers.next = 1
    await f.wait(30)
    assert.deepEqual([f.answers.asked, f.refreshed.length], [1, 0])
    await f.show('visible')
    assert.deepEqual([f.answers.asked, f.refreshed.length], [2, 1])
})

test('without a workspace it asks only on coming back to the page', async (t) => {
    const f = setup(t)
    f.answers.next = null
    t.after(watchExternalWrites('novel'))
    await settle()
    await f.wait(30)
    assert.equal(f.answers.asked, 1)
    f.answers.next = 2
    f.page.dispatchEvent(new Event('focus'))
    await settle()
    assert.deepEqual([f.answers.asked, f.refreshed.length], [2, 1])
    await f.wait(3)
    assert.equal(f.answers.asked, 3)
})

test('a failed answer and a slow one lose nothing', async (t) => {
    const f = setup(t)
    t.after(watchExternalWrites('novel'))
    await settle()
    f.answers.next = new Error('ONW is starting')
    await f.wait(6)
    assert.deepEqual([f.answers.asked, f.refreshed.length], [3, 0])
    let answer
    f.answers.next = new Promise((resolve) => { answer = resolve })
    await f.wait(9)
    assert.equal(f.answers.asked, 4, 'one question at a time')
    answer(1)
    await settle()
    assert.deepEqual(f.refreshed, ['novel'])
})
