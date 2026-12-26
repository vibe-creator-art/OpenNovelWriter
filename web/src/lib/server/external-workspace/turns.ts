/** Runs with the same key go one after another, in the order they were asked for. One that fails does not stop the next. */
export function createTurns() {
    const last = new Map<string, Promise<void>>()
    return function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
        const result = (last.get(key) ?? Promise.resolve()).then(run)
        const settled = result.then(() => {}, () => {})
        last.set(key, settled)
        void settled.then(() => {
            if (last.get(key) === settled) last.delete(key)
        })
        return result
    }
}
