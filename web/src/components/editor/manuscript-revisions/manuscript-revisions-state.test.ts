import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { getSchema, type Editor as TipTapEditor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import type { Node as ProseMirrorNode } from 'prosemirror-model'
import { history, redo, undo } from 'prosemirror-history'
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state'
import type { Decoration, EditorView } from 'prosemirror-view'
import { wordMarks, type ManuscriptRevisionLabels } from './manuscript-revisions-decorations'
import { ManuscriptRevisionsExtension, setManuscriptRevisionHandlers } from './manuscript-revisions-extension'
import {
    createManuscriptRevisionsPlugin,
    revisionsMetaTransaction,
    manuscriptRevisionsKey,
    undoRevisionsTransaction,
    type ManuscriptRevisionsHandlers,
} from './manuscript-revisions-plugin'
import { documentBlocks, revisionFlips, type RevisionContent, type RevisionsState } from './manuscript-revisions-state'

const schema = getSchema([StarterKit])
const pendingRevisionIds = (state: RevisionsState) => state.tracked.filter((edit) => edit.status === 'pending').map((edit) => edit.id)
const p = (text: string) => schema.nodes.paragraph.create(null, text ? schema.text(text) : null)
const doc = (...texts: string[]) => schema.nodes.doc.create(null, texts.map(p))
/** An edit whose anchor is one paragraph, or none (null: it ends the chapter). */
const edit = (id: string, before: string[], after: string[], anchor: string | null): RevisionContent => ({
    id,
    before: before.map(p),
    after: after.map(p),
    anchor: anchor === null ? [] : [p(anchor)],
})

const labels: ManuscriptRevisionLabels = {
    accept: '接受',
    undo: '撤销',
    showOriginal: '原文',
    hideOriginal: '收起原文',
    removed: (paragraphs, text) => `删去 ${paragraphs} 段 · ${text.length} 字`,
    restyled: '只改了加粗或斜体',
}

/** An editor state driven like the view drives it, with the plugin view's reports recorded. */
function createEditor(start: ProseMirrorNode) {
    const reports = { undone: [] as string[][], restored: [] as string[][], accepted: [] as string[] }
    const plugin = createManuscriptRevisionsPlugin({
        current: {
            onAccept: (id) => reports.accepted.push(id),
            onUndone: (ids) => reports.undone.push(ids),
            onRestored: (ids) => reports.restored.push(ids),
        },
    })
    let state = EditorState.create({ schema, doc: start, plugins: [history(), plugin] })
    const view = {
        get state() { return state },
        composing: false,
        isDestroyed: false,
        dom: new EventTarget(),
        dispatch: (tr: Transaction) => dispatch(tr),
    }
    const pluginView = plugin.spec.view!(view as unknown as EditorView)
    function dispatch(tr: Transaction) {
        const prev = state
        state = state.apply(tr)
        pluginView.update?.(view as unknown as EditorView, prev)
    }
    return {
        view,
        reports,
        get state() { return state },
        get plugin() { return manuscriptRevisionsKey.getState(state)! },
        dispatch,
        list: (...edits: RevisionContent[]) => dispatch(revisionsMetaTransaction(state, { type: 'list', edits, labels })),
        undoEdits: (ids?: string[]) => {
            const tr = undoRevisionsTransaction(state, ids)
            if (tr) dispatch(tr)
            return tr !== null
        },
        historyUndo: () => undo(state, dispatch),
        historyRedo: () => redo(state, dispatch),
        /** Replace the document without entering the undo history, as an outside change does. */
        outside: (next: ProseMirrorNode) => {
            const tr = state.tr.replaceWith(0, state.doc.content.size, next.content).setMeta('addToHistory', false)
            dispatch(tr)
        },
    }
}

type Editor = ReturnType<typeof createEditor>

const texts = (editor: Editor) => documentBlocks(editor.state.doc).map((block) => block.textContent)
const places = (state: RevisionsState) => state.tracked.map((item) => `${item.id}:${item.status}:${item.start}-${item.end}`).join(' ')
const brief = (editor: Editor) => places(editor.plugin.revisions)
const beforeTexts = (editor: Editor, id: string) => editor.plugin.revisions.tracked.find((item) => item.id === id)!.before.map((block) => block.textContent)
const decorations = (editor: Editor, id?: string) => editor.plugin.decorations.find(undefined, undefined, (spec) => !id || spec.revision === id)
const nodeClasses = (found: Decoration[]) => found
    .filter((deco) => (deco as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class?.startsWith('onw-rev'))
    .map((deco) => (deco as unknown as { type: { attrs: { class: string } } }).type.attrs.class)
const widgetKeys = (found: Decoration[]) => found.map((deco) => deco.spec.key as string | undefined).filter(Boolean) as string[]

/** Position of block `index` in the current document. */
function blockPos(editor: Editor, index: number) {
    let pos = 0
    for (let at = 0; at < index; at += 1) pos += editor.state.doc.child(at).nodeSize
    return pos
}

function typeAt(editor: Editor, index: number, offset: number, text: string) {
    editor.dispatch(editor.state.tr.insertText(text, blockPos(editor, index) + 1 + offset))
}

/** Replace the whole of block `index` with a paragraph of `text`, as typing over it would. */
function retype(editor: Editor, index: number, text: string) {
    const from = blockPos(editor, index) + 1
    const to = from + editor.state.doc.child(index).content.size
    editor.dispatch(editor.state.tr.insertText(text, from, to))
}

describe('placing a list', () => {
    test('a rewritten paragraph, added paragraphs and a removal are found and drawn', () => {
        const editor = createEditor(doc('a', 'B', 'c', 'x', 'y', 'd'))
        editor.list(
            edit('change', ['b'], ['B'], 'c'),
            edit('add', [], ['x', 'y'], 'd'),
            edit('remove', ['gone'], [], 'd'),
        )
        assert.equal(brief(editor), 'change:pending:1-2 add:pending:3-5 remove:pending:5-5')
        assert.deepEqual(pendingRevisionIds(editor.plugin.revisions), ['change', 'add', 'remove'])
        assert.deepEqual(editor.plugin.revisions.unplaced, [])

        assert.deepEqual(nodeClasses(decorations(editor, 'change')), ['onw-rev onw-rev-first onw-rev-last'])
        assert.deepEqual(nodeClasses(decorations(editor, 'add')), ['onw-rev onw-rev-first', 'onw-rev onw-rev-last'])
        // "b" and "B" share nothing, so the old text is offered behind a toggle, closed.
        assert.ok(widgetKeys(decorations(editor, 'change')).some((key) => key.startsWith('change:actions:closed')))
        // Added paragraphs have no old text to show.
        assert.ok(widgetKeys(decorations(editor, 'add')).some((key) => key.startsWith('add:actions:none')))
        // The removal is one line in front of the block it stood before.
        const removal = decorations(editor, 'remove')
        assert.equal(removal.length, 1)
        assert.equal(removal[0].from, blockPos(editor, 5))
        assert.ok(widgetKeys(removal)[0].startsWith('remove:removal:删去 1 段 · 4 字'))
    })

    test('a new edit does not land on a place a pending edit holds', () => {
        const editor = createEditor(doc('a', '嗯。', 'b', '嗯。', 'c'))
        editor.list(edit('first', [], ['嗯。'], 'b'))
        assert.equal(brief(editor), 'first:pending:1-2')
        // Its anchor would put it on the first one too; that place is taken.
        editor.list(edit('first', [], ['嗯。'], 'b'), edit('second', [], ['嗯。'], 'b'))
        assert.equal(brief(editor), 'first:pending:1-2 second:pending:3-4')
    })

    test('a new list drops an accepted edit and keeps the others as they are', () => {
        const editor = createEditor(doc('a', 'B', 'c', 'x', 'd'))
        editor.list(edit('change', ['b'], ['B'], 'c'), edit('add', [], ['x'], 'd'))
        typeAt(editor, 1, 1, '!')
        editor.list(edit('add', [], ['x'], 'd'))
        assert.equal(brief(editor), 'add:pending:3-4')
        assert.equal(decorations(editor, 'change').length, 0)
        // The edit is not looked for again by its text: the list item stands for the tracked one.
        editor.list(edit('add', [], ['nowhere'], 'd'))
        assert.equal(brief(editor), 'add:pending:3-4')
    })

    test('an edit that cannot be placed waits until the document has its text', () => {
        const editor = createEditor(doc('a', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        assert.equal(brief(editor), '')
        assert.deepEqual(editor.plugin.revisions.unplaced.map((item) => item.id), ['change'])
        // The Agent's text arrives from outside after the list.
        editor.outside(doc('a', 'B', 'c'))
        assert.equal(brief(editor), 'change:pending:1-2')
        assert.deepEqual(editor.plugin.revisions.unplaced, [])
    })
})

describe('word marks', () => {
    test('one reworded paragraph marks the added words and shows the removed ones where they stood', () => {
        const editor = createEditor(doc('前文', '他快步走进房间。'))
        editor.list(edit('change', ['他慢慢走进房间。'], ['他快步走进房间。'], null))
        const start = blockPos(editor, 1) + 1
        const found = decorations(editor, 'change')
        const added = found.filter((deco) => deco.from !== deco.to)
            .filter((deco) => (deco as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class === 'onw-rev-added')
        assert.deepEqual(added.map((deco) => [deco.from - start, deco.to - start]), [[1, 3]])
        const removed = found.filter((deco) => String(deco.spec.key).startsWith('change:removed:'))
        assert.deepEqual(removed.map((deco) => [deco.from - start, deco.spec.key]), [[1, 'change:removed:0:慢慢']])
        // The old words are already in view, so there is no toggle.
        assert.ok(widgetKeys(found).some((key) => key.startsWith('change:actions:none')))
    })

    test('marks land after a hard break, and follow typing in the paragraph', () => {
        const current = schema.nodes.paragraph.create(null, [schema.text('第一行'), schema.nodes.hardBreak.create(), schema.text('他快步走进房间。')])
        const before = schema.nodes.paragraph.create(null, [schema.text('第一行'), schema.nodes.hardBreak.create(), schema.text('他慢慢走进房间。')])
        const editor = createEditor(schema.nodes.doc.create(null, [current]))
        editor.list({ id: 'change', before: [before], after: [current], anchor: [] })
        const added = () => decorations(editor, 'change')
            .filter((deco) => (deco as unknown as { type: { attrs?: { class?: string } } }).type.attrs?.class === 'onw-rev-added')
            .map((deco) => editor.state.doc.textBetween(deco.from, deco.to))
        assert.deepEqual(added(), ['快步'])
        typeAt(editor, 0, 0, '然后')
        assert.equal(brief(editor), 'change:pending:0-1')
        assert.deepEqual(added(), ['然后', '快步'])
    })

    test('the same words with other formatting count as restyled, and a paragraph sharing nothing as rewritten', () => {
        const bold = schema.nodes.paragraph.create(null, [schema.text('他'), schema.text('走了', [schema.marks.bold.create()])])
        assert.deepEqual(wordMarks(p('他走了'), bold), { kind: 'restyled' })
        assert.deepEqual(wordMarks(p('天色已晚'), p('他推门而出')), { kind: 'rewritten' })

        const editor = createEditor(schema.nodes.doc.create(null, [bold]))
        editor.list({ id: 'style', before: [p('他走了')], after: [bold], anchor: [] })
        const keys = widgetKeys(decorations(editor, 'style'))
        assert.ok(keys.some((key) => key.startsWith(`style:actions:none:${labels.restyled}`)))
    })

    test('the old text of a rewritten paragraph is shown above it on request', () => {
        const editor = createEditor(doc('a', '他推门而出', 'c'))
        editor.list(edit('change', ['天色已晚'], ['他推门而出'], 'c'))
        const toggle = () => editor.dispatch(revisionsMetaTransaction(editor.state, { type: 'toggleOriginal', id: 'change' }))
        toggle()
        const original = decorations(editor, 'change').filter((deco) => String(deco.spec.key).startsWith('change:original:'))
        assert.equal(original.length, 1)
        assert.equal(original[0].from, blockPos(editor, 1))
        assert.ok(widgetKeys(decorations(editor, 'change')).some((key) => key.startsWith('change:actions:open')))
        toggle()
        assert.equal(decorations(editor, 'change').filter((deco) => String(deco.spec.key).startsWith('change:original:')).length, 0)
    })
})

describe('typing', () => {
    test('typing inside a pending paragraph keeps the edit on it; typing the old text back undoes it', () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        typeAt(editor, 1, 1, ' more')
        assert.equal(brief(editor), 'change:pending:1-2')
        assert.deepEqual(beforeTexts(editor, 'change'), ['b'])
        assert.deepEqual(editor.reports.undone, [])

        retype(editor, 1, 'b')
        assert.equal(brief(editor), 'change:undone:1-2')
        assert.deepEqual(editor.reports.undone, [['change']])
        // What it remembers is the Agent's text as it stood just before.
        assert.deepEqual(beforeTexts(editor, 'change'), ['B more'])
        assert.equal(decorations(editor).length, 0)

        retype(editor, 1, 'B more')
        assert.equal(brief(editor), 'change:pending:1-2')
        assert.deepEqual(editor.reports.restored, [['change']])
        assert.deepEqual(beforeTexts(editor, 'change'), ['b'])
    })

    test('deleting a pending paragraph outright takes it off, and bringing it back keeps its old text', () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        editor.dispatch(editor.state.tr.delete(blockPos(editor, 1), blockPos(editor, 2)))
        assert.deepEqual(texts(editor), ['a', 'c'])
        assert.equal(brief(editor), 'change:undone:1-1')
        assert.deepEqual(editor.reports.undone, [['change']])

        editor.historyUndo()
        assert.deepEqual(texts(editor), ['a', 'B', 'c'])
        assert.equal(brief(editor), 'change:pending:1-2')
        assert.deepEqual(beforeTexts(editor, 'change'), ['b'])
        assert.deepEqual(editor.reports.restored, [['change']])
    })

    test('two edits joined by one change become one, which undoes to the old text of both', () => {
        const editor = createEditor(doc('a', 'B', 'c', 'D', 'e'))
        editor.list(edit('first', ['b'], ['B'], 'c'), edit('second', ['d'], ['D'], 'e'))
        // Select from the end of "B" to the start of "D" and delete: the two paragraphs join.
        const from = blockPos(editor, 1) + 2
        const to = blockPos(editor, 3) + 1
        editor.dispatch(editor.state.tr.delete(from, to))
        assert.deepEqual(texts(editor), ['a', 'BD', 'e'])
        assert.equal(brief(editor), 'first:pending:1-2')
        assert.deepEqual(beforeTexts(editor, 'first'), ['b', 'c', 'd'])
        assert.deepEqual(editor.reports.undone, [])

        assert.equal(editor.undoEdits(['first']), true)
        assert.deepEqual(texts(editor), ['a', 'b', 'c', 'd', 'e'])
        assert.equal(brief(editor), 'first:undone:1-4')
        assert.deepEqual(beforeTexts(editor, 'first'), ['BD'])
    })
})

describe('the undo button', () => {
    const cases: Array<{ name: string; start: string[]; edit: RevisionContent; pending: string; undone: string; after: string[] }> = [
        { name: 'a rewritten paragraph', start: ['a', 'B', 'c'], edit: edit('e', ['b'], ['B'], 'c'), pending: 'e:pending:1-2', undone: 'e:undone:1-2', after: ['a', 'b', 'c'] },
        { name: 'added paragraphs', start: ['a', 'x', 'y', 'd'], edit: edit('e', [], ['x', 'y'], 'd'), pending: 'e:pending:1-3', undone: 'e:undone:1-1', after: ['a', 'd'] },
        { name: 'a removal', start: ['a', 'd'], edit: edit('e', ['gone', 'too'], [], 'd'), pending: 'e:pending:1-1', undone: 'e:undone:1-3', after: ['a', 'gone', 'too', 'd'] },
    ]

    for (const item of cases) {
        test(`${item.name}: undo, then history undo brings it back as pending, then redo`, () => {
            const editor = createEditor(doc(...item.start))
            editor.list(item.edit)
            assert.equal(brief(editor), item.pending)

            assert.equal(editor.undoEdits(['e']), true)
            assert.deepEqual(texts(editor), item.after)
            assert.equal(brief(editor), item.undone)
            assert.deepEqual(editor.reports.undone, [['e']])
            assert.deepEqual(pendingRevisionIds(editor.plugin.revisions), [])
            assert.equal(decorations(editor).length, 0)
            // Nothing pending is left to undo.
            assert.equal(editor.undoEdits(['e']), false)

            assert.equal(editor.historyUndo(), true)
            assert.deepEqual(texts(editor), item.start)
            assert.equal(brief(editor), item.pending)
            assert.deepEqual(editor.reports.restored, [['e']])
            assert.ok(decorations(editor, 'e').length > 0)

            assert.equal(editor.historyRedo(), true)
            assert.deepEqual(texts(editor), item.after)
            assert.equal(brief(editor), item.undone)
            assert.deepEqual(editor.reports.undone, [['e'], ['e']])
        })
    }

    test('prose written into an empty chapter: undo leaves an empty chapter, history undo brings it back', () => {
        const editor = createEditor(doc('x', 'y'))
        editor.list(edit('e', [], ['x', 'y'], null))
        assert.equal(brief(editor), 'e:pending:0-2')
        editor.undoEdits()
        assert.equal(editor.state.doc.childCount, 1)
        assert.deepEqual(texts(editor), [])
        assert.equal(brief(editor), 'e:undone:0-0')
        editor.historyUndo()
        assert.deepEqual(texts(editor), ['x', 'y'])
        assert.equal(brief(editor), 'e:pending:0-2')
    })

    test('a removal from a chapter the Agent emptied puts the paragraphs back in place of the empty one', () => {
        const editor = createEditor(doc(''))
        editor.list(edit('e', ['gone'], [], null))
        assert.equal(brief(editor), 'e:pending:0-0')
        editor.undoEdits()
        assert.deepEqual(texts(editor), ['gone'])
        assert.equal(editor.state.doc.childCount, 1)
        assert.equal(brief(editor), 'e:undone:0-1')
    })

    test('all pending edits undo in one history step, keeping the selection where the change maps it', () => {
        const editor = createEditor(doc('a', 'B', 'c', 'x', 'y', 'd', 'e'))
        editor.list(
            edit('change', ['b'], ['B'], 'c'),
            edit('add', [], ['x', 'y'], 'd'),
            edit('remove', ['gone'], [], 'e'),
        )
        assert.equal(brief(editor), 'change:pending:1-2 add:pending:3-5 remove:pending:6-6')
        // The cursor after "d".
        const cursor = blockPos(editor, 5) + 2
        editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, cursor)))

        const tr = undoRevisionsTransaction(editor.state)!
        assert.equal(tr.scrolledIntoView, false)
        assert.equal(tr.steps.length, 3)
        editor.dispatch(tr)
        assert.deepEqual(texts(editor), ['a', 'b', 'c', 'd', 'gone', 'e'])
        assert.equal(brief(editor), 'change:undone:1-2 add:undone:3-3 remove:undone:4-5')
        assert.deepEqual(editor.reports.undone, [['change', 'add', 'remove']])
        const { $head } = editor.state.selection
        assert.equal($head.parent.textContent, 'd')
        assert.equal($head.parentOffset, 1)

        editor.historyUndo()
        assert.deepEqual(texts(editor), ['a', 'B', 'c', 'x', 'y', 'd', 'e'])
        assert.equal(brief(editor), 'change:pending:1-2 add:pending:3-5 remove:pending:6-6')
        assert.deepEqual(editor.reports.restored, [['change', 'add', 'remove']])
    })

    test('added paragraphs right before a removal undo together into the removed text, not a rewrite of it', () => {
        const editor = createEditor(doc('a', 'x', 'y', 'd'))
        editor.list(edit('add', [], ['x', 'y'], 'd'), edit('remove', ['gone'], [], 'd'))
        assert.equal(brief(editor), 'add:pending:1-3 remove:pending:3-3')
        editor.undoEdits()
        assert.deepEqual(texts(editor), ['a', 'gone', 'd'])
        assert.equal(brief(editor), 'add:undone:1-1 remove:undone:1-2')
        // History takes both back in one merged step.
        editor.historyUndo()
        assert.deepEqual(texts(editor), ['a', 'x', 'y', 'd'])
        assert.equal(brief(editor), 'add:pending:1-3 remove:pending:3-3')
        assert.deepEqual(beforeTexts(editor, 'remove'), ['gone'])
        assert.deepEqual(editor.reports.restored, [['add', 'remove']])
    })

    test('edits side by side undo together, and history undo brings each back as its own edit', () => {
        const start = ['A', 'B', 'C', 'd', 'x', 'y']
        const editor = createEditor(doc(...start))
        editor.list(
            edit('one', ['a'], ['A'], 'B'),
            edit('two', ['b'], ['B'], 'C'),
            edit('three', ['c'], ['C'], 'd'),
            edit('remove', ['gone'], [], 'd'),
            edit('add', [], ['x', 'y'], null),
        )
        const pending = 'one:pending:0-1 two:pending:1-2 three:pending:2-3 remove:pending:3-3 add:pending:4-6'
        assert.equal(brief(editor), pending)

        editor.undoEdits()
        assert.deepEqual(texts(editor), ['a', 'b', 'c', 'gone', 'd'])
        assert.equal(brief(editor), 'one:undone:0-1 two:undone:1-2 three:undone:2-3 remove:undone:3-4 add:undone:5-5')

        editor.historyUndo()
        assert.deepEqual(texts(editor), start)
        assert.equal(brief(editor), pending)
        assert.deepEqual(editor.reports.restored, [['one', 'two', 'three', 'remove', 'add']])
        assert.deepEqual(['one', 'two', 'three', 'remove', 'add'].map((id) => beforeTexts(editor, id)), [['a'], ['b'], ['c'], ['gone'], []])

        editor.historyRedo()
        assert.deepEqual(texts(editor), ['a', 'b', 'c', 'gone', 'd'])
        assert.deepEqual(pendingRevisionIds(editor.plugin.revisions), [])
    })

    test('an added paragraph equal to the one after it: undo takes the added one off, and history undo puts the mark back', () => {
        const editor = createEditor(doc('a', '', '', 'd'))
        editor.list(edit('e', [], [''], ''))
        assert.equal(brief(editor), 'e:pending:1-2')
        editor.undoEdits(['e'])
        assert.deepEqual(texts(editor), ['a', '', 'd'])
        assert.equal(brief(editor), 'e:undone:1-1')
        assert.equal(editor.undoEdits(['e']), false)
        editor.historyUndo()
        assert.equal(brief(editor), 'e:pending:1-2')
    })

    test('two pending paragraphs side by side changed in one step stay two edits', () => {
        const editor = createEditor(doc('a', 'B', 'C', 'd'))
        editor.list(edit('one', ['b'], ['B'], 'C'), edit('two', ['c'], ['C'], 'd'))
        const from = blockPos(editor, 1)
        const to = blockPos(editor, 3)
        editor.dispatch(editor.state.tr.replaceWith(from, to, [p('B!'), p('C!')]))
        assert.equal(brief(editor), 'one:pending:1-2 two:pending:2-3')
        assert.deepEqual([beforeTexts(editor, 'one'), beforeTexts(editor, 'two')], [['b'], ['c']])
    })

    test('the undo is its own history step, apart from typing just before it', () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        typeAt(editor, 0, 1, '!')
        editor.undoEdits()
        editor.historyUndo()
        assert.deepEqual(texts(editor), ['a!', 'B', 'c'])
    })
})

