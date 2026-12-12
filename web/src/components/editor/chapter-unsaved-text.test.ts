import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { describe, test } from 'node:test'
import { createChapterUnsavedText, type UnsavedChapterText } from './chapter-unsaved-text'

const cjsRequire = createRequire(import.meta.url)
const { mergeChapterContent } = cjsRequire('../../lib/server/manuscript-edit.cjs') as {
    mergeChapterContent: (base: string, mine: string, theirs: string) => { html: string; dropped: unknown[] }
}

const p = (...texts: string[]) => texts.map((text) => `<p>${text}</p>`).join('')

/**
 * What a content save stores (updateChapterContentWithStats): the author's text, merged by block
 * into the stored text when that changed since the base. `dropped` lists the changes from elsewhere
 * that lost to the author's, which the editor reports as "changed elsewhere".
 */
function store(stored: string, save: UnsavedChapterText) {
    if (stored !== save.base && stored !== save.content) return mergeChapterContent(save.base, save.content, stored)
    return { html: save.content, dropped: [] }
}

/** One chapter: its stored text, and an editor's unsaved text over it. */
function createChapter(initial: string) {
    let stored = initial
    const text = createChapterUnsavedText(initial)
    const send = () => {
        const sent = text.current
        assert.ok(sent, 'nothing to save')
        const result = store(stored, sent)
        stored = result.html
        return { dropped: result.dropped, answer: () => text.saved(sent.content) }
    }
    return {
        text,
        get stored() {
            return stored
        },
        /** Something else (Agent) writes to the chapter. */
        writeElsewhere(html: string) {
            stored = html
        },
        /** A save whose answer comes back before anything else happens. */
        save() {
            const sending = send()
            sending.answer()
            return sending.dropped
        },
        send,
    }
}

describe('the base of an edit made right after a save', () => {
    test('a paragraph written on after the autosave is stored once', () => {
        const chapter = createChapter(p('旧文'))
        chapter.text.edited(p('旧文', '新段'))
        chapter.save()
        // Typing resumes before the page has taken in the saved text.
        chapter.text.edited(p('旧文', '新段写下去'))
        chapter.save()

        assert.equal(chapter.stored, p('旧文', '新段写下去'))
    })

    test('typing on in the same paragraph is not taken for a change made elsewhere', () => {
        const chapter = createChapter(p('一', '二'))
        chapter.text.edited(p('一', '二改'))
        chapter.save()
        chapter.text.edited(p('一', '二改了又改'))
        const dropped = chapter.save()

        assert.deepEqual(dropped, [])
        assert.equal(chapter.stored, p('一', '二改了又改'))
    })

    test('a change the server merged into the save survives typing that comes before the editor shows it', () => {
        const chapter = createChapter(p('一', '二'))
        chapter.text.edited(p('一', '二改'))
        chapter.writeElsewhere(p('Agent 改的一', '二'))
        chapter.save()
        assert.equal(chapter.stored, p('Agent 改的一', '二改'))

        // The editor still holds what it sent.
        chapter.text.edited(p('一', '二改了又改'))
        const dropped = chapter.save()

        assert.deepEqual(dropped, [])
        assert.equal(chapter.stored, p('Agent 改的一', '二改了又改'))
    })

    test('once the editor shows the merged text, edits start from it', () => {
        const chapter = createChapter(p('一', '二'))
        chapter.text.edited(p('一', '二改'))
        chapter.writeElsewhere(p('Agent 改的一', '二'))
        chapter.save()
        chapter.text.synced(chapter.stored)

        // The author removes the paragraph Agent rewrote, on purpose.
        chapter.text.edited(p('二改'))
        const dropped = chapter.save()

        assert.deepEqual(dropped, [])
        assert.equal(chapter.stored, p('二改'))
    })

    test('text typed while a save is on its way stays unsaved, on top of what was sent', () => {
        const chapter = createChapter(p('一'))
        chapter.text.edited(p('一', '二'))
        const sending = chapter.send()
        chapter.text.edited(p('一', '二三'))
        assert.equal(sending.answer(), true)

        assert.deepEqual(chapter.text.current, { content: p('一', '二三'), base: p('一', '二') })
        chapter.save()
        assert.equal(chapter.stored, p('一', '二三'))
        assert.equal(chapter.text.current, null)
    })
})

describe('the base of an edit after the chapter changed elsewhere', () => {
    test('a change the editor was brought in line with is not stored twice', () => {
        const chapter = createChapter(p('一'))
        chapter.writeElsewhere(p('一', 'Agent 新段'))
        chapter.text.synced(chapter.stored)
        chapter.text.edited(p('一', 'Agent 新段', '作者新段'))
        const dropped = chapter.save()

        assert.deepEqual(dropped, [])
        assert.equal(chapter.stored, p('一', 'Agent 新段', '作者新段'))
    })

    test('while text is unsaved the editor keeps it, and the save merges the change in', () => {
        const chapter = createChapter(p('一'))
        chapter.text.edited(p('一', '作者新段'))
        chapter.writeElsewhere(p('一', 'Agent 新段'))
        chapter.text.synced(chapter.stored)
        chapter.save()

        assert.equal(chapter.stored, p('一', '作者新段', 'Agent 新段'))
    })
})
