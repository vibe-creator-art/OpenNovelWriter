import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { parseHTML } from 'linkedom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useStartAtTop } from './use-start-at-top'

const globals = globalThis as unknown as Record<string, unknown>

let root: Root
let box: HTMLElement
let field: HTMLTextAreaElement

function Shown({ itemKey, hidden }: { itemKey: number; hidden: boolean }) {
    const ref = useStartAtTop<HTMLDivElement>(itemKey, hidden)
    return (
        <div ref={ref} className={hidden ? 'hidden' : ''}>
            <textarea />
        </div>
    )
}

const show = (itemKey: number, hidden = false) => act(() => root.render(<Shown itemKey={itemKey} hidden={hidden} />))
const scrollTo = (top: number) => {
    box.scrollTop = top
    field.scrollTop = top
}
const tops = () => [box.scrollTop, field.scrollTop]

beforeEach(() => {
    const { document, window } = parseHTML('<html><body><main></main></body></html>')
    Object.assign(globals, { document, window, IS_REACT_ACT_ENVIRONMENT: true })
    root = createRoot(document.querySelector('main') as unknown as HTMLElement)
    show(1)
    box = document.querySelector('div') as unknown as HTMLElement
    field = document.querySelector('textarea') as unknown as HTMLTextAreaElement

    // linkedom lays nothing out. As in a browser, what is hidden cannot be scrolled and keeps its place.
    for (const element of [box, field]) {
        let top = 0
        Object.defineProperty(element, 'scrollTop', {
            get: () => top,
            set: (next: number) => {
                if (!box.classList.contains('hidden')) top = next
            },
        })
    }
})

afterEach(() => {
    act(() => root.unmount())
    for (const name of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
})

test('another item starts at its top, and so do the text fields in it', () => {
    scrollTo(500)
    show(2)
    assert.deepEqual(tops(), [0, 0])
})

test('the same item stays where it is being read', () => {
    scrollTo(500)
    show(1)
    assert.deepEqual(tops(), [500, 500])
})

test('hidden and shown again, the same item is where it was', () => {
    scrollTo(500)
    show(1, true)
    show(1)
    assert.deepEqual(tops(), [500, 500])
})

test('an item that came while the box was hidden starts at its top once it is shown', () => {
    scrollTo(500)
    show(1, true)
    show(2, true)
    assert.deepEqual(tops(), [500, 500], 'a hidden box cannot be scrolled')
    show(2)
    assert.deepEqual(tops(), [0, 0])
    scrollTo(300)
    show(2)
    assert.deepEqual(tops(), [300, 300], 'and only once')
})
