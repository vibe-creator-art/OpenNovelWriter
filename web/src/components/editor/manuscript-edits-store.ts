import { create } from 'zustand'
import { manuscriptEditApi, type ManuscriptEdit } from '@/lib/api'
import { emitManuscriptEditsChanged } from '@/components/editor/manuscript-edit-events'

/** How a request to resolve several edits ended: `failed` counts those that could not be undone. */
export type ManuscriptEditsOutcome = { ok: boolean; failed: number; error?: string }

type ManuscriptEditsState = {
    novelId: string | null
    /** The novel's pending edits, in reading order. */
    edits: ManuscriptEdit[]
    refresh: (novelId: string) => Promise<void>
    /** Clear the pending mark of edits whose text stays as it is. */
    accept: (novelId: string, editIds: string[]) => Promise<{ ok: boolean; error?: string }>
    /**
     * Resolve the pending edits of one chapter, the given ids, or with no scope the whole novel,
     * on the server. An undo this way rewrites the stored chapters; one made in an open editor is
     * an ordinary edit there instead and needs no call.
     */
    resolveMany: (novelId: string, action: 'accept' | 'reject', scope?: { chapterId?: string; ids?: string[] }) => Promise<ManuscriptEditsOutcome>
    /** What a save reported as pending in its chapter once it was in. */
    setChapterEdits: (chapterId: string, edits: ManuscriptEdit[]) => void
    clear: () => void
}

export const useManuscriptEditsStore = create<ManuscriptEditsState>((set, get) => ({
    novelId: null,
    edits: [],

    refresh: async (novelId) => {
        try {
            const edits = await manuscriptEditApi.list(novelId)
            set({ novelId, edits })
        } catch {
            set({ novelId, edits: [] })
        }
    },

    accept: async (novelId, editIds) => {
        if (editIds.length === 0) return { ok: true }
        try {
            await manuscriptEditApi.resolveMany(novelId, 'accept', { ids: editIds })
            const accepted = new Set(editIds)
            set((state) => ({ edits: state.edits.filter((edit) => !accepted.has(edit.id)) }))
            emitManuscriptEditsChanged(novelId, {})
            return { ok: true }
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : undefined }
        }
    },

    resolveMany: async (novelId, action, scope) => {
        let outcome: ManuscriptEditsOutcome
        try {
            const result = await manuscriptEditApi.resolveMany(novelId, action, scope)
            outcome = { ok: true, failed: result.failed.length }
            // Some may have gone through before a failure, so the list is read again either way.
            await get().refresh(novelId)
            emitManuscriptEditsChanged(novelId, { chapters: result.chapters })
        } catch (error) {
            outcome = { ok: false, failed: 0, error: error instanceof Error ? error.message : undefined }
            await get().refresh(novelId)
            emitManuscriptEditsChanged(novelId, { reload: action === 'reject' })
        }
        return outcome
    },

    setChapterEdits: (chapterId, edits) => set((state) => {
        // The chapter keeps its place in reading order: its edits go where its first one stood.
        const at = state.edits.findIndex((edit) => edit.chapterId === chapterId)
        const others = state.edits.filter((edit) => edit.chapterId !== chapterId)
        if (at < 0) return edits.length === 0 ? state : { edits: [...others, ...edits] }
        const before = state.edits.slice(0, at).filter((edit) => edit.chapterId !== chapterId).length
        return { edits: [...others.slice(0, before), ...edits, ...others.slice(before)] }
    }),

    clear: () => set({ novelId: null, edits: [] }),
}))
