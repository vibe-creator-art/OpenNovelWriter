'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { REVIEW_ACCENT, REVIEW_NEUTRAL, prefersReducedMotion } from '@/components/editor/review/review-ui'

/** Counts up to `value` when it first appears and whenever it changes. */
function useCountUp(value: number, duration = 520) {
    const [display, setDisplay] = useState(() => prefersReducedMotion() ? value : 0)
    const shownRef = useRef(display)

    useEffect(() => {
        const from = shownRef.current
        if (from === value) return
        let frame = 0
        const started = performance.now()
        const tick = (now: number) => {
            const progress = prefersReducedMotion() ? 1 : Math.min(1, (now - started) / duration)
            const next = Math.round(from + (value - from) * (1 - (1 - progress) ** 3))
            shownRef.current = next
            setDisplay(next)
            if (progress < 1) frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
        return () => cancelAnimationFrame(frame)
    }, [duration, value])

    return display
}

/** A run of values as a small filled line, with no axes: the shape of a trend, not its numbers. */
export function StatSparkline({ values, className }: { values: number[]; className?: string }) {
    const id = useId().replace(/:/g, '')
    if (values.length < 2) return null
    const width = 96
    const height = 32
    const min = Math.min(...values)
    const span = Math.max(...values) - min || 1
    const points = values.map((value, index) => ({
        x: (index / (values.length - 1)) * width,
        y: height - 3 - ((value - min) / span) * (height - 8),
    }))
    const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')
    const last = points[points.length - 1]
    return (
        <svg viewBox={`0 0 ${width} ${height}`} className={cn('h-8 w-24 overflow-visible', className)} aria-hidden="true">
            <defs>
                <linearGradient id={`spark-${id}`} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={REVIEW_ACCENT} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={REVIEW_ACCENT} stopOpacity="0" />
                </linearGradient>
            </defs>
            <path d={`${line} L ${width} ${height} L 0 ${height} Z`} fill={`url(#spark-${id})`} />
            <path d={line} fill="none" stroke={REVIEW_ACCENT} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx={last.x} cy={last.y} r="2.4" fill={REVIEW_ACCENT} />
        </svg>
    )
}

/** One small bar per day, up for words added and down for words removed. */
export function StatBars({ values, className }: { values: number[]; className?: string }) {
    if (values.length === 0) return null
    const width = 96
    const height = 32
    const peak = Math.max(1, ...values.map((value) => Math.abs(value)))
    const hasNegative = values.some((value) => value < 0)
    const baseline = hasNegative ? height / 2 : height - 1
    const reach = hasNegative ? height / 2 - 1 : height - 2
    const slot = width / values.length
    const barW = Math.max(1.5, Math.min(7, slot - 1.5))
    return (
        <svg viewBox={`0 0 ${width} ${height}`} className={cn('h-8 w-24', className)} aria-hidden="true">
            {values.map((value, index) => {
                const x = index * slot + (slot - barW) / 2
                if (value === 0) return <rect key={index} x={x} y={baseline - 1} width={barW} height={1.5} rx={0.75} fill={REVIEW_NEUTRAL} />
                const length = Math.max(2, (Math.abs(value) / peak) * reach)
                return (
                    <rect
                        key={index}
                        x={x}
                        y={value > 0 ? baseline - length : baseline}
                        width={barW}
                        height={length}
                        rx={Math.min(1.5, barW / 2)}
                        fill={value > 0 ? REVIEW_ACCENT : 'var(--muted-foreground)'}
                        opacity={value > 0 ? 0.9 : 0.55}
                    />
                )
            })}
        </svg>
    )
}

export function StatTile({
    icon,
    label,
    value,
    format = (shown) => shown.toLocaleString(),
    unit,
    detail,
    figure,
    hero = false,
    valueClassName,
}: {
    icon: ReactNode
    label: string
    value: number
    /** How the counted-up number is written. */
    format?: (shown: number) => string
    /** A short word after the number ("天"). */
    unit?: string
    detail?: string
    /** A small drawing at the tile's lower right. */
    figure?: ReactNode
    hero?: boolean
    valueClassName?: string
}) {
    const shown = useCountUp(value)
    return (
        <div className={cn(
            'relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-card px-4 py-3.5 shadow-sm',
            hero && 'border-orange-200/80 bg-gradient-to-br from-card via-card to-orange-50 dark:border-orange-900/50 dark:to-orange-950/30'
        )}>
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-md [&_svg]:h-3.5 [&_svg]:w-3.5',
                    hero ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400' : 'bg-muted text-muted-foreground'
                )}>
                    {icon}
                </span>
                <span className="truncate">{label}</span>
            </div>
            <div className="mt-2 flex items-end justify-between gap-2">
                <div className="min-w-0">
                    <div className={cn('truncate text-[26px] font-semibold leading-8 tracking-tight tabular-nums', valueClassName)}>
                        {format(shown)}
                        {unit ? <span className="ml-1 text-sm font-medium text-muted-foreground">{unit}</span> : null}
                    </div>
                    {detail ? <div className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</div> : null}
                </div>
                {figure ? <div className="shrink-0 pb-0.5">{figure}</div> : null}
            </div>
        </div>
    )
}
