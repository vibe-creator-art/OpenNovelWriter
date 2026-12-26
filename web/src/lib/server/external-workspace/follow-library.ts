/**
 * Every external workspace holds a copy of the author's skills and of the Agent they have turned on. Whatever changes
 * one of those calls this afterwards. The module is imported when it is needed: it is built on the storage of both.
 */
export function followLibraryChange(ownerId: string) {
    void import('./workspace')
        .then(({ scheduleWorkspacesOf }) => scheduleWorkspacesOf(ownerId))
        .catch((error: unknown) => console.error('Failed to bring the external workspaces up to date:', error))
}
