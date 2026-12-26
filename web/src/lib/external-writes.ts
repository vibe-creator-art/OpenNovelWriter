import { externalWorkspaceApi } from '@/lib/api'
import { dispatchNovelRefreshRequested } from '@/lib/novel-refresh-events'

const INTERVAL_MS = 3000

/**
 * An agent outside ONW writes on the server, and no page is told of it. So an open editor asks, as long as it can be
 * seen, how often that has happened, and when the number is another one has everything load again, as after a tool of
 * ONW's own Agent. Returns what ends it.
 */
export function watchExternalWrites(novelId: string) {
    /** The last answer: null when the novel has no external workspace, undefined before the first one. */
    let known: number | null | undefined
    let asking = false
    let stopped = false

    const ask = async () => {
        if (asking || document.visibilityState === 'hidden') return
        asking = true
        try {
            const writes = await externalWorkspaceApi.countWrites(novelId)
            if (stopped) return
            if (known !== undefined && writes !== null && writes !== known) dispatchNovelRefreshRequested({ novelId, source: 'agent' })
            known = writes
        } catch {
            // ONW may be starting again. The next answer tells what was missed.
        } finally {
            asking = false
        }
    }

    void ask()
    // Without a workspace there is nothing to wait for. One is made on the bookshelf, so coming back is when to look.
    const timer = window.setInterval(() => {
        if (known !== null) void ask()
    }, INTERVAL_MS)
    document.addEventListener('visibilitychange', ask)
    window.addEventListener('focus', ask)
    return () => {
        stopped = true
        window.clearInterval(timer)
        document.removeEventListener('visibilitychange', ask)
        window.removeEventListener('focus', ask)
    }
}
