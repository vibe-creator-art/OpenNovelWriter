import type { ManuscriptEditChapterContent } from '@/lib/api'

// Fired whenever a novel's pending Agent edits change: Agent made new ones, or the author
// accepted or undid some. The manuscript, the conversation and the page all listen.
export const MANUSCRIPT_EDITS_CHANGED_EVENT = 'onw:manuscript-edits-changed'

export type ManuscriptEditsChangedDetail = {
    novelId?: string
    /** Chapter text changed and it is not known where, so the manuscript is loaded again. */
    reload: boolean
    /** Chapters whose stored text an undo rewrote, as they are stored now. */
    chapters: ManuscriptEditChapterContent[]
}

/**
 * With nothing more to say the manuscript is loaded again (Agent wrote to it). Pass `chapters`
 * when the changed text is at hand, and `{}` when only review marks changed.
 */
export function emitManuscriptEditsChanged(novelId?: string, change: { reload?: boolean; chapters?: ManuscriptEditChapterContent[] } = { reload: true }) {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent<ManuscriptEditsChangedDetail>(MANUSCRIPT_EDITS_CHANGED_EVENT, {
        detail: { novelId, reload: change.reload ?? false, chapters: change.chapters ?? [] },
    }))
}