describe('the list and undone edits', () => {
    test('an undone edit stays tracked when the list no longer has it, and is dropped once pending and missing', () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        editor.undoEdits()
        // The save resolved it on the server.
        editor.list()
        assert.equal(brief(editor), 'change:undone:1-2')
        // A list that still has it (sent before the save) leaves it undone.
        editor.list(edit('change', ['b'], ['B'], 'c'))
        assert.equal(brief(editor), 'change:undone:1-2')

        editor.historyUndo()
        assert.equal(brief(editor), 'change:pending:1-2')
        editor.list(edit('change', ['b'], ['B'], 'c'))
        assert.equal(brief(editor), 'change:pending:1-2')
        editor.list()
        assert.equal(brief(editor), '')
    })

    test('what flipped between two states', () => {
        const state = (...items: Array<[string, 'pending' | 'undone']>): RevisionsState => ({
            tracked: items.map(([id, status], index) => ({ id, status, start: index, end: index + 1, before: [], restored: [] })),
            unplaced: [],
        })
        assert.deepEqual(
            revisionFlips(state(['a', 'pending'], ['b', 'undone'], ['c', 'pending']), state(['a', 'undone'], ['b', 'pending'], ['c', 'pending'], ['d', 'undone'])),
            { undone: ['a'], restored: ['b'] }
        )
    })

    test('a change from outside that puts the old text back counts as an undo', () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        editor.outside(doc('a', 'b', 'c'))
        assert.equal(brief(editor), 'change:undone:1-2')
        assert.deepEqual(editor.reports.undone, [['change']])
    })
})

