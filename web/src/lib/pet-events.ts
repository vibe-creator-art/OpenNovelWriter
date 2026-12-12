/** Fired when the author's pet library changed (the Agent installed or replaced a pet). */
export const PETS_CHANGED_EVENT = 'onw:pets-changed'

export function dispatchPetsChanged() {
    if (typeof window === 'undefined') return
    window.dispatchEvent(new Event(PETS_CHANGED_EVENT))
}
