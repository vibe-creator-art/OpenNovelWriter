/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { getSchema } = require('@tiptap/core')
const { default: StarterKit } = require('@tiptap/starter-kit')
const { createJiti } = require('jiti')
const { history, undo, redo } = require('prosemirror-history')
const { schema } = require('prosemirror-schema-basic')
const { EditorState, TextSelection } = require('prosemirror-state')

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') } })
const { createExternalContentSync, createExternalNoteSync } = jiti('./external-content-sync.ts')

const doc = (...paragraphs) => schema.node('doc', null, paragraphs.map((text) => schema.node('paragraph', null, text ? [schema.text(text)] : [])))
const texts = (state) => state.doc.content.content.map((node) => node.textContent)

function createEditor(...paragraphs) {
    let state = EditorState.create({ schema, doc: doc(...paragraphs), plugins: [history()] })
    return {
        get state() { return state },
        dispatch: (tr) => { state = state.apply(tr) },
        type(text, pos) { state = state.apply(state.tr.insertText(text, pos)) },
        sync(...next) {
            const tr = createExternalContentSync(state, doc(...next))
            if (tr) state = state.apply(tr)
            return tr
        },
    }
}

test('an outside change replaces only the part that differs and leaves the cursor where it was', () => {
    const editor = createEditor('第一段', '第二段', '第三段')
    // Cursor at the end of the third paragraph.
    const cursor = editor.state.doc.content.size - 1
    editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, cursor)))

    const tr = editor.sync('第一段', 'Agent 改过的第二段', '第三段')

    assert.deepEqual(texts(editor.state), ['第一段', 'Agent 改过的第二段', '第三段'])
    assert.equal(tr.steps.length, 1)
    // Only paragraph 2's text was touched: "第二段" became "Agent 改过的第二段".
    assert.equal(tr.steps[0].from, 6)
    assert.equal(tr.steps[0].to, 6)
    assert.equal(editor.state.selection.from, editor.state.doc.content.size - 1)
    assert.equal(tr.getMeta('preventUpdate'), true)
})

test('undo takes back the author\'s typing and leaves the outside change in place', () => {
    const editor = createEditor('第一段', '第二段')
    editor.type('作者写的', editor.state.doc.content.size - 1)
    editor.sync('Agent 改过的第一段', '第二段作者写的')

    assert.equal(undo(editor.state, editor.dispatch), true)
    assert.deepEqual(texts(editor.state), ['Agent 改过的第一段', '第二段'])
    // Nothing of the outside change is left to undo.
    assert.equal(undo(editor.state, editor.dispatch), false)
    assert.equal(redo(editor.state, editor.dispatch), true)
    assert.deepEqual(texts(editor.state), ['Agent 改过的第一段', '第二段作者写的'])
})

test('an outside change alone cannot be undone from the editor', () => {
    const editor = createEditor('原文')
    editor.sync('原文', 'Agent 加的一段')

    assert.equal(undo(editor.state, editor.dispatch), false)
    assert.deepEqual(texts(editor.state), ['原文', 'Agent 加的一段'])
})

test('matching content needs no change, and repeated text is handled', () => {
    const editor = createEditor('啊啊', '二')
    assert.equal(editor.sync('啊啊', '二'), null)

    editor.sync('啊', '二')
    assert.deepEqual(texts(editor.state), ['啊', '二'])
    editor.sync('啊', '啊', '二')
    assert.deepEqual(texts(editor.state), ['啊', '啊', '二'])
    editor.sync('')
    assert.deepEqual(texts(editor.state), [''])
})

// Notes, which are kept as Markdown: empty blocks are never in what comes from outside.

const note = getSchema([StarterKit])
const paragraph = (text) => note.node('paragraph', null, text ? [note.text(text)] : [])
const list = (...items) => note.node('bulletList', null, items.map((text) => note.node('listItem', null, [paragraph(text)])))
const noteDoc = (...blocks) => note.node('doc', null, blocks.map((block) => (typeof block === 'string' ? paragraph(block) : block)))

/** The note after a value from outside, with `|` where the cursor is. It is at `cursor` before, counted from the end. */
function syncNote(before, cursor, after) {
    let state = EditorState.create({ doc: noteDoc(...before) })
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - cursor)))
    state = state.apply(createExternalNoteSync(state, noteDoc(...after)))
    const { from } = state.selection
    state = state.apply(state.tr.insertText('|', from))
    state.doc.check()
    return state.doc.toString().replace(/^doc\((.*)\)$/, '$1').replaceAll('paragraph', 'p').replaceAll('"', '')
}

test('the empty paragraph the author is in stays where it is in a note', () => {
    // At the end, with something changed before it, added in its place, or both.
    assert.equal(syncNote(['一', ''], 1, ['一，改了']), 'p(一，改了), p(|)')
    assert.equal(syncNote(['一', ''], 1, ['一', '二']), 'p(一), p(|), p(二)')
    assert.equal(syncNote(['一', ''], 1, ['零', '一', '二']), 'p(零), p(一), p(|), p(二)')
    // Between two paragraphs, of which the first, the second, or neither changes.
    assert.equal(syncNote(['一', '', '三'], 4, ['一，改了', '三']), 'p(一，改了), p(|), p(三)')
    assert.equal(syncNote(['一', '', '三'], 4, ['一', '三，改了']), 'p(一), p(|), p(三，改了)')
    assert.equal(syncNote(['一', '', '三'], 4, ['一', '三', '四']), 'p(一), p(|), p(三), p(四)')
})

test('an empty list item the author is in stays in its list, and goes with it', () => {
    assert.equal(syncNote([list('一', '')], 3, [list('一，改了')]), 'bulletList(listItem(p(一，改了)), listItem(p(|)))')
    assert.equal(syncNote([list('一', '')], 3, [list('一', '二')]), 'bulletList(listItem(p(一)), listItem(p(|)), listItem(p(二)))')
    assert.equal(syncNote(['一', list('')], 3, ['一，改了']), 'p(一，改了), bulletList(listItem(p(|)))')
    assert.equal(syncNote([list('一', '')], 3, ['没有列表了']), 'p(没有列表了|)')
})

test('other empty blocks of a note go, and a cursor in text stays in its text', () => {
    assert.equal(syncNote(['一', '', '三'], 1, ['一', '三', '四']), 'p(一), p(三|), p(四)')
    assert.equal(syncNote(['一', '二', '三'], 4, ['一，改了', '二', '三，改了', '四']), 'p(一，改了), p(二|), p(三，改了), p(四)')
    assert.equal(syncNote([''], 1, ['一']), 'p(一|)')
})
