/** Fired after the user changes connections or their models (added, removed, shown, hidden). */
export const MODELS_CHANGED_EVENT = 'onw:models-changed'

export function dispatchModelsChangedEvent() {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent(MODELS_CHANGED_EVENT))
}
