import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { parseHTML } from 'linkedom'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useItemKey } from './use-item-key'

const globals = globalThis as unknown as Record<string, unknown>

let root: Root
let library: ReturnType<typeof useItemKey>

function Library() {
    const current = useItemKey()
    useEffect(() => {
        library = current
    })
    return null
}

const keyAfter = (change: () => void) => {
    act(change)
    return library.itemKey
}

beforeEach(() => {
    const { document, window } = parseHTML('<html><body><main></main></body></html>')
    Object.assign(globals, { document, window, IS_REACT_ACT_ENVIRONMENT: true })
    root = createRoot(document.querySelector('main') as unknown as HTMLElement)
    act(() => root.render(<Library />))
})

afterEach(() => {
    act(() => root.unmount())
    for (const name of ['document', 'window', 'IS_REACT_ACT_ENVIRONMENT']) delete globals[name]
})

test('every other item has another key, and so has one that is opened again', () => {
    const first = keyAfter(() => library.showItem('甲'))
    const second = keyAfter(() => library.showItem('乙'))
    const again = keyAfter(() => library.showItem('甲'))
    assert.equal(new Set([first, second, again]).size, 3)
})

test('a copy just made keeps the key of the item it was made of', () => {
    const first = keyAfter(() => library.showItem('甲'))
    keyAfter(() => library.expectCopy('甲 1'))
    assert.equal(keyAfter(() => library.showItem('甲 1')), first)

    const back = keyAfter(() => library.showItem('甲'))
    assert.notEqual(back, first)
    assert.notEqual(keyAfter(() => library.showItem('甲 1')), back, 'later it is an item like any other')
})

test('a copy that was not opened is forgotten with the next item', () => {
    keyAfter(() => library.showItem('甲'))
    keyAfter(() => library.expectCopy('甲 1'))
    const next = keyAfter(() => library.showItem('乙'))
    assert.notEqual(keyAfter(() => library.showItem('甲 1')), next)
})
