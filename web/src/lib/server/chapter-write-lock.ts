import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * One writer at a time per chapter. Writing a chapter means reading it, working out the new text
 * and what becomes of its pending Agent edits, and storing both. An Agent edit, an author's save
 * and undoing an edit each do this inside the lock, so two of them never start from the same text
 * and store their own versions one over the other. ONW runs as one server process, so a lock held
 * in memory covers every writer.
 *
 * The lock can be taken again inside itself (a save that reopens an edit), and the state lives on
 * globalThis, so that every copy of this module shares it.
 */
type LockState = {
    /** Per chapter, the promise that settles when the last queued writer is done. */
    tails: Map<string, Promise<void>>
    /** The chapters the current async call chain already holds. */
    held: AsyncLocalStorage<ReadonlySet<string>>
}

const stateKey = Symbol.for('openNovelWriter.chapterWriteLocks')
const globalState = globalThis as typeof globalThis & { [stateKey]?: LockState }
const state = globalState[stateKey] ??= { tails: new Map(), held: new AsyncLocalStorage() }

/** Run `task` once no other writer holds `chapterId`, and keep others waiting until it is done. */
export async function withChapterWriteLock<T>(chapterId: string, task: () => Promise<T>): Promise<T> {
    const held = state.held.getStore()
    if (held?.has(chapterId)) return task()

    const previous = state.tails.get(chapterId) ?? Promise.resolve()
    let release!: () => void
    const done = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.then(() => done)
    state.tails.set(chapterId, tail)
    await previous
    try {
        return await state.held.run(new Set([...(held ?? []), chapterId]), task)
    } finally {
        release()
        if (state.tails.get(chapterId) === tail) state.tails.delete(chapterId)
    }
}
