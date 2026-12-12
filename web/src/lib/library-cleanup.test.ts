import assert from 'node:assert/strict'
import test from 'node:test'

import { findLibraryCleanupItems, getLibraryCleanupReason, isLibraryKind, toLibraryNameKey } from './library-cleanup'

const official = new Set(['story writer', 'scene beats'].map(toLibraryNameKey))

test('an item that never came from a preset is custom', () => {
    assert.equal(getLibraryCleanupReason({ name: 'Story Writer', sourcePresetId: null }, official), 'custom')
    assert.equal(getLibraryCleanupReason({ name: 'My own prompt', sourcePresetId: null }, official), 'custom')
})

test('a clone whose name an official preset still ships stays', () => {
    assert.equal(getLibraryCleanupReason({ name: 'Story Writer', sourcePresetId: 'preset-writer' }, official), null)
})

test('a clone stays when its own preset is gone but another preset ships the same name', () => {
    // Shared components carry the id of whichever preset wrote them last.
    assert.equal(getLibraryCleanupReason({ name: 'Scene Beats', sourcePresetId: 'retired-preset' }, official), null)
})

test('a clone whose name is no longer shipped is legacy', () => {
    // Its preset was retired.
    assert.equal(getLibraryCleanupReason({ name: 'Old Outliner', sourcePresetId: 'retired-preset' }, official), 'legacy')
    // Its preset still exists but renamed the item.
    assert.equal(getLibraryCleanupReason({ name: 'Story Writer v1', sourcePresetId: 'preset-writer' }, official), 'legacy')
})

test('names match ignoring case and surrounding whitespace', () => {
    const items = [
        { id: 'a', name: '  STORY writer ', sourcePresetId: 'p' },
        { id: 'b', name: 'scene beats', sourcePresetId: 'p' },
    ]
    assert.deepEqual(findLibraryCleanupItems(items, ['Story Writer', '  Scene Beats  ']), [])
})

test('a clone with a null or empty name is legacy', () => {
    assert.equal(getLibraryCleanupReason({ name: null, sourcePresetId: 'p' }, official), 'legacy')
    assert.equal(getLibraryCleanupReason({ name: '   ', sourcePresetId: 'p' }, official), 'legacy')
    // An empty official name does not make empty item names official.
    const found = findLibraryCleanupItems([{ id: 'a', name: '', sourcePresetId: 'p' }], ['', '  '])
    assert.deepEqual(found.map(({ reason }) => reason), ['legacy'])
})

test('findLibraryCleanupItems keeps the input order and gives each reason', () => {
    const items = [
        { id: 'c', name: 'Mine', sourcePresetId: null },
        { id: 'k', name: 'Story Writer', sourcePresetId: 'p' },
        { id: 'l', name: 'Gone', sourcePresetId: 'p' },
        { id: 'a', name: 'Story Writer', sourcePresetId: null },
    ]
    const found = findLibraryCleanupItems(items, ['Story Writer'])
    assert.deepEqual(
        found.map(({ item, reason }) => [item.id, reason]),
        [['c', 'custom'], ['l', 'legacy'], ['a', 'custom']]
    )
    assert.equal(found[0].item, items[0])
})

test('isLibraryKind accepts only the three libraries', () => {
    for (const kind of ['prompts', 'skills', 'agents']) assert.equal(isLibraryKind(kind), true)
    for (const value of ['prompt', 'Prompts', '', null, undefined, 1, {}]) assert.equal(isLibraryKind(value), false)
})
