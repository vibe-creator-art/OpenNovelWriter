export type Direction = 'up' | 'down' | 'left' | 'right'

/** The parts of a DOMRect this looks at. */
type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>

/** How far apart two spans are; 0 when they overlap. */
function gap(aStart: number, aEnd: number, bStart: number, bEnd: number) {
    return Math.max(0, Math.max(aStart, bStart) - Math.min(aEnd, bEnd))
}

/**
 * The entry next to `from` in a direction, by where the entries really are on screen, so the same
 * keys work in a list, a grid, a fan or a row of strips. -1 when there is none.
 */
export function neighbour(boxes: (Box | null)[], from: number, direction: Direction) {
    const origin = boxes[from]
    if (!origin) return -1
    const vertical = direction === 'up' || direction === 'down'
    let best = -1
    let bestScore = Infinity
    boxes.forEach((box, index) => {
        if (!box || index === from) return
        const dx = box.left + box.width / 2 - origin.left - origin.width / 2
        const dy = box.top + box.height / 2 - origin.top - origin.height / 2
        const along = direction === 'up' ? -dy : direction === 'down' ? dy : direction === 'left' ? -dx : dx
        const aside = vertical
            ? gap(origin.left, origin.right, box.left, box.right)
            : gap(origin.top, origin.bottom, box.top, box.bottom)
        const shift =
            direction === 'up'
                ? origin.bottom - box.bottom
                : direction === 'down'
                  ? box.top - origin.top
                  : direction === 'left'
                    ? origin.right - box.right
                    : box.left - origin.left
        const size = vertical ? Math.min(origin.height, box.height) : Math.min(origin.width, box.width)
        // A row that is only longer than this one, or a little indented, is not to the right of it.
        if (along <= 1 || shift < size * 0.35 || aside > along * 2.5) return
        const score = along + aside * 2 + Math.abs(vertical ? dx : dy) * 0.1
        if (score < bestScore) {
            bestScore = score
            best = index
        }
    })
    return best
}
