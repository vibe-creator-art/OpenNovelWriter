import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'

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
    const start = state.doc.content.findDiffStart(nextDoc.content)
    if (start === null) return null
    const end = state.doc.content.findDiffEnd(nextDoc.content)
    if (!end) return null
    let { a: endA, b: endB } = end
    // The shared tail can reach back over the shared head ("aa" -> "a"); keep the range forward.
    const overlap = start - Math.min(endA, endB)
    if (overlap > 0) {
        endA += overlap
        endB += overlap
    }
    return state.tr
        .replace(start, endA, nextDoc.slice(start, endB))
        .setMeta('addToHistory', false)
        .setMeta('preventUpdate', true)
}
