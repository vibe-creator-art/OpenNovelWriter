import { create } from 'zustand'

import type { StoryStateSnapshot } from '@/lib/story-state-model'

// What the Story State tab was showing, per novel. The tab is unmounted whenever another tab of the
// right panel is shown (handing a fact to the Agent switches to the Agent tab), so this is kept
// outside it: coming back finds the same view, the same open card at the same moment, and the last
// snapshot on screen at once while a fresh one loads.

export const STORY_STATE_PANEL_VIEWS = ['entities', 'timeline', 'pending'] as const
export type StoryStatePanelView = (typeof STORY_STATE_PANEL_VIEWS)[number]

export type StoryStatePanelPlace = {
    view: StoryStatePanelView
    openEntityId: string | null
    /** The moment the entity cards are read at; null for now. Shared by every card. */
    atMomentId: string | null
    openMomentId: string | null
    /** The one fact whose detail is open, wherever it is shown. */
    openFactId: string | null
    /** Kinds folded in the list of entities. */
    foldedKinds: string[]
}

/** The update of the novel's embeddings started from the pending list. It runs on when the tab closes. */
export type StoryEmbeddingRun =
    | { status: 'running' }
    | { status: 'done'; updated: number }
    | { status: 'failed'; detail: string }

const DEFAULT_PLACE: StoryStatePanelPlace = {
    view: 'entities',
    openEntityId: null,
    atMomentId: null,
    openMomentId: null,
    openFactId: null,
    foldedKinds: [],
}

type StoryStatePanelState = {
    places: Record<string, StoryStatePanelPlace>
    snapshots: Record<string, StoryStateSnapshot>
    embeddingRuns: Record<string, StoryEmbeddingRun | undefined>
    updatePlace: (novelId: string, patch: Partial<StoryStatePanelPlace>) => void
    setSnapshot: (novelId: string, snapshot: StoryStateSnapshot) => void
    setEmbeddingRun: (novelId: string, run: StoryEmbeddingRun | undefined) => void
}

export const useStoryStatePanelStore = create<StoryStatePanelState>()((set) => ({
    places: {},
    snapshots: {},
    embeddingRuns: {},
    updatePlace: (novelId, patch) =>
        set((state) => ({ places: { ...state.places, [novelId]: { ...(state.places[novelId] ?? DEFAULT_PLACE), ...patch } } })),
    setSnapshot: (novelId, snapshot) => set((state) => ({ snapshots: { ...state.snapshots, [novelId]: snapshot } })),
    setEmbeddingRun: (novelId, run) => set((state) => ({ embeddingRuns: { ...state.embeddingRuns, [novelId]: run } })),
}))

export function useStoryStatePlace(novelId: string): StoryStatePanelPlace {
    return useStoryStatePanelStore((state) => state.places[novelId] ?? DEFAULT_PLACE)
}
