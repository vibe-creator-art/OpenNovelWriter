/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { createJiti } = require('jiti')
const { history, undo, redo } = require('prosemirror-history')
const { schema } = require('prosemirror-schema-basic')
const { EditorState, TextSelection } = require('prosemirror-state')

const jiti = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') } })
const { createExternalContentSync } = jiti('./external-content-sync.ts')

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
