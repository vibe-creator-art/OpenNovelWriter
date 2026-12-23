import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Editor } from '@tiptap/core'
import { parseHTML } from 'linkedom'
import { NextIntlClientProvider } from 'next-intl'
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { NoteEditor } from './note-editor'

// One editor that is handed one note after another, as on the Agents and Skills pages. No note's text may
// get into another one by way of Undo.

const globals = globalThis as unknown as Record<string, unknown>
const FIRST = '# 甲\n\n甲的正文。'
const SECOND = '# 乙\n\n乙的正文。'

let page: Document
let root: Root
/** What the page holds, and would save. */
let note: { key: number; text: string }
let setNote: (next: { key: number; text: string }) => void

function Page() {
    const [current, setCurrent] = useState({ key: 1, text: FIRST })
    useEffect(() => {
        note = current
        setNote = setCurrent
    }, [current])
    return (
        <NextIntlClientProvider locale="en" messages={{}} timeZone="UTC" onError={() => {}} getMessageFallback={({ key }) => key}>
            <NoteEditor noteKey={current.key} value={current.text} onChange={(text) => setCurrent({ key: current.key, text })} />
        </NextIntlClientProvider>
    )
}

beforeEach(async () => {
    const parsed = parseHTML('<html><body><main></main></body></html>')
    page = Object.assign(parsed.document as unknown as Document, { getSelection: () => null })
    // ProseMirror would take its own changes to this page, which it hears of too late, for the author's.
    const window = new Proxy(parsed.window as unknown as Record<PropertyKey, unknown>, {
        get: (target, name) => (name === 'MutationObserver' ? undefined : target[name]),
    })
    Object.assign(globals, {
        document: page,
        window,
        innerHeight: 300,
        requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
        cancelAnimationFrame: clearTimeout,
        IS_REACT_ACT_ENVIRONMENT: true,
    })
    root = createRoot(page.querySelector('main')!)
    await act(async () => root.render(<Page />))
})

afterEach(async () => {
    await act(async () => root.unmount())
    // Tiptap takes its editor down a moment later.
    await new Promise((resolve) => setTimeout(resolve, 10))
    for (const name of ['document', 'window', 'innerHeight', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
})

const editor = () => (page.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor
const shown = () => editor().state.doc.content.content.map((block) => block.textContent)
const open = (text: string) => act(async () => setNote({ key: note.key + 1, text }))
const edit = (change: (current: Editor) => void) => act(async () => change(editor()))
const undoAll = () => edit((current) => { while (current.commands.undo()); })
const toggleSource = () => act(async () => {
    page.querySelector('button[aria-label="sourceMode"]')!.dispatchEvent(new page.defaultView!.Event('click', { bubbles: true }))
})
/** What typing in the source comes to: the page has other text for the same note. */
const writeInSource = (text: string) => act(async () => setNote({ key: note.key, text }))

test('a note opened in the source view keeps its text', async () => {
    await toggleSource()
    await open(SECOND)
    await toggleSource()
    await undoAll()
    assert.deepEqual(shown(), ['乙', '乙的正文。'])
    assert.equal(note.text, SECOND)
})

test('what was written in its source can be undone', async () => {
    await toggleSource()
    await open(SECOND)
    await writeInSource(`${SECOND}\n\n源码里写的。`)
    await toggleSource()
    assert.deepEqual(shown(), ['乙', '乙的正文。', '源码里写的。'])
    await undoAll()
    assert.deepEqual(shown(), ['乙', '乙的正文。'])
    assert.equal(note.text, SECOND)
})

test('a note opened after all text of another was deleted keeps its text', async () => {
    await edit((current) => current.view.dispatch(current.state.tr.delete(0, current.state.doc.content.size)))
    assert.equal(note.text, '')
    await open(SECOND)
    await undoAll()
    assert.deepEqual(shown(), ['乙', '乙的正文。'])
    assert.equal(note.text, SECOND)
})

test('a note that reads like the one before is still another note', async () => {
    await edit((current) => current.view.dispatch(current.state.tr.insertText('，接着写', current.state.doc.content.size - 2)))
    const { text } = note
    assert.notEqual(text, FIRST)
    await open(text)
    await undoAll()
    assert.equal(note.text, text)
})
