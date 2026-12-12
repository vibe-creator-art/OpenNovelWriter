import { create } from 'zustand'

/** A failed single-turn model run, shown in a dialog until dismissed. */
export type AiRunFailure = {
    model: { name: string; connectionName: string }
    /** The error the run ended with. */
    message: string
}

type AiRunUiState = {
    failure: AiRunFailure | null
    showFailure: (failure: AiRunFailure) => void
    hideFailure: () => void
}

export const useAiRunUiStore = create<AiRunUiState>()((set) => ({
    failure: null,
    showFailure: (failure) => set({ failure }),
    hideFailure: () => set({ failure: null }),
}))
