// The saves of editors that closed (a library, the terms list): usually one, and over in a moment.
let closing: Promise<void> = Promise.resolve()

/**
 * Resolves once every editor that closed has saved what was typed in it. An editor loads its items
 * after that: opened again at once, it would otherwise show the text from before the save, and the
 * next edit would write that text back.
 */
export function closingSave() {
    return closing
}

/**
 * Decides when an editor that saves by itself sends its draft: some time after the author stops
 * typing, or at once when something is about to take the editor away from the item.
 *
 * `saveChanges` sends what the editor holds now and resolves to whether it was saved, or returns
 * null when there is nothing to save. Only one save runs at a time, so an older one can never
 * arrive after a newer one and overwrite it.
 */
export function createDraftSaver(saveChanges: () => Promise<boolean> | null) {
    let pause: ReturnType<typeof setTimeout> | undefined
    // A save, or a reading of what is saved.
    let running: Promise<unknown> | null = null
    // The pause ended while something was running: the save starts when that is done.
    let due = false

    const cancel = () => {
        clearTimeout(pause)
        due = false
    }

    const run = <T,>(request: Promise<T>) => {
        const done = request.finally(() => {
            running = null
            if (!due) return
            due = false
            save()
        })
        running = done
        return done
    }

    const save = () => {
        const saving = saveChanges()
        return saving && run(saving)
    }

    const flush = async () => {
        cancel()
        for (;;) {
            if (running) {
                await running
                continue
            }
            const saving = save()
            if (!saving) return true
            if (!(await saving)) return false
        }
    }

    return {
        /** Hands over a newer `saveChanges`: a component has another one with every render. */
        saveWith(next: typeof saveChanges) {
            saveChanges = next
        },
        /** Saves once `delay` milliseconds have passed without another call. */
        schedule(delay: number) {
            cancel()
            pause = setTimeout(() => {
                if (running) due = true
                else save()
            }, delay)
        },
        /**
         * Runs `load`, which reads what is saved anew, once no save is running. Saves wait for it in
         * turn: an answer from before a save would otherwise take back what that save stored.
         */
        async reload(load: () => Promise<void>) {
            while (running) await running
            await run(load())
        },
        /** Drops the save that is waiting. The draft can still be saved later. */
        cancel,
        /** Saves now, until nothing typed is left. Resolves to false when a save failed. */
        flush,
        /** Saves what is left while the editor closes, which does not wait for it. */
        close() {
            closing = Promise.allSettled([closing, flush()]).then(() => undefined)
        },
    }
}
