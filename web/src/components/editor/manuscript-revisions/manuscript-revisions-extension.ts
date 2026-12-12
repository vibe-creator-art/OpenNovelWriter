// Agent edits to a chapter that wait for the author's review, shown inline in its editor like light
// track changes. The text in the chapter is already the Agent's; each edit is marked in place,
// with buttons to accept it (the author's code clears the mark on the server) or to undo it (an
// ordinary editor change: it is saved like typing, and Cmd+Z takes it back).

import { Extension, createDocument, type Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import type { ManuscriptEdit } from '@/lib/api'
import type { ManuscriptRevisionLabels } from './manuscript-revisions-decorations'
import {
    createManuscriptRevisionsPlugin,
    revisionsMetaTransaction,
    manuscriptRevisionsKey,
    undoRevisionsTransaction,
    type ManuscriptRevisionsHandlers,
} from './manuscript-revisions-plugin'
import { pendingRevisionIds, type RevisionContent } from './manuscript-revisions-state'

export type { ManuscriptRevisionLabels } from './manuscript-revisions-decorations'
export type { ManuscriptRevisionsHandlers, ManuscriptRevisionsMeta, ManuscriptRevisionsPluginState } from './manuscript-revisions-plugin'
export { manuscriptRevisionsKey }

export type ManuscriptRevisionsStorage = {
    /** Read when a handler is due, so the component can swap them without rebuilding the editor. */
    handlers: ManuscriptRevisionsHandlers | null
}

const EXTENSION_NAME = 'manuscriptRevisions'

/** One per editor. Its handlers are set with `setManuscriptRevisionHandlers`. */
export const ManuscriptRevisionsExtension = Extension.create<Record<string, never>, ManuscriptRevisionsStorage>({
    name: EXTENSION_NAME,

    addStorage() {
        return { handlers: null }
    },

    addProseMirrorPlugins() {
        const storage = this.storage
        return [createManuscriptRevisionsPlugin({ get current() { return storage.handlers } })]
    },
})

/** What the editor calls when an edit is accepted, undone, or its undo taken back. */
export function setManuscriptRevisionHandlers(editor: Editor, handlers: ManuscriptRevisionsHandlers | null): void {
    const storage = (editor.storage as unknown as Record<string, ManuscriptRevisionsStorage | undefined>)[EXTENSION_NAME]
    if (storage) storage.handlers = handlers
}

/** Parsed blocks of HTML pieces, so the same HTML gives the same nodes from one list to the next. */
const parsedBlocks = new WeakMap<Schema, Map<string, ProseMirrorNode[]>>()
const PARSED_LIMIT = 500

/** The top-level blocks of an HTML piece, parsed as the editor parses a chapter. Empty HTML has none. */
function parseBlocks(schema: Schema, html: string): ProseMirrorNode[] {
    if (html.trim() === '') return []
    let cache = parsedBlocks.get(schema)
    if (!cache) {
        cache = new Map()
        parsedBlocks.set(schema, cache)
    }
    let blocks = cache.get(html)
    if (!blocks) {
        const parsed: ProseMirrorNode[] = []
        createDocument(html, schema, { preserveWhitespace: 'full' }).forEach((node) => {
            parsed.push(node)
        })
        blocks = parsed
        if (cache.size >= PARSED_LIMIT) cache.clear()
        cache.set(html, blocks)
    }
    return blocks
}

/** The edits as the plugin takes them, parsed with the editor's schema. Browser only: it parses HTML with the DOM. */
export function parseManuscriptRevisions(schema: Schema, edits: ManuscriptEdit[]): RevisionContent[] {
    return edits.map((edit) => ({
        id: edit.id,
        after: parseBlocks(schema, edit.afterHtml),
        before: parseBlocks(schema, edit.beforeHtml),
        anchor: parseBlocks(schema, edit.afterAnchorHtml),
    }))
}

/** Hand the chapter's pending edits and the button texts to the editor. */
export function setManuscriptRevisions(editor: Editor, edits: ManuscriptEdit[], labels: ManuscriptRevisionLabels): void {
    if (editor.isDestroyed) return
    const content = parseManuscriptRevisions(editor.schema, edits)
    editor.view.dispatch(revisionsMetaTransaction(editor.state, { type: 'list', edits: content, labels }))
}

/** Undo the given pending edits in one transaction (all of them when `ids` is omitted). Returns whether anything changed. */
export function undoManuscriptRevisions(editor: Editor, ids?: string[]): boolean {
    if (editor.isDestroyed) return false
    const tr = undoRevisionsTransaction(editor.state, ids)
    if (!tr) return false
    editor.view.dispatch(tr)
    return true
}

/** Ids of the edits the document currently shows as pending. */
export function pendingManuscriptRevisionIds(state: EditorState): string[] {
    const plugin = manuscriptRevisionsKey.getState(state)
    return plugin ? pendingRevisionIds(plugin.revisions) : []
}

/** Ids of listed edits the document does not hold, so nothing marks them in the editor. */
export function unplacedManuscriptRevisionIds(state: EditorState): string[] {
    return manuscriptRevisionsKey.getState(state)?.revisions.unplaced.map((edit) => edit.id) ?? []
}
