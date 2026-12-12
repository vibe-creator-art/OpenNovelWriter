/**
 * The line a relation is drawn along, shared by the layout (which picks where each label sits)
 * and the edge that draws it, so both agree on where a point of the line is.
 */
export type RelationCurve = {
    sourceX: number
    sourceY: number
    targetX: number
    targetY: number
    control1X: number
    control1Y: number
    control2X: number
    control2Y: number
    distance: number
}

/** From the rim of one node to the rim of the other, leaving the wider side of the gap first. */
export function relationCurve(
    centerSourceX: number,
    centerSourceY: number,
    centerTargetX: number,
    centerTargetY: number,
    sourceRadius: number,
    targetRadius: number
): RelationCurve {
    const dx = centerTargetX - centerSourceX
    const dy = centerTargetY - centerSourceY
    const distance = Math.hypot(dx, dy) || 1
    const sourceX = centerSourceX + (dx / distance) * sourceRadius
    const sourceY = centerSourceY + (dy / distance) * sourceRadius
    const targetX = centerTargetX - (dx / distance) * targetRadius
    const targetY = centerTargetY - (dy / distance) * targetRadius
    const horizontal = Math.abs(dx) >= Math.abs(dy)
    const middleX = (sourceX + targetX) / 2
    const middleY = (sourceY + targetY) / 2
    return {
        sourceX,
        sourceY,
        targetX,
        targetY,
        control1X: horizontal ? middleX : sourceX,
        control1Y: horizontal ? sourceY : middleY,
        control2X: horizontal ? middleX : targetX,
        control2Y: horizontal ? targetY : middleY,
        distance,
    }
}

export function curvePath(curve: RelationCurve) {
    const at = (value: number) => value.toFixed(2)
    return `M ${at(curve.sourceX)} ${at(curve.sourceY)} C ${at(curve.control1X)} ${at(curve.control1Y)} ${at(curve.control2X)} ${at(curve.control2Y)} ${at(curve.targetX)} ${at(curve.targetY)}`
}

/** The point `at` (0–1) of the way along; `straight` is for lines drawn without the curve. */
export function curvePoint(curve: RelationCurve, at: number, straight = false): [number, number] {
    if (straight) {
        return [
            curve.sourceX + (curve.targetX - curve.sourceX) * at,
            curve.sourceY + (curve.targetY - curve.sourceY) * at,
        ]
    }
    const rest = 1 - at
    const a = rest * rest * rest
    const b = 3 * rest * rest * at
    const c = 3 * rest * at * at
    const d = at * at * at
    return [
        a * curve.sourceX + b * curve.control1X + c * curve.control2X + d * curve.targetX,
        a * curve.sourceY + b * curve.control1Y + c * curve.control2Y + d * curve.targetY,
    ]
}