describe('section breaks', () => {
    /** Blocks from texts, `---` standing for a section break (<hr>). */
    const blocks = (...items: string[]) => items.map((item) => (item === '---' ? schema.nodes.horizontalRule.create() : p(item)))
    const docOf = (...items: string[]) => schema.nodes.doc.create(null, blocks(...items))
    /** The anchor is the blocks given, or none (null: the edit ends the chapter). */
    const breakEdit = (id: string, before: string[], after: string[], anchor: string | string[] | null): RevisionContent => ({
        id,
        before: blocks(...before),
        after: blocks(...after),
        anchor: anchor === null ? [] : blocks(...(typeof anchor === 'string' ? [anchor] : anchor)),
    })
    const items = (editor: Editor) => documentBlocks(editor.state.doc).map((block) => (block.type.name === 'horizontalRule' ? '---' : block.textContent))

    test('an added break is found by the block after it among equal breaks, drawn, and undone', () => {
        const editor = createEditor(docOf('一', '---', '二', '---', '三'))
        editor.list(breakEdit('break', [], ['---'], '三'))
        assert.equal(brief(editor), 'break:pending:3-4')
        assert.deepEqual(nodeClasses(decorations(editor, 'break')), ['onw-rev onw-rev-first onw-rev-last'])
        // It has no text to end, so its buttons follow it.
        const actions = decorations(editor, 'break').filter((deco) => String(deco.spec.key).startsWith('break:actions:none'))
        assert.deepEqual(actions.map((deco) => deco.from), [blockPos(editor, 4)])

        assert.equal(editor.undoEdits(['break']), true)
        assert.deepEqual(items(editor), ['一', '---', '二', '三'])
        assert.equal(brief(editor), 'break:undone:3-3')
        editor.historyUndo()
        assert.deepEqual(items(editor), ['一', '---', '二', '---', '三'])
        assert.equal(brief(editor), 'break:pending:3-4')
    })

    test('a removed break stands in front of its anchor and reads * * *; undo puts it back there', () => {
        const editor = createEditor(docOf('一', '---', '二', '三'))
        editor.list(breakEdit('gone', ['---'], [], '三'))
        assert.equal(brief(editor), 'gone:pending:3-3')
        assert.ok(widgetKeys(decorations(editor, 'gone'))[0].startsWith('gone:removal:删去 1 段 · 5 字'))
        editor.undoEdits(['gone'])
        assert.deepEqual(items(editor), ['一', '---', '二', '---', '三'])
        assert.equal(brief(editor), 'gone:undone:3-4')
    })

    test('a removal at the end of a middle section is drawn in front of its own break, and undo puts it back in that section', () => {
        // 甲 * * * 乙 [丙 removed] * * * 丁: the anchor is the break and the paragraph after it.
        const editor = createEditor(docOf('甲', '---', '乙', '---', '丁'))
        editor.list(breakEdit('gone', ['丙'], [], ['---', '丁']))
        assert.equal(brief(editor), 'gone:pending:3-3')
        assert.equal(decorations(editor, 'gone')[0].from, blockPos(editor, 3))
        editor.undoEdits(['gone'])
        assert.deepEqual(items(editor), ['甲', '---', '乙', '丙', '---', '丁'])
    })

    test('an anchor that runs to the end of the chapter places the edit where it ends it', () => {
        // Three sections that read the same; a second break in front of the last one was removed.
        const editor = createEditor(docOf('甲', '---', '甲', '---', '甲'))
        editor.list(breakEdit('gone', ['---'], [], ['甲']))
        assert.equal(brief(editor), 'gone:pending:4-4')
        editor.undoEdits(['gone'])
        assert.deepEqual(items(editor), ['甲', '---', '甲', '---', '---', '甲'])
    })

    test('a paragraph turned into a break offers its old text, and undo brings the paragraph back', () => {
        const editor = createEditor(docOf('一', '---', '三'))
        editor.list(breakEdit('swap', ['二'], ['---'], '三'))
        assert.equal(brief(editor), 'swap:pending:1-2')
        assert.ok(widgetKeys(decorations(editor, 'swap')).some((key) => key.startsWith('swap:actions:closed')))
        editor.undoEdits()
        assert.deepEqual(items(editor), ['一', '二', '三'])
    })

    test('a break is not an empty paragraph', () => {
        const editor = createEditor(docOf('一', '', '二'))
        editor.list(breakEdit('break', [], ['---'], '二'))
        assert.equal(brief(editor), '')
        assert.deepEqual(editor.plugin.revisions.unplaced.map((item) => item.id), ['break'])
    })
})

