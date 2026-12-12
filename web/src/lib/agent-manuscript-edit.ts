/** What an edit_chapter_content call leaves for the conversation to show. */
export type ManuscriptEditToolResult = {
    chapterId: string
    /**
     * The chapter's pending records once the call has saved. Empty when the call undid what was
     * pending, so nothing is left to review.
     */
    editIds: string[]
    /** Hunks of the call that matched nothing and were not written. */
    failedCount: number
}

export function findManuscriptEditPayload(value: unknown, depth = 0): ManuscriptEditToolResult | null {
    if (!value || depth > 6) return null
    if (typeof value === 'object') {
        const record = value as Record<string, unknown>
        if (Array.isArray(record.applied) && typeof record.chapterId === 'string') {
            return {
                chapterId: record.chapterId,
                editIds: (record.applied as unknown[])
                    .map((item) => (item as Record<string, unknown> | null)?.id)
                    .filter((id): id is string => typeof id === 'string'),
                failedCount: typeof record.failedCount === 'number' ? record.failedCount : 0,
            }
        }
        for (const child of Object.values(record)) {
            const found = findManuscriptEditPayload(child, depth + 1)
            if (found) return found
        }
        return null
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
        try {
            return findManuscriptEditPayload(JSON.parse(trimmed), depth + 1)
        } catch {
            return null
        }
    }
    return null
}
