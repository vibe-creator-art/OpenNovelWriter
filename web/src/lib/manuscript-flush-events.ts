export const MANUSCRIPT_FLUSH_REQUESTED_EVENT = 'onw:manuscript-flush-requested'

export type ManuscriptFlushRequestedDetail = {
    /** A save of unsaved text. It rejects when that text could not be stored. */
    register: (task: Promise<void>) => void
}

/** What a `ManuscriptNotSavedError` says. A paused Agent queue keeps only this text as its reason. */
export const MANUSCRIPT_NOT_SAVED_MESSAGE = 'The manuscript could not be saved.'

/** Text the author typed could not be stored, so anything reading the stored manuscript would read older text. */
export class ManuscriptNotSavedError extends Error {
    constructor(options?: ErrorOptions) {
        super(MANUSCRIPT_NOT_SAVED_MESSAGE, options)
        this.name = 'ManuscriptNotSavedError'
    }
}

/**
 * Ask every open chapter editor to save its unsaved text now. Returns a promise for those saves, or
 * undefined when nothing was unsaved, so a caller with nothing to wait for can carry on at once.
 * The promise rejects with a `ManuscriptNotSavedError` when a save failed: the caller must not go
 * on to read the stored text. The unsaved text stays in its editor, and the next request saves it.
 */
export function requestManuscriptFlush(): Promise<void> | undefined {
    if (typeof window === 'undefined') return undefined

    const tasks: Promise<void>[] = []
    window.dispatchEvent(new CustomEvent<ManuscriptFlushRequestedDetail>(MANUSCRIPT_FLUSH_REQUESTED_EVENT, {
        detail: {
            register: (task) => {
                tasks.push(task)
            },
        },
    }))
    if (tasks.length === 0) return undefined
    return Promise.all(tasks).then(() => undefined, (error: unknown) => {
        throw new ManuscriptNotSavedError({ cause: error })
    })
}
