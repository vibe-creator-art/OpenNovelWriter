import { insertPoint } from '@tiptap/pm/transform'
import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model'
import { TextSelection, type EditorState, type Selection, type Transaction } from 'prosemirror-state'

import { changeHunks } from '@/lib/merge-blocks.cjs'

/** Replaces the part of the document that differs from `nextDoc`, and nothing else. */
function replaceDifference(tr: Transaction, nextDoc: ProseMirrorNode) {
    const start = tr.doc.content.findDiffStart(nextDoc.content)
    const end = tr.doc.content.findDiffEnd(nextDoc.content)
    if (start === null || !end) return tr
    let { a: endA, b: endB } = end
    // The shared tail can reach back over the shared head ("aa" -> "a"); keep the range forward.
    const overlap = start - Math.min(endA, endB)
    if (overlap > 0) {
        endA += overlap
        endB += overlap
    }
    return tr.replace(start, endA, nextDoc.slice(start, endB))
}

const asExternal = (tr: Transaction) => tr.setMeta('addToHistory', false).setMeta('preventUpdate', true)

/**
 * A transaction that turns the editor's document into `nextDoc`, for content that changed outside
 * the editor: Agent wrote to the chapter, a pending change was accepted or undone, or the server
 * merged a save. Only the part that differs is replaced, so the cursor and the rest of the text
 * stay put. The step is kept out of the undo history, which keeps the author's own steps valid:
 * undo takes back what the author typed, never the outside change. It also raises no update
 * event, so it is not saved back as if the author had typed it.
 * Null when the document already matches.
 */
export function createExternalContentSync(state: EditorState, nextDoc: ProseMirrorNode): Transaction | null {
    const tr = replaceDifference(state.tr, nextDoc)
    return tr.docChanged ? asExternal(tr) : null
}

/**
 * The same for a note, where another window can have changed several blocks around the cursor: each
 * run of changed blocks is replaced by itself. A note is kept as Markdown, which has no empty
 * blocks, so the one that the cursor stands in, as after Enter, is not in `nextDoc`: it stays.
 */
export function createExternalNoteSync(state: EditorState, nextDoc: ProseMirrorNode): Transaction {
    const { tr } = state
    const cursorBlock = findEmptyBlock(state.selection)
    if (cursorBlock) tr.delete(cursorBlock.start, cursorBlock.start + cursorBlock.node.nodeSize)

    const { hunks } = changeHunks(tr.doc.children.map(blockKey), nextDoc.children, blockKey)
    // From the last to the first, so that the numbers of the blocks before stay right.
    for (const { start, end, blocks } of hunks.reverse()) {
        const { children } = tr.doc
        replaceDifference(tr, nextDoc.copy(Fragment.from([...children.slice(0, start), ...blocks, ...children.slice(end)])))
    }

    if (cursorBlock) {
        const start = insertPoint(tr.doc, tr.mapping.map(cursorBlock.start, -1), cursorBlock.node.type)
        if (start !== null) {
            tr.insert(start, cursorBlock.node)
            tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
        }
    }
    return asExternal(tr)
}

const blockKey = (block: ProseMirrorNode) => JSON.stringify(block)

/** The largest block around the cursor with nothing in it: an empty list item, say, rather than the paragraph inside. */
function findEmptyBlock({ $from, empty }: Selection) {
    if (!empty || $from.parent.content.size > 0) return null
    let depth = $from.depth
    while (depth > 0 && $from.node(depth - 1).childCount === 1) depth -= 1
    return depth > 0 ? { start: $from.before(depth), node: $from.node(depth) } : null
}
