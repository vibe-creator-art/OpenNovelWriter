import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import { getSchema } from '@tiptap/core'
import { history, redo, undo } from '@tiptap/pm/history'
import { EditorState, Plugin, PluginKey, TextSelection, type Command } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { withoutHistory } from './without-history'

const schema = getSchema([StarterKit])
const note = (name: string) => ['一', '二', '三'].map((number) => schema.node('paragraph', null, schema.text(name + number)))
const editsKey = new PluginKey<number>('edits')
const countEdits = new Plugin({ key: editsKey, state: { init: () => 0, apply: (tr, count: number) => count + tr.steps.length } })

let state: EditorState
const lines = () => state.doc.content.content.map((block) => block.textContent)
const run = (command: Command) => command(state, (tr) => { state = state.apply(tr) })
const deleteRange = (from: number, to: number) => { state = state.apply(state.tr.delete(from, to)) }
/** As the note editor loads one: kept out of the history. */
const open = (name: string) => { state = state.apply(state.tr.replaceWith(0, state.doc.content.size, note(name)).setMeta('addToHistory', false)) }

beforeEach(() => {
    state = EditorState.create({ doc: schema.node('doc', null, note('甲')), plugins: [countEdits, history()] })
})

const end = 12
for (const [part, from, to, lost] of [
    ['all of it', 0, end, ['甲一', '甲二', '甲三']],
    ['its first paragraph', 0, 4, ['甲一']],
    ['its last paragraph', end - 4, end, ['甲三']],
] as const) {
    describe(`the note before lost ${part}`, () => {
        beforeEach(() => {
            deleteRange(from, to)
            open('乙')
        })

        test('Undo leaves the open note alone', () => {
            state = withoutHistory(state)
            assert.equal(run(undo), false)
            assert.equal(run(redo), false)
            assert.deepEqual(lines(), ['乙一', '乙二', '乙三'])
        })

        test('with the history it brings that back, into the open note', () => {
            run(undo)
            assert.deepEqual(lines().filter((line) => line.startsWith('甲')), lost)
        })
    })
}

test('what is written afterwards can be undone and redone', () => {
    state = withoutHistory(state)
    state = state.apply(state.tr.insertText('，新写的', end - 1))
    assert.equal(run(undo), true)
    assert.deepEqual(lines(), ['甲一', '甲二', '甲三'])
    assert.equal(run(redo), true)
    assert.deepEqual(lines(), ['甲一', '甲二', '甲三，新写的'])
})

test('the text, the caret and the other plugins stay as they are', () => {
    deleteRange(0, 4)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)))
    const next = withoutHistory(state)
    assert.equal(next.doc, state.doc)
    assert.ok(next.selection.eq(state.selection))
    assert.deepEqual(next.plugins, state.plugins)
    assert.equal(editsKey.getState(next), 1)
})
