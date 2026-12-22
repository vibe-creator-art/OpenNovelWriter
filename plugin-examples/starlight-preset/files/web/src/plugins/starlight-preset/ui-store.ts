'use client'

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { StarlightSectionKey } from '@/plugins/starlight-preset/constants'

export type StarlightFabPosition = { x: number; y: number }

type StarlightUiState = {
    /** Whether the floating ✨ button is shown on editor pages. */
    fabVisible: boolean
    /** Saved drag position in viewport coordinates (null = default right-edge dock). */
    fabPosition: StarlightFabPosition | null
    /** Which collapsible sections are currently expanded in the floating panel. */
    expandedSections: Record<StarlightSectionKey, boolean>
    /** Preferred Starlight prompt ID when the user has multiple Starlight copies. */
    selectedPromptId: string | null
    /** Transient open state of the floating panel (not persisted across reload). */
    panelOpen: boolean
    setFabVisible: (visible: boolean) => void
    setFabPosition: (position: StarlightFabPosition | null) => void
    toggleSection: (section: StarlightSectionKey) => void
    setSelectedPromptId: (promptId: string | null) => void
    openPanel: () => void
    closePanel: () => void
    togglePanel: () => void
}

export const useStarlightUiStore = create<StarlightUiState>()(
    persist(
        (set) => ({
            fabVisible: true,
            fabPosition: null,
            expandedSections: {
                core: true,
                narrative: true,
                additional: false,
            },
            selectedPromptId: null,
            panelOpen: false,
            setFabVisible: (fabVisible) => set({ fabVisible }),
            setFabPosition: (fabPosition) => set({ fabPosition }),
            toggleSection: (section) =>
                set((state) => ({
                    expandedSections: {
                        ...state.expandedSections,
                        [section]: !state.expandedSections[section],
                    },
                })),
            setSelectedPromptId: (selectedPromptId) => set({ selectedPromptId }),
            openPanel: () => set({ panelOpen: true }),
            closePanel: () => set({ panelOpen: false }),
            togglePanel: () => set((state) => ({ panelOpen: !state.panelOpen })),
        }),
        {
            name: 'onw-plugin-starlight-preset-ui',
            partialize: (state) => ({
                fabVisible: state.fabVisible,
                fabPosition: state.fabPosition,
                expandedSections: state.expandedSections,
                selectedPromptId: state.selectedPromptId,
            }),
        }
    )
)
