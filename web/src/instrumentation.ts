/**
 * Next.js instrumentation hook — runs once per server startup (`next dev` /
 * `next start`). We sweep orphan image files on boot and then on a slow
 * interval, so references dropped while the server is up (deleted chats /
 * agent sessions) are reclaimed without waiting for a restart. The external
 * workspaces get the rules and skills of the version that starts, and its port.
 */
const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return

    const { runImageGcSweep } = await import('@/lib/server/image-gc')
    await runImageGcSweep('startup')
    setInterval(() => void runImageGcSweep('periodic'), SWEEP_INTERVAL_MS).unref?.()

    const { refreshAllWorkspaces } = await import('@/lib/server/external-workspace/workspace')
    void refreshAllWorkspaces()
}