describe('the extension', () => {
    test('the handlers set on an editor are the ones its marks call, and only that editor\'s', () => {
        const storages = [{ handlers: null }, { handlers: null }] as Array<{ handlers: ManuscriptRevisionsHandlers | null }>
        const editors = storages.map((storage) => ({ storage: { manuscriptRevisions: storage } }) as unknown as TipTapEditor)
        const handlers: ManuscriptRevisionsHandlers = { onAccept: () => {}, onUndone: () => {}, onRestored: () => {} }
        setManuscriptRevisionHandlers(editors[0], handlers)
        assert.deepEqual(storages.map((storage) => storage.handlers), [handlers, null])
        setManuscriptRevisionHandlers(editors[0], null)
        assert.equal(storages[0].handlers, null)
        assert.equal(ManuscriptRevisionsExtension.name, 'manuscriptRevisions')
    })
})

describe('IME composition', () => {
    test('decorations follow the change while composing and are drawn again once it ends', async () => {
        const editor = createEditor(doc('a', 'B', 'c'))
        editor.list(edit('change', ['b'], ['B'], 'c'))
        const drawn = editor.plugin.decorations

        editor.view.composing = true
        typeAt(editor, 1, 1, '你')
        assert.equal(editor.plugin.stale, true)
        assert.equal(brief(editor), 'change:pending:1-2')
        // Mapped, not built anew.
        assert.notEqual(editor.plugin.decorations, drawn)
        assert.equal(decorations(editor, 'change').length, drawn.find().length)
        // Turning the edit back to the old text while composing still reports it.
        retype(editor, 1, 'b')
        assert.equal(brief(editor), 'change:undone:1-2')
        assert.deepEqual(editor.reports.undone, [['change']])
        retype(editor, 1, 'B你')
        assert.equal(brief(editor), 'change:pending:1-2')

        editor.view.composing = false
        editor.view.dom.dispatchEvent(new Event('compositionend'))
        await new Promise((resolve) => setTimeout(resolve, 60))
        assert.equal(editor.plugin.stale, false)
        assert.ok(decorations(editor, 'change').length > 0)
    })
})
