import { history } from '@tiptap/pm/history'
import type { EditorState } from '@tiptap/pm/state'

// Not exported by itself, but every history plugin has it.
const historyKey = history().spec.key

/**
 * The same state with nothing to undo or redo. For a text that takes the place of another note's: even
 * where that load is kept out of the history, Undo goes on to the edits made before it, and brings back
 * what was last deleted at the very start or end of the old text, up to all of it.
 */
export function withoutHistory(state: EditorState) {
    const { plugins } = state
    const others = plugins.filter((plugin) => plugin.spec.key !== historyKey)
    // A plugin that comes back to a state starts afresh.
    return state.reconfigure({ plugins: others }).reconfigure({ plugins })
}
