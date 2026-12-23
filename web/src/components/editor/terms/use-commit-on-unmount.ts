import { useEffectEvent, useLayoutEffect } from 'react'

/**
 * For a field that keeps its own draft until it loses the focus. A click beside the panel or the
 * browser's back button takes the field away while it still has the focus, and React reports no
 * blur for a field that is gone. So it commits what it holds as it goes.
 */
export function useCommitOnUnmount(commit: () => void) {
    const commitAsItGoes = useEffectEvent(commit)
    // A layout effect, to come before the save with which the terms list closes.
    useLayoutEffect(() => () => commitAsItGoes(), [])
}
