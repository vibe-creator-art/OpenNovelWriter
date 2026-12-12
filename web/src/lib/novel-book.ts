import { create } from 'zustand'

/** A box in window coordinates. */
export interface WindowBox {
    left: number
    top: number
    width: number
    height: number
}

/** A novel as the book that opens and closes: what its cover shows. */
export interface NovelBookCover {
    novelId: string
    title: string
    category: string | null
    coverImage: string | null
    coverCrop: string | null
}

/** Where a cover sits on the bookshelf, and the window's size when it was measured. */
export interface CoverPlace {
    box: WindowBox
    viewport: { width: number; height: number }
}

export type NovelBookTransition =
    /** From the bookshelf into the editor. */
    | { kind: 'opening'; novel: NovelBookCover; from: CoverPlace; editorReady: boolean }
    /**
     * From the editor back onto the bookshelf. `landing` is null until the
     * bookshelf has found the novel's card, and 'none' when it has no such card.
     */
    | { kind: 'closing'; novel: NovelBookCover; landing: CoverPlace | 'none' | null }

interface NovelBookState {
    transition: NovelBookTransition | null
    startOpening: (novel: NovelBookCover, from: CoverPlace) => void
    markEditorReady: (novelId: string) => void
    startClosing: (novel: NovelBookCover) => void
    setLanding: (novelId: string, landing: CoverPlace | 'none') => void
    finish: () => void
}

/**
 * Carries a novel's book between the bookshelf and the editor. The layer that
 * plays it (NovelBookLayer) sits in the root layout, so it stays up across the
 * navigation.
 */
export const useNovelBookStore = create<NovelBookState>((set, get) => ({
    transition: null,
    startOpening: (novel, from) => set({ transition: { kind: 'opening', novel, from, editorReady: false } }),
    markEditorReady: (novelId) => {
        const transition = get().transition
        if (transition?.kind === 'opening' && transition.novel.novelId === novelId) {
            set({ transition: { ...transition, editorReady: true } })
        }
    },
    startClosing: (novel) => set({ transition: { kind: 'closing', novel, landing: null } }),
    setLanding: (novelId, landing) => {
        const transition = get().transition
        if (transition?.kind === 'closing' && transition.novel.novelId === novelId) {
            set({ transition: { ...transition, landing } })
        }
    },
    finish: () => set({ transition: null }),
}))

export function novelBookCover(novel: {
    id: string
    title: string
    category: string | null
    coverImage: string | null
    coverCrop: string | null
}): NovelBookCover {
    return {
        novelId: novel.id,
        title: novel.title,
        category: novel.category,
        coverImage: novel.coverImage,
        coverCrop: novel.coverCrop,
    }
}

/** Where a cover on the bookshelf sits right now. */
export function measureCover(cover: HTMLElement): CoverPlace {
    const box = cover.getBoundingClientRect()
    return {
        box: { left: box.left, top: box.top, width: box.width, height: box.height },
        viewport: {
            width: document.documentElement.clientWidth,
            height: document.documentElement.clientHeight,
        },
    }
}

export interface BookGeometry {
    /** Size of the book once it has lifted to the middle of the window. */
    width: number
    height: number
    /** Offset from the window's centre to the cover's centre on the shelf. */
    shelfX: number
    shelfY: number
    /** The cover's size on the shelf, relative to the lifted book. */
    shelfScale: number
    /** Scale at which the lifted book's page covers the whole window. */
    fillScale: number
}

/** How much of the window's height and width the lifted book may take. */
const LIFTED_HEIGHT_SHARE = 0.64
const LIFTED_WIDTH_SHARE = 0.7
/** The page grows a little past the window so its edges end up outside it. */
const FILL_OVERSHOOT = 1.06

export function bookGeometry({ box, viewport }: CoverPlace): BookGeometry {
    const ratio = box.width / box.height
    const height = Math.min(viewport.height * LIFTED_HEIGHT_SHARE, (viewport.width * LIFTED_WIDTH_SHARE) / ratio)
    const width = height * ratio

    return {
        width,
        height,
        shelfX: box.left + box.width / 2 - viewport.width / 2,
        shelfY: box.top + box.height / 2 - viewport.height / 2,
        shelfScale: box.width / width,
        fillScale: Math.max(viewport.width / width, viewport.height / height) * FILL_OVERSHOOT,
    }
}
