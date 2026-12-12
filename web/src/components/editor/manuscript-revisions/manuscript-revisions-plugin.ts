// The ProseMirror plugin behind ManuscriptRevisionsExtension. It needs no DOM until a view mounts it,
// so its state can be driven in tests with a bare EditorState.

import { closeHistory } from 'prosemirror-history'
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state'
import { DecorationSet, type EditorView } from 'prosemirror-view'
import { buildRevisionDecorations, type RevisionActions, type ManuscriptRevisionLabels } from './manuscript-revisions-decorations'
import {
    EMPTY_REVISIONS,
    moveRevisions,
    receiveRevisions,
    revisionFlips,
    undoRevisionSteps,
    type RevisionContent,
    type RevisionsState,
} from './manuscript-revisions-state'

export type ManuscriptRevisionsHandlers = {
    /** The accept button of an edit was pressed. */
    onAccept: (editId: string) => void
    /** Pending edits whose old text is back in the document (undo button, typing, or redo). */
    onUndone: (editIds: string[]) => void
    /** Edits undone here whose Agent text is back in the document (the undo was taken back). */
    onRestored: (editIds: string[]) => void
}

export type ManuscriptRevisionsMeta =
    /** The chapter's pending edits, in list order, and the texts of the buttons. */
    | { type: 'list'; edits: RevisionContent[]; labels: ManuscriptRevisionLabels }
    /** Show or hide the old text of an edit. */
    | { type: 'toggleOriginal'; id: string }
    /** Draw the decorations again. */
    | { type: 'refresh' }

export type ManuscriptRevisionsPluginState = {
    revisions: RevisionsState
    labels: ManuscriptRevisionLabels | null
    /** Pending edits whose old text is shown. */
    originals: ReadonlySet<string>
    decorations: DecorationSet
    /** An IME composition kept the decorations from being drawn again for the latest changes. */
    stale: boolean
}

export const manuscriptRevisionsKey = new PluginKey<ManuscriptRevisionsPluginState>('manuscriptRevisions')

/** How long after an IME composition ends the decorations are drawn again if no change came. */
const COMPOSITION_SETTLE_MS = 30

/** A history step that undoes the given pending edits (all of them when `ids` is omitted). Null when none can be. */
export function undoRevisionsTransaction(state: EditorState, ids?: readonly string[]): Transaction | null {
    const plugin = manuscriptRevisionsKey.getState(state)
    if (!plugin) return null
    const tr = state.tr
    if (!undoRevisionSteps(tr, plugin.revisions, ids)) return null
    // Its own step in the history, so Cmd+Z takes back exactly this undo.
    return closeHistory(tr)
}

/** A transaction that carries only plugin metadata and stays out of the undo history. */
export function revisionsMetaTransaction(state: EditorState, meta: ManuscriptRevisionsMeta): Transaction {
    return state.tr.setMeta(manuscriptRevisionsKey, meta).setMeta('addToHistory', false)
}

function keepPending(originals: ReadonlySet<string>, revisions: RevisionsState): ReadonlySet<string> {
    if (originals.size === 0) return originals
    const pending = new Set(revisions.tracked.filter((edit) => edit.status === 'pending').map((edit) => edit.id))
    const kept = [...originals].filter((id) => pending.has(id))
    return kept.length === originals.size ? originals : new Set(kept)
}

export function createManuscriptRevisionsPlugin(handlers: { readonly current: ManuscriptRevisionsHandlers | null }): Plugin<ManuscriptRevisionsPluginState> {
    // The view the plugin is mounted in; apply reads whether an IME composition is running from it.
    let mounted: EditorView | null = null

    const actions: RevisionActions = {
        accept: (_view, id) => handlers.current?.onAccept(id),
        undo: (view, id) => {
            const tr = undoRevisionsTransaction(view.state, [id])
            if (tr) view.dispatch(tr)
        },
        toggleOriginal: (view, id) => view.dispatch(revisionsMetaTransaction(view.state, { type: 'toggleOriginal', id })),
    }

    return new Plugin<ManuscriptRevisionsPluginState>({
        key: manuscriptRevisionsKey,
        state: {
            init: () => ({
                revisions: EMPTY_REVISIONS,
                labels: null,
                originals: new Set<string>(),
                decorations: DecorationSet.empty,
                stale: false,
            }),
            apply: (tr, old, _oldState, newState) => {
                const meta = tr.getMeta(manuscriptRevisionsKey) as ManuscriptRevisionsMeta | undefined
                let { revisions, labels, originals } = old
                if (tr.docChanged) revisions = moveRevisions(revisions, [...tr.docs, tr.doc])
                if (meta?.type === 'list') {
                    revisions = receiveRevisions(revisions, newState.doc, meta.edits)
                    labels = meta.labels
                }
                if (meta?.type === 'toggleOriginal') {
                    const next = new Set(originals)
                    if (!next.delete(meta.id)) next.add(meta.id)
                    originals = next
                }
                if (revisions !== old.revisions) originals = keepPending(originals, revisions)

                const changed = tr.docChanged
                    || revisions !== old.revisions
                    || labels !== old.labels
                    || originals !== old.originals
                    || meta?.type === 'refresh'
                if (mounted?.composing) {
                    // Redrawing around the text being composed would break the composition: the
                    // marks only follow the change until it ends.
                    if (!changed) return old
                    return { revisions, labels, originals, decorations: old.decorations.map(tr.mapping, tr.doc), stale: true }
                }
                if (!changed && !old.stale) return old
                const display = labels ? { labels, originals } : null
                return { revisions, labels, originals, decorations: buildRevisionDecorations(newState.doc, revisions, display, actions), stale: false }
            },
        },
        props: {
            decorations: (state) => manuscriptRevisionsKey.getState(state)?.decorations,
        },
        view: (view) => {
            mounted = view
            let timer: ReturnType<typeof setTimeout> | undefined
            // When a composition ends without a change after it, nothing else redraws the marks.
            const onCompositionEnd = () => {
                clearTimeout(timer)
                timer = setTimeout(() => {
                    if (view.isDestroyed || view.composing) return
                    if (manuscriptRevisionsKey.getState(view.state)?.stale) view.dispatch(revisionsMetaTransaction(view.state, { type: 'refresh' }))
                }, COMPOSITION_SETTLE_MS)
            }
            view.dom.addEventListener('compositionend', onCompositionEnd)
            return {
                update: (current, prevState) => {
                    const before = manuscriptRevisionsKey.getState(prevState)
                    const after = manuscriptRevisionsKey.getState(current.state)
                    if (!before || !after || before.revisions === after.revisions) return
                    const { undone, restored } = revisionFlips(before.revisions, after.revisions)
                    if (undone.length > 0) handlers.current?.onUndone(undone)
                    if (restored.length > 0) handlers.current?.onRestored(restored)
                },
                destroy: () => {
                    clearTimeout(timer)
                    view.dom.removeEventListener('compositionend', onCompositionEnd)
                    if (mounted === view) mounted = null
                },
            }
        },
    })
}
