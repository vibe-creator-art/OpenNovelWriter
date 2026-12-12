import { create } from 'zustand'

export const INFO_PANEL_TABS = ['agent', 'materials', 'storyState'] as const
export type InfoPanelTab = (typeof INFO_PANEL_TABS)[number]

/** Text on its way into one novel's Agent message box. */
export type AgentComposerInsert = { novelId: string; text: string }

type InfoPanelState = {
    activeTab: InfoPanelTab
    // Which material doc is open in the Materials tab, per novel. Kept here (not
    // in the tab component) so it survives the component unmounting when the user
    // switches to another tab and comes back.
    materialsOpenId: Record<string, string | null>
    // Kept here because the Agent panel is not mounted while another tab is shown: it takes the
    // text once it is open and has its message box.
    agentComposerInsert: AgentComposerInsert | null
    setActiveTab: (tab: InfoPanelTab) => void
    setMaterialsOpenId: (novelId: string, id: string | null) => void
    /** Add text to the end of the Agent tab's message box, and show the Agent tab. */
    insertIntoAgentComposer: (novelId: string, text: string) => void
    clearAgentComposerInsert: () => void
}

/** A message box's text with more added at its end, after a blank line when it already holds something. */
export function appendToComposerDraft(draft: string, text: string): string {
    const kept = draft.trimEnd()
    return kept ? `${kept}\n\n${text}` : text
}

export const useInfoPanelStore = create<InfoPanelState>()((set) => ({
    activeTab: 'agent',
    materialsOpenId: {},
    agentComposerInsert: null,
    setActiveTab: (activeTab) => set({ activeTab }),
    setMaterialsOpenId: (novelId, id) =>
        set((state) => ({ materialsOpenId: { ...state.materialsOpenId, [novelId]: id } })),
    insertIntoAgentComposer: (novelId, text) =>
        set((state) => {
            const waiting = state.agentComposerInsert?.novelId === novelId ? state.agentComposerInsert.text : ''
            return { agentComposerInsert: { novelId, text: appendToComposerDraft(waiting, text) }, activeTab: 'agent' }
        }),
    clearAgentComposerInsert: () => set({ agentComposerInsert: null }),
}))
