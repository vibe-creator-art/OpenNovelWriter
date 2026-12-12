// Story State is shown in two places at once, the right panel and the middle view. Whichever changes it
// tells the other, so neither keeps showing what was just edited or deleted.

const STORY_STATE_CHANGED = 'onw:story-state-changed'

type StoryStateChange = { novelId: string }

export function announceStoryStateChange(novelId: string) {
    window.dispatchEvent(new CustomEvent<StoryStateChange>(STORY_STATE_CHANGED, { detail: { novelId } }))
}

/** Calls `onChange` whenever this novel's Story State changes anywhere in the page. Returns the unsubscribe. */
export function onStoryStateChange(novelId: string, onChange: () => void) {
    const listener = (event: Event) => {
        if ((event as CustomEvent<StoryStateChange>).detail?.novelId === novelId) onChange()
    }
    window.addEventListener(STORY_STATE_CHANGED, listener)
    return () => window.removeEventListener(STORY_STATE_CHANGED, listener)
}
