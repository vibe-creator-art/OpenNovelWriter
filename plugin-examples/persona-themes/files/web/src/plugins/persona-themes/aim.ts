/** A place the pointer was, and when, in milliseconds. */
export interface Trace {
    x: number
    y: number
    at: number
}

/** How far back the pointer's way is judged. */
const MEMORY_MS = 90
/** Slower than this, in pixels per millisecond, it is looking around. */
const PASSING_SPEED = 0.35

/** The pointer's way over the last moments, with the place it is at now. */
export function follow(traces: Trace[], now: Trace) {
    return [...traces.filter(({ at }) => now.at - at < MEMORY_MS), now]
}

/** Whether the pointer goes quickly and straight at the box, so that what lies between is only passed over. */
export function headsFor(traces: Trace[], box: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>) {
    const from = traces[0]
    const to = traces[traces.length - 1]
    if (!from || to.at === from.at) return false
    const dx = to.x - from.x
    const dy = to.y - from.y
    if (Math.hypot(dx, dy) / (to.at - from.at) < PASSING_SPEED) return false
    // Where the way, carried on, is inside the box's left and right, and where inside its top and bottom.
    let enters = 0
    let leaves = Infinity
    for (const [start, step, low, high] of [
        [to.x, dx, box.left, box.right],
        [to.y, dy, box.top, box.bottom],
    ]) {
        if (step === 0) {
            if (start < low || start > high) return false
            continue
        }
        const one = (low - start) / step
        const other = (high - start) / step
        enters = Math.max(enters, Math.min(one, other))
        leaves = Math.min(leaves, Math.max(one, other))
    }
    return enters <= leaves
}
