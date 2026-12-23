import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { parseHTML } from 'linkedom'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { keepAtTop } from './keep-at-top'

// ProseMirror's own view, on a page laid out by hand: every block is 30 pixels high, and the box they
// scroll in begins at the window's top. Like Safari, linkedom does not know `overflow-anchor`.

const BLOCK_HEIGHT = 30
const globals = globalThis as unknown as Record<string, unknown>

const schema = getSchema([StarterKit])
const heading = (text: string) => schema.node('heading', { level: 1 }, schema.text(text))
const paragraph = (text: string) => schema.node('paragraph', null, text ? schema.text(text) : [])

let box: HTMLElement
let view: EditorView

beforeEach(() => {
    const { document, window } = parseHTML('<html><body><div></div></body></html>')
    Object.assign(globals, { document, window, innerHeight: 300 })
    box = document.querySelector('div') as unknown as HTMLElement
    view = new EditorView(box, { state: EditorState.create({ schema }) })

    const rectOf = (top: number, height: number) => ({ left: 0, right: 100, top, bottom: top + height }) as DOMRect
    const blocks = () => Array.from(view.dom.children)
    // A block that is no longer in the page measures nothing, as in a browser.
    const measure = (block: Element) => {
        const index = blocks().indexOf(block)
        return index < 0 ? rectOf(0, 0) : rectOf(index * BLOCK_HEIGHT - box.scrollTop, BLOCK_HEIGHT)
    }
    box.scrollTop = 0
    view.dom.getBoundingClientRect = () => rectOf(-box.scrollTop, blocks().length * BLOCK_HEIGHT)
    Object.assign(document, {
        getSelection: () => null,
        elementFromPoint: (_x: number, y: number) => {
            const block = blocks()[Math.floor((y + box.scrollTop) / BLOCK_HEIGHT)]
            if (block) block.getBoundingClientRect = () => measure(block)
            return block ?? null
        },
    })
})

afterEach(() => {
    view.destroy()
    for (const name of ['document', 'window', 'innerHeight']) delete globals[name]
})

const load = (...blocks: ReturnType<typeof paragraph>[]) => {
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, blocks))
}
const note = [heading('标题'), ...Array.from({ length: 20 }, (_, index) => paragraph(`第 ${index + 1} 段`))]

test('a note loaded into an empty editor opens at its top', () => {
    keepAtTop(view.dom, () => load(...note))
    assert.equal(view.dom.children.length, note.length)
    assert.equal(box.scrollTop, 0)
})

test('without it, ProseMirror scrolls past the title', () => {
    // Fails once ProseMirror leaves the top alone. Then keepAtTop has done its work and can go.
    load(...note)
    assert.equal(box.scrollTop, BLOCK_HEIGHT)
})

test('what is being read further down stays in its place', () => {
    load(...note)
    box.scrollTop = 10 * BLOCK_HEIGHT
    keepAtTop(view.dom, () => view.dispatch(view.state.tr.insert(0, heading('别处写的'))))
    assert.equal(box.scrollTop, 11 * BLOCK_HEIGHT)
})

test('a page pulled down past its top comes back to it', () => {
    box.scrollTop = -20
    keepAtTop(view.dom, () => load(...note))
    assert.ok(box.scrollTop <= 0)
})
