import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { applyAppColorTheme } from '@/lib/app-theme'
import { useAppThemeStore } from '@/lib/app-theme-store'
import { applyPersona, DEFAULT_PAPERS, PERSONA_STORAGE_KEY, removePersona } from './apply'
import { isSkinId, type Paper, type SkinId } from './types'

interface PersonaState {
    /** Null keeps the app's own look. */
    skin: SkinId | null
    papers: Partial<Record<SkinId, Paper>>
    /** Interface sounds. */
    sound: boolean
    /** The chooser has been answered once, so it no longer opens by itself. */
    seen: boolean
    hydrated: boolean
    chooserOpen: boolean
    menuOpen: boolean
    setSkin: (skin: SkinId | null) => void
    setPaper: (paper: Paper) => void
    setSound: (sound: boolean) => void
    setChooserOpen: (open: boolean) => void
    setMenuOpen: (open: boolean) => void
}

export function paperOf(state: Pick<PersonaState, 'papers'>, skin: SkinId): Paper {
    return state.papers[skin] ?? DEFAULT_PAPERS[skin]
}

function show(state: Pick<PersonaState, 'skin' | 'papers'>) {
    if (typeof document === 'undefined') return
    if (state.skin) {
        applyPersona(state.skin, paperOf(state, state.skin))
        return
    }
    if (!document.documentElement.dataset.persona) return
    removePersona()
    applyAppColorTheme(useAppThemeStore.getState().colorTheme)
}

export const usePersonaStore = create<PersonaState>()(
    persist(
        (set, get) => ({
            skin: null,
            papers: {},
            sound: false,
            seen: false,
            hydrated: false,
            chooserOpen: false,
            menuOpen: false,
            setSkin: (skin) => {
                set({ skin, seen: true })
                show(get())
            },
            setPaper: (paper) => {
                const { skin, papers } = get()
                if (!skin) return
                set({ papers: { ...papers, [skin]: paper } })
                show(get())
            },
            setSound: (sound) => set({ sound }),
            setChooserOpen: (chooserOpen) => set(chooserOpen ? { chooserOpen } : { chooserOpen, seen: true }),
            setMenuOpen: (menuOpen) => set({ menuOpen }),
        }),
        {
            name: PERSONA_STORAGE_KEY,
            partialize: ({ skin, papers, sound, seen }) => ({ skin, papers, sound, seen }),
            merge: (stored, current) => {
                const saved = (stored ?? {}) as Partial<PersonaState>
                return { ...current, ...saved, skin: isSkinId(saved.skin) ? saved.skin : null, hydrated: true }
            },
            onRehydrateStorage: () => (state) => {
                if (state) show(state)
            },
        },
    ),
)

/** The theme in use; null for the app's own look, and until the page has hydrated. */
export function usePersonaSkin(): SkinId | null {
    return usePersonaStore((state) => state.skin)
}

/** The app's light or dark, as the page really shows it. */
export function usePersonaColorMode(colorTheme: string): 'light' | 'dark' {
    return usePersonaStore((state) => (state.skin ? paperOf(state, state.skin) : colorTheme === 'dark' ? 'dark' : 'light'))
}
