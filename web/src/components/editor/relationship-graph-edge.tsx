'use client'

import {
    BaseEdge,
    EdgeLabelRenderer,
    useStore,
    type EdgeProps,
} from '@xyflow/react'
import { cn } from '@/lib/utils'
import { curvePath, curvePoint, relationCurve } from '@/components/editor/relationship-graph-geometry'
import type { TermGraphEdge } from '@/components/editor/relationship-graph-types'

function wavePath(
    sourceX: number,
    sourceY: number,
    targetX: number,
    targetY: number,
    distance: number
) {
    const dx = targetX - sourceX
    const dy = targetY - sourceY
    const normalX = -dy / distance
    const normalY = dx / distance
    const cycles = Math.max(2, Math.min(6, Math.round(distance / 115)))
    const samples = cycles * 16
    const amplitude = Math.min(9, Math.max(6, distance / 50))
    const points = [`M ${sourceX.toFixed(2)} ${sourceY.toFixed(2)}`]

    for (let index = 1; index <= samples; index += 1) {
        const progress = index / samples
        const envelope = Math.sin(Math.PI * progress)
        const offset = Math.sin(progress * cycles * Math.PI * 2) * amplitude * envelope
        const x = sourceX + dx * progress + normalX * offset
        const y = sourceY + dy * progress + normalY * offset
        points.push(`L ${x.toFixed(2)} ${y.toFixed(2)}`)
    }
    return points.join(' ')
}

/**
 * One relation. Its colour is the relation's kind; a tie between the story's central terms is a
 * heavier, flowing line. A relation that runs one way ends in an arrow; a mutual one has none.
 */
export function RelationshipGraphEdge({
    sourceX,
    sourceY,
    targetX,
    targetY,
    markerEnd,
    interactionWidth,
    style,
    data,
}: EdgeProps<TermGraphEdge>) {
    // Labels are drawn in graph space, so they shrink with the view; this keeps them readable.
    const view = useStore((state) => {
        const zoom = state.transform[2]
        return {
            close: zoom >= 1.05,
            readable: zoom >= 0.4,
            labelScale: Math.round(Math.min(1.9, Math.max(1, 0.92 / zoom)) * 10) / 10,
        }
    }, (a, b) => a.close === b.close && a.readable === b.readable && a.labelScale === b.labelScale)
    const curve = relationCurve(
        sourceX,
        sourceY,
        targetX,
        targetY,
        (data?.sourceSize ?? 54) / 2 + 3,
        (data?.targetSize ?? 54) / 2 + (markerEnd ? 5 : 3)
    )

    const highlighted = data?.highlighted ?? false
    const selectionActive = data?.selectionActive ?? false
    const emphasis = data?.emphasis ?? 'normal'
    const isCore = emphasis === 'core'
    const isImportant = emphasis === 'important'
    const color = data?.color ?? 'var(--muted-foreground)'
    const path = isCore
        ? wavePath(curve.sourceX, curve.sourceY, curve.targetX, curve.targetY, Math.hypot(curve.targetX - curve.sourceX, curve.targetY - curve.sourceY) || 1)
        : curvePath(curve)
    const [labelX, labelY] = curvePoint(curve, data?.labelAt ?? 0.5, isCore)

    let opacity = isCore ? 0.95 : isImportant ? 0.82 : 0.6
    if (selectionActive) opacity = highlighted ? 1 : 0.07
    let strokeWidth = isCore ? 3 : isImportant ? 2.1 : 1.5
    if (highlighted) strokeWidth += 0.9

    const showLabel = Boolean(data?.label) && (
        highlighted
        || (!selectionActive && (view.close || (view.readable && (data?.sparse ?? false))))
    )

    return (
        <>
            {(isCore || isImportant || highlighted) && (
                <path
                    d={path}
                    fill="none"
                    stroke={color}
                    strokeLinecap="round"
                    strokeWidth={isCore ? 14 : 8}
                    opacity={opacity * (isCore ? 0.3 : 0.16)}
                    className="onw-relationship-energy-glow"
                    pointerEvents="none"
                />
            )}
            <BaseEdge
                path={path}
                markerEnd={markerEnd}
                interactionWidth={interactionWidth}
                style={{
                    ...style,
                    opacity,
                    stroke: color,
                    strokeWidth,
                    strokeLinecap: 'round',
                    transition: 'opacity 200ms ease, stroke-width 200ms ease',
                }}
            />
            {isCore && (
                <path
                    d={path}
                    fill="none"
                    stroke="#ffffff"
                    strokeDasharray="4 12"
                    strokeLinecap="round"
                    strokeWidth={1.6}
                    opacity={opacity * 0.9}
                    className="onw-relationship-energy-flow"
                    pointerEvents="none"
                    aria-hidden="true"
                    style={{ color, animationDelay: `${data?.motionDelayMs ?? 0}ms` }}
                />
            )}
            {showLabel && (
                <EdgeLabelRenderer>
                    <div
                        className={cn(
                            'nodrag nopan pointer-events-none absolute flex items-center gap-1 whitespace-nowrap rounded-full border bg-card/95 px-1.5 py-[1px] text-[10.5px] font-medium leading-4 text-foreground/85 shadow-sm transition-opacity duration-200',
                            highlighted && 'z-10 border-foreground/20 text-foreground shadow-md'
                        )}
                        style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px) scale(${view.labelScale})` }}
                    >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                        {highlighted ? data?.label : data?.shortLabel}
                    </div>
                </EdgeLabelRenderer>
            )}
        </>
    )
}
