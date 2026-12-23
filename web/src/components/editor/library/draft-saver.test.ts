import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { describe, test } from 'node:test'
import { closingSave, createDraftSaver } from './draft-saver'

const PAUSE = 20

/** An editor with one text, and a server that answers each save when the test says so. */
function createEditor() {
    let draft = ''
    let stored = ''
    const sent: string[] = []
    const answers: Array<(saved: boolean) => void> = []
    const read: string[] = []

    const saver = createDraftSaver(() => {
        if (draft === stored) return null
        const text = draft
        sent.push(text)
        return new Promise<boolean>((resolve) => answers.push(resolve)).then((saved) => {
            if (saved) stored = text
            return saved
        })
    })

    return {
        saver,
        sent,
        /** What each reading found. */
        read,
        reload() {
            let answer = () => {}
            const answered = new Promise<void>((resolve) => { answer = resolve })
            void saver.reload(async () => {
                read.push(stored)
                await answered
            })
            return { answer }
        },
        get stored() {
            return stored
        },
        type(text: string) {
            draft = text
            saver.schedule(PAUSE)
        },
        /** The server answers the save it got first. */
        async answer(saved = true) {
            const resolve = answers.shift()
            assert.ok(resolve, 'no save is waiting for an answer')
            resolve(saved)
            await wait(0)
        },
    }
}

/** Whether a promise is done yet, without waiting for it. */
async function isSettled(promise: Promise<unknown>) {
    const pending = Symbol('pending')
    await wait(0)
    return (await Promise.race([promise, Promise.resolve(pending)])) !== pending
}

describe('saving after a pause', () => {
    test('typing on puts the save off, and the last text is what is sent', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE / 2)
        editor.type('春天')
        await wait(PAUSE / 2)
        assert.deepEqual(editor.sent, [])
        await wait(PAUSE)
        assert.deepEqual(editor.sent, ['春天'])
    })

    test('a pause that ends while a save is running waits for it', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE * 2)
        editor.type('春天')
        await wait(PAUSE * 2)
        assert.deepEqual(editor.sent, ['春'])
        await editor.answer()
        assert.deepEqual(editor.sent, ['春', '春天'])
        await editor.answer()
        assert.equal(editor.stored, '春天')
    })

    test('a save that failed is not sent again by itself', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE * 2)
        await editor.answer(false)
        await wait(PAUSE * 2)
        assert.deepEqual(editor.sent, ['春'])
    })

    test('cancel drops the save that waits for the pause, and the one that waits for another save', async () => {
        const editor = createEditor()
        editor.type('春')
        editor.saver.cancel()
        await wait(PAUSE * 2)
        assert.deepEqual(editor.sent, [])

        editor.type('春天')
        await wait(PAUSE * 2)
        editor.type('春天到了')
        await wait(PAUSE * 2)
        editor.saver.cancel()
        await editor.answer()
        assert.deepEqual(editor.sent, ['春天'])
    })
})

describe('leaving an item', () => {
    test('what was just typed is sent at once, and only once', async () => {
        const editor = createEditor()
        editor.type('春')
        const leaving = editor.saver.flush()
        assert.deepEqual(editor.sent, ['春'])
        assert.equal(await isSettled(leaving), false)
        await editor.answer()
        assert.equal(await leaving, true)
        await wait(PAUSE * 2)
        assert.deepEqual(editor.sent, ['春'])
    })

    test('nothing is sent when nothing was typed', async () => {
        const editor = createEditor()
        assert.equal(await editor.saver.flush(), true)
        assert.deepEqual(editor.sent, [])
    })

    test('a save already running is waited for, then what was typed since is sent', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE * 2)
        editor.type('春天')
        const leaving = editor.saver.flush()
        await editor.answer()
        assert.deepEqual(editor.sent, ['春', '春天'])
        assert.equal(await isSettled(leaving), false)
        await editor.answer()
        assert.equal(await leaving, true)
        assert.equal(editor.stored, '春天')
    })

    test('what is typed while leaving is saved too', async () => {
        const editor = createEditor()
        editor.type('春')
        const leaving = editor.saver.flush()
        editor.type('春天')
        await editor.answer()
        await editor.answer()
        assert.equal(await leaving, true)
        assert.equal(editor.stored, '春天')
    })

    test('a failed save says so, and leaving again tries again', async () => {
        const editor = createEditor()
        editor.type('春')
        const leaving = editor.saver.flush()
        await editor.answer(false)
        assert.equal(await leaving, false)

        const again = editor.saver.flush()
        await editor.answer()
        assert.equal(await again, true)
        assert.equal(editor.stored, '春')
    })

    test('two ways out at once share one save', async () => {
        const editor = createEditor()
        editor.type('春')
        const both = Promise.all([editor.saver.flush(), editor.saver.flush()])
        await editor.answer()
        assert.deepEqual(await both, [true, true])
        assert.deepEqual(editor.sent, ['春'])
    })
})

describe('reading what is saved anew', () => {
    test('waits for the save that is running, and the next save waits for it', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE * 2)
        const reading = editor.reload()
        await wait(0)
        assert.deepEqual(editor.read, [])
        await editor.answer()
        assert.deepEqual(editor.read, ['春'])

        editor.type('春天')
        await wait(PAUSE * 2)
        assert.deepEqual(editor.sent, ['春'])
        reading.answer()
        await wait(0)
        assert.deepEqual(editor.sent, ['春', '春天'])
    })

    test('does not put off the save of what was typed', async () => {
        const editor = createEditor()
        editor.type('春')
        await wait(PAUSE / 2)
        editor.reload().answer()
        await wait(PAUSE)
        assert.deepEqual(editor.sent, ['春'])
    })

    test('leaving waits for it, then saves what was typed', async () => {
        const editor = createEditor()
        editor.type('春')
        const reading = editor.reload()
        const leaving = editor.saver.flush()
        await wait(0)
        assert.deepEqual(editor.sent, [])
        reading.answer()
        await wait(0)
        assert.deepEqual(editor.sent, ['春'])
        await editor.answer()
        assert.equal(await leaving, true)
    })

    test('one asked for during another comes after it', async () => {
        const editor = createEditor()
        const first = editor.reload()
        const second = editor.reload()
        await wait(0)
        assert.equal(editor.read.length, 1)
        first.answer()
        await wait(0)
        assert.equal(editor.read.length, 2)
        second.answer()
        assert.equal(await editor.saver.flush(), true)
    })
})

describe('closing a library', () => {
    test('what was just typed is sent, and opening the library again waits for it', async () => {
        const editor = createEditor()
        editor.type('春')
        editor.saver.close()
        assert.deepEqual(editor.sent, ['春'])
        assert.equal(await isSettled(closingSave()), false)
        await editor.answer()
        await closingSave()
        assert.equal(editor.stored, '春')
    })

    test('several libraries can be closing, and a failed save holds nothing up', async () => {
        const first = createEditor()
        const second = createEditor()
        first.type('春')
        second.type('秋')
        first.saver.close()
        second.saver.close()
        await second.answer()
        assert.equal(await isSettled(closingSave()), false)
        await first.answer(false)
        await closingSave()
        assert.equal(second.stored, '秋')
    })

    test('nothing is waited for when nothing was typed', async () => {
        const editor = createEditor()
        editor.saver.close()
        assert.equal(await isSettled(closingSave()), true)
    })
})
