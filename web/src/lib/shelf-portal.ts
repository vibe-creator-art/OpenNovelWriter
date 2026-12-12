import { create } from 'zustand'

/**
 * The way between the front pages (the homepage, signing in) and the bookshelf.
 *
 * In: the front scene's books spiral into its light and a disc of the
 * bookshelf's page opens over them. Once it covers the window the route
 * changes; the page clears when the bookshelf has its novels, while the
 * shelf's books land.
 *
 * Out: the shelf's books fly into a light at the window's centre while a page
 * comes over them, and the route changes to the homepage. There the page
 * closes as a disc into that light, and the scene's books burst out of it.
 */
export type PassageDirection = 'in' | 'out'

export interface ShelfPassage {
    direction: PassageDirection
    /** The account is signed out once the bookshelf is left behind. */
    signOut: boolean
    /** The page it leads to is up under the cover. */
    ready: boolean
    /** The cover is clearing off that page. */
    revealing: boolean
}

interface ShelfPortalState {
    passage: ShelfPassage | null
    enter: () => void
    leave: (options: { signOut: boolean }) => void
    /** Told by the page a passage leads to; one for the other direction is dropped. */
    markReady: (direction: PassageDirection) => void
    reveal: () => void
    finish: () => void
}

/**
 * The layer that plays a passage (ShelfPortalLayer) sits in the root layout,
 * so it stays up across the navigation.
 */
export const useShelfPortalStore = create<ShelfPortalState>((set, get) => ({
    passage: null,
    enter: () => {
        if (!get().passage) set({ passage: { direction: 'in', signOut: false, ready: false, revealing: false } })
    },
    leave: ({ signOut }) => {
        if (!get().passage) set({ passage: { direction: 'out', signOut, ready: false, revealing: false } })
    },
    markReady: (direction) => {
        const passage = get().passage
        if (passage && passage.direction === direction && !passage.ready) set({ passage: { ...passage, ready: true } })
    },
    reveal: () => {
        const passage = get().passage
        if (passage && !passage.revealing) set({ passage: { ...passage, revealing: true } })
    },
    finish: () => set({ passage: null }),
}))
