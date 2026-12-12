import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'

import { bookGeometry, useNovelBookStore, type CoverPlace, type NovelBookCover } from './novel-book'

const novel: NovelBookCover = {
    novelId: 'novel-1',
    title: 'Title',
    category: null,
    coverImage: null,
    coverCrop: null,
}

const place: CoverPlace = {
    box: { left: 100, top: 200, width: 200, height: 320 },
    viewport: { width: 1280, height: 800 },
}

function assertClose(actual: number, expected: number) {
    assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`)
}

describe('bookGeometry', () => {
    test('ties the lifted book to its place on the shelf and to the whole window', () => {
        const geometry = bookGeometry(place)

        // 64% of the window's height, at the cover's own proportions.
        assertClose(geometry.height, 512)
        assertClose(geometry.width, 320)
        // The card's centre (200, 360) measured from the window's centre (640, 400).
        assertClose(geometry.shelfX, -440)
        assertClose(geometry.shelfY, -40)
        assertClose(geometry.shelfScale, 200 / 320)
        assert.ok(geometry.width * geometry.fillScale > 1280)
        assert.ok(geometry.height * geometry.fillScale > 800)
    })

    test('a narrow window limits the book by its width', () => {
        const geometry = bookGeometry({
            box: { left: 16, top: 120, width: 160, height: 256 },
            viewport: { width: 390, height: 844 },
        })

        assertClose(geometry.width, 390 * 0.7)
        assertClose(geometry.height, (390 * 0.7 * 256) / 160)
        assert.ok(geometry.width * geometry.fillScale > 390)
        assert.ok(geometry.height * geometry.fillScale > 844)
    })
})

describe('useNovelBookStore', () => {
    const store = () => useNovelBookStore.getState()

    beforeEach(() => store().finish())

    test('only the editor of the novel being opened marks it ready', () => {
        store().startOpening(novel, place)
        store().markEditorReady('another-novel')
        assert.deepEqual(store().transition, { kind: 'opening', novel, from: place, editorReady: false })

        store().markEditorReady('novel-1')
        assert.deepEqual(store().transition, { kind: 'opening', novel, from: place, editorReady: true })
    })

    test('opening again starts over as not ready', () => {
        store().startOpening(novel, place)
        store().markEditorReady('novel-1')
        store().startOpening(novel, place)

        assert.deepEqual(store().transition, { kind: 'opening', novel, from: place, editorReady: false })
    })

    test('a closing book lands where the bookshelf found its card', () => {
        store().startClosing(novel)
        assert.deepEqual(store().transition, { kind: 'closing', novel, landing: null })

        store().setLanding('another-novel', place)
        assert.deepEqual(store().transition, { kind: 'closing', novel, landing: null })

        store().setLanding('novel-1', place)
        assert.deepEqual(store().transition, { kind: 'closing', novel, landing: place })
    })

    test('a closing book can be told the bookshelf has no card for it', () => {
        store().startClosing(novel)
        store().setLanding('novel-1', 'none')

        assert.deepEqual(store().transition, { kind: 'closing', novel, landing: 'none' })
    })

    test('signals for the other direction, or with nothing going on, are dropped', () => {
        store().markEditorReady('novel-1')
        store().setLanding('novel-1', place)
        assert.equal(store().transition, null)

        store().startOpening(novel, place)
        store().setLanding('novel-1', 'none')
        assert.deepEqual(store().transition, { kind: 'opening', novel, from: place, editorReady: false })

        store().startClosing(novel)
        store().markEditorReady('novel-1')
        assert.deepEqual(store().transition, { kind: 'closing', novel, landing: null })
    })
})
