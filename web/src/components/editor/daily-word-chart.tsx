'use client'

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { NovelWritingDay } from '@/lib/api'
import {
    columnPath,
    dateKeyToUtc,
    estimateTextWidth,
    monotonePath,
    niceTicks,
    placeAxisLabels,
    playEntrance,
    REVIEW_REMOVED,
    tickFormatter,
    useTweenedNumber,
    weekdayIndex,
} from '@/components/editor/review/chart-utils'
import { shiftDateKey } from '@/components/editor/review/review-data'
import {
    REVIEW_ACCENT,
    REVIEW_NEUTRAL,
    REVIEW_TOOLTIP_CLASS,
    formatSigned,
    useElementSize,
} from '@/components/editor/review/review-ui'
import { cn } from '@/lib/utils'

// ---------------------------------------------------------------------------------------------
// Daily net change, one bar per calendar day.
// ---------------------------------------------------------------------------------------------

/** Narrowest slot one bar may take: a 2px bar and a 2px gap. Below it, days are grouped. */
const MIN_SLOT = 4
const GUTTER = 40
const RIGHT_PAD = 4
/** Room above the plot for the readout (HTML laid over the SVG). */
const READOUT_H = 50
const AXIS_H = 20

type DayPoint = { dateKey: string; net: number; ending: number; recorded: boolean }
type Bucket = { startKey: string; endKey: string; net: number; ending: number; recorded: boolean }
type Unit = 'day' | 'week' | 'month'

/** Every calendar day from `fromKey` to `toKey`; a day without a record keeps the total it was left at. */
function buildDayPoints(days: NovelWritingDay[], fromKey: string, toKey: string): DayPoint[] {
    const byKey = new Map(days.map((day) => [day.dateKey, day]))
    let before: NovelWritingDay | null = null
    let earliest: NovelWritingDay | null = null
    for (const day of days) {
        if (day.dateKey < fromKey && (!before || day.dateKey > before.dateKey)) before = day
        if (!earliest || day.dateKey < earliest.dateKey) earliest = day
    }
    // Before the first record, the manuscript held what that first day started from.
    let running = before ? before.endingWordCount : earliest ? earliest.endingWordCount - earliest.netWordCount : 0
    const points: DayPoint[] = []
    for (let key = fromKey; key <= toKey; key = shiftDateKey(key, 1)) {
        const record = byKey.get(key)
        if (record) running = record.endingWordCount
        points.push({ dateKey: key, net: record?.netWordCount ?? 0, ending: running, recorded: Boolean(record) })
    }
    return points
}

/** The finest grouping whose bars still get MIN_SLOT each. */
function chooseUnit(dayCount: number, plotWidth: number): Unit {
    if (plotWidth / dayCount >= MIN_SLOT) return 'day'
    if (plotWidth / (dayCount / 7 + 1) >= MIN_SLOT) return 'week'
    return 'month'
}

function bucketKeyOf(dateKey: string, unit: Unit) {
    if (unit === 'day') return dateKey
    if (unit === 'month') return dateKey.slice(0, 7)
    return shiftDateKey(dateKey, -weekdayIndex(dateKey))
}

function groupPoints(points: DayPoint[], unit: Unit): Bucket[] {
    const buckets: Bucket[] = []
    let currentKey = ''
    for (const point of points) {
        const key = bucketKeyOf(point.dateKey, unit)
        const last = buckets[buckets.length - 1]
        if (last && key === currentKey) {
            last.endKey = point.dateKey
            last.net += point.net
            last.ending = point.ending
            last.recorded = last.recorded || point.recorded
        } else {
            buckets.push({ startKey: point.dateKey, endKey: point.dateKey, net: point.net, ending: point.ending, recorded: point.recorded })
            currentKey = key
        }
    }
    return buckets
}

function netColor(value: number) {
    if (value > 0) return REVIEW_ACCENT
    if (value < 0) return REVIEW_REMOVED
    return REVIEW_NEUTRAL
}

/**
 * Net words per calendar day from `fromKey` to `toKey` as bars around a zero baseline, with the
 * running total as a slim line above them on its own scale. Fills its parent.
 * `days` is the whole history: the window's starting total comes from the days before it.
 */
export function DailyWordChart({
    days,
    fromKey,
    toKey,
    summaryLabel,
    className,
}: {
    days: NovelWritingDay[]
    fromKey: string
    toKey: string
    /** Names the window in the readout while nothing is hovered, e.g. "Last 30 days". */
    summaryLabel: string
    className?: string
}) {
    const plotRef = useRef<HTMLDivElement>(null)
    const size = useElementSize(plotRef)
    const points = useMemo(() => buildDayPoints(days, fromKey, toKey), [days, fromKey, toKey])
    const unit = chooseUnit(points.length, size.width - GUTTER - RIGHT_PAD)
    const buckets = useMemo(() => groupPoints(points, unit), [points, unit])
    const activeDays = useMemo(() => points.filter((point) => point.net !== 0).length, [points])

    return (
        <div ref={plotRef} className={cn('relative min-h-[180px]', className)}>
            {size.width > 0 && size.height > 0 && buckets.length > 0 ? (
                <ChartScene
                    key={`${fromKey}|${unit}`}
                    buckets={buckets}
                    unit={unit}
                    width={size.width}
                    height={size.height}
                    summaryLabel={summaryLabel}
                    activeDays={activeDays}
                />
            ) : null}
        </div>
    )
}

function ChartScene({
    buckets,
    unit,
    width,
    height,
    summaryLabel,
    activeDays,
}: {
    buckets: Bucket[]
    unit: Unit
    width: number
    height: number
    summaryLabel: string
    activeDays: number
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
    const svgRef = useRef<SVGSVGElement>(null)
    const [hover, setHover] = useState<number | null>(null)

    const formats = useMemo(() => ({
        day: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' }),
        short: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
        month: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', timeZone: 'UTC' }),
        monthLong: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }),
    }), [locale])

    const layout = useMemo(() => {
        const left = GUTTER
        const right = width - RIGHT_PAD
        const slot = (right - left) / buckets.length
        const barW = Math.min(16, Math.max(1.5, Math.min(slot - 2, slot * 0.66)))
        const centers = buckets.map((_, index) => left + (index + 0.5) * slot)

        const stripTop = READOUT_H
        const stripH = Math.round(Math.min(44, Math.max(26, height * 0.15)))
        const stripBottom = stripTop + stripH
        const barsTop = stripBottom + 12
        const barsBottom = Math.max(barsTop + 32, height - AXIS_H)

        // The running total gets its own small scale, with room above it for the latest value.
        const totals = buckets.map((bucket) => bucket.ending)
        const minTotal = Math.min(...totals)
        const maxTotal = Math.max(...totals)
        const lineTop = stripTop + 15
        const lineBottom = stripBottom - 3
        const totalY = (value: number) => maxTotal === minTotal
            ? (lineTop + lineBottom) / 2
            : lineBottom - ((value - minTotal) / (maxTotal - minTotal)) * (lineBottom - lineTop)
        const linePoints = buckets.map((bucket, index) => ({ x: centers[index], y: totalY(bucket.ending) }))
        const linePath = monotonePath(linePoints)
        const lastPoint = linePoints[linePoints.length - 1]
        const areaPath = linePoints.length > 1
            ? `${linePath} L ${lastPoint.x} ${stripBottom} L ${linePoints[0].x} ${stripBottom} Z`
            : ''

        // Net change: one scale from the most removed to the most added, with zero inside it.
        const nets = buckets.map((bucket) => bucket.net)
        const maxNet = Math.max(0, ...nets)
        const minNet = Math.min(0, ...nets)
        const hasChange = maxNet > 0 || minNet < 0
        const hi = hasChange ? maxNet * 1.08 : 1
        const lo = hasChange ? minNet * 1.08 : 0
        const netY = (value: number) => barsBottom - ((value - lo) / (hi - lo)) * (barsBottom - barsTop)
        const zeroY = netY(0)
        const bars = buckets.map((bucket, index) => {
            if (bucket.net === 0) return null
            const raw = netY(bucket.net)
            // A day of a handful of words still shows as a sliver.
            const tipY = bucket.net > 0 ? Math.min(raw, zeroY - 1.5) : Math.max(raw, zeroY + 1.5)
            return { up: bucket.net > 0, d: columnPath(centers[index] - barW / 2, barW, zeroY, tipY) }
        })
        const tickValues = hasChange ? niceTicks(lo, hi, 3) : [0]
        const formatTick = tickFormatter(locale, tickValues)
        const yTicks = tickValues.map((value) => ({ value, y: netY(value), label: formatTick(value) }))

        const first = buckets[0]
        const last = buckets[buckets.length - 1]
        const spanDays = (dateKeyToUtc(last.endKey).getTime() - dateKeyToUtc(first.startKey).getTime()) / 86_400_000
        const axisFormat = unit === 'month' || spanDays > 200 ? formats.month : formats.short
        const sampleW = estimateTextWidth(axisFormat.format(dateKeyToUtc(last.startKey)))
        const count = Math.min(buckets.length, Math.max(2, Math.floor((right - left) / (sampleW + 40)) + 1))
        const indexes = count <= 1
            ? [buckets.length - 1]
            : Array.from(new Set(Array.from({ length: count }, (_, i) => Math.round((i * (buckets.length - 1)) / (count - 1)))))
        const xLabels = placeAxisLabels(
            indexes.map((index) => ({ x: centers[index], text: axisFormat.format(dateKeyToUtc(buckets[index].startKey)) })),
            left,
            width
        )

        return {
            left, right, slot, centers, stripTop, stripBottom, barsTop, barsBottom, lineTop, lineBottom,
            linePoints, linePath, areaPath, zeroY, bars, yTicks, xLabels,
        }
    }, [buckets, formats, height, locale, unit, width])

    useEffect(() => playEntrance(svgRef.current), [])

    const active = hover === null ? null : buckets[hover]
    const netValue = active ? active.net : buckets.reduce((sum, bucket) => sum + bucket.net, 0)
    const totalValue = active ? active.ending : buckets[buckets.length - 1].ending
    // Counts up on arrival, then follows the pointer quickly.
    const netShown = useTweenedNumber(netValue, hover === null ? 700 : 260, 0)
    const totalShown = useTweenedNumber(totalValue, hover === null ? 700 : 260, 0)

    const bucketLabel = (bucket: Bucket) => {
        if (unit === 'day') return formats.day.format(dateKeyToUtc(bucket.startKey))
        if (unit === 'month') return formats.monthLong.format(dateKeyToUtc(bucket.startKey))
        return `${formats.short.format(dateKeyToUtc(bucket.startKey))} – ${formats.short.format(dateKeyToUtc(bucket.endKey))}`
    }
    const caption = active ? bucketLabel(active) : `${summaryLabel} · ${t('activeDays', { count: activeDays })}`

    const indexAt = (clientX: number, element: Element) => {
        const rect = element.getBoundingClientRect()
        const index = Math.floor((clientX - rect.left - layout.left) / layout.slot)
        return Math.max(0, Math.min(buckets.length - 1, index))
    }
    const onPointerMove = (event: PointerEvent<SVGSVGElement>) => setHover(indexAt(event.clientX, event.currentTarget))
    const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
        const lastIndex = buckets.length - 1
        const moves: Record<string, (current: number) => number> = {
            ArrowLeft: (current) => Math.max(0, current - 1),
            ArrowRight: (current) => Math.min(lastIndex, current + 1),
            Home: () => 0,
            End: () => lastIndex,
        }
        const move = moves[event.key]
        if (move) {
            event.preventDefault()
            setHover((current) => move(current ?? lastIndex))
        } else if (event.key === 'Escape') {
            setHover(null)
        }
    }

    const hoverX = hover === null ? 0 : layout.centers[hover]
    const hoverPoint = hover === null ? null : layout.linePoints[hover]
    const lastPoint = layout.linePoints[layout.linePoints.length - 1]
    const tooltipOnLeft = hoverX > width / 2

    return (
        <>
            <div className="pointer-events-none absolute left-0 top-0 z-10 max-w-full">
                <div className="truncate text-[11px] font-medium text-muted-foreground">{caption}</div>
                <div className="mt-1 flex items-baseline gap-4 whitespace-nowrap">
                    <span className="flex items-baseline gap-1.5">
                        <span
                            className="h-3.5 w-[3px] self-center rounded-full transition-colors"
                            style={{ backgroundColor: netColor(netValue) }}
                            aria-hidden="true"
                        />
                        <span className="text-[22px] font-semibold leading-none tracking-tight tabular-nums">{formatSigned(netShown)}</span>
                        <span className="text-[11px] text-muted-foreground">{t('daily.net')}</span>
                    </span>
                    <span className="flex items-baseline gap-1.5">
                        <span className="text-sm font-medium leading-none tabular-nums">{totalShown.toLocaleString()}</span>
                        <span className="text-[11px] text-muted-foreground">{t('daily.total')}</span>
                    </span>
                </div>
            </div>
            <span className="sr-only" aria-live="polite">
                {`${caption}: ${t('daily.net')} ${formatSigned(netValue)}, ${t('daily.total')} ${totalValue.toLocaleString()}`}
            </span>

            <svg
                ref={svgRef}
                width={width}
                height={height}
                viewBox={`0 0 ${width} ${height}`}
                className="absolute inset-0 block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                role="group"
                aria-label={t('dailyTitle')}
                tabIndex={0}
                onPointerMove={onPointerMove}
                onPointerLeave={() => setHover(null)}
                onKeyDown={onKeyDown}
                onFocus={() => setHover((current) => current ?? buckets.length - 1)}
                onBlur={() => setHover(null)}
            >
                <defs>
                    <linearGradient id={`${uid}-up`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" style={{ stopColor: REVIEW_ACCENT }} />
                        <stop offset="100%" style={{ stopColor: REVIEW_ACCENT, stopOpacity: 0.62 }} />
                    </linearGradient>
                    <linearGradient id={`${uid}-down`} x1="0" y1="1" x2="0" y2="0">
                        <stop offset="0%" style={{ stopColor: REVIEW_REMOVED }} />
                        <stop offset="100%" style={{ stopColor: REVIEW_REMOVED, stopOpacity: 0.62 }} />
                    </linearGradient>
                </defs>

                {/* Running total strip */}
                <line x1={layout.left} x2={layout.right} y1={layout.stripBottom + 0.5} y2={layout.stripBottom + 0.5} className="stroke-border" />
                <text
                    x={layout.left - 8}
                    y={(layout.lineTop + layout.lineBottom) / 2 + 3}
                    textAnchor="end"
                    className="fill-muted-foreground"
                    fontSize="10"
                >
                    {t('daily.total')}
                </text>
                {layout.areaPath ? <path d={layout.areaPath} data-fade="" style={{ fill: 'var(--foreground)', opacity: 0.05 }} /> : null}
                <path
                    d={layout.linePath}
                    data-draw=""
                    pathLength={1}
                    strokeDasharray="1"
                    fill="none"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{ stroke: 'var(--muted-foreground)' }}
                />
                <g data-fade="">
                    <circle cx={lastPoint.x} cy={lastPoint.y} r="3" strokeWidth="2" style={{ fill: 'var(--foreground)', stroke: 'var(--card)' }} />
                    <text
                        x={layout.right}
                        y={layout.stripTop + 9}
                        textAnchor="end"
                        fontSize="10.5"
                        fontWeight="500"
                        className="fill-foreground tabular-nums"
                    >
                        {buckets[buckets.length - 1].ending.toLocaleString()}
                    </text>
                </g>

                {/* Net change axis */}
                {layout.yTicks.map((tick) => (
                    <g key={tick.value}>
                        {tick.value !== 0 ? (
                            <line x1={layout.left} x2={layout.right} y1={tick.y} y2={tick.y} className="stroke-border/70" />
                        ) : null}
                        <text x={layout.left - 8} y={tick.y + 3} textAnchor="end" className="fill-muted-foreground tabular-nums" fontSize="10">
                            {tick.label}
                        </text>
                    </g>
                ))}

                {hover !== null ? (
                    <line
                        x1={hoverX}
                        x2={hoverX}
                        y1={layout.stripTop + 12}
                        y2={layout.barsBottom}
                        strokeWidth="1"
                        style={{ stroke: 'var(--foreground)', opacity: 0.22 }}
                    />
                ) : null}

                {layout.bars.map((bar, index) => bar ? (
                    <path
                        key={buckets[index].startKey}
                        d={bar.d}
                        data-grow=""
                        style={{
                            fill: `url(#${uid}-${bar.up ? 'up' : 'down'})`,
                            transformBox: 'fill-box',
                            transformOrigin: bar.up ? '50% 100%' : '50% 0%',
                            opacity: hover === null || hover === index ? 1 : 0.35,
                            transition: 'opacity 160ms ease-out',
                        }}
                    />
                ) : null)}

                <line
                    x1={layout.left}
                    x2={layout.right}
                    y1={layout.zeroY}
                    y2={layout.zeroY}
                    strokeWidth="1"
                    style={{ stroke: 'var(--foreground)', opacity: 0.22 }}
                />

                {hoverPoint ? (
                    <circle cx={hoverPoint.x} cy={hoverPoint.y} r="3.5" strokeWidth="2" style={{ fill: 'var(--foreground)', stroke: 'var(--card)' }} />
                ) : null}

                {layout.xLabels.map((label) => (
                    <text
                        key={`${label.x}-${label.text}`}
                        x={label.x}
                        y={height - 5}
                        textAnchor={label.anchor}
                        className="fill-muted-foreground tabular-nums"
                        fontSize="10"
                    >
                        {label.text}
                    </text>
                ))}
            </svg>

            {active ? (
                <div
                    className={cn(REVIEW_TOOLTIP_CLASS, 'min-w-[156px]')}
                    style={{
                        left: tooltipOnLeft ? hoverX - 12 : hoverX + 12,
                        top: layout.barsTop,
                        transform: tooltipOnLeft ? 'translateX(-100%)' : undefined,
                    }}
                >
                    <div className="font-medium">{bucketLabel(active)}</div>
                    <div className="mt-1.5 flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                            <span className="h-2.5 w-[3px] rounded-full" style={{ backgroundColor: netColor(active.net) }} />
                            {unit === 'day' ? t('dailyChange') : t('daily.net')}
                        </span>
                        <span className="font-semibold tabular-nums">{formatSigned(active.net)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-4">
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                            <span className="h-[2px] w-2.5 rounded-full bg-muted-foreground" />
                            {t('endingTotal')}
                        </span>
                        <span className="font-medium tabular-nums">{active.ending.toLocaleString()}</span>
                    </div>
                    {!active.recorded ? <div className="mt-1 text-muted-foreground">{t('calendar.noChange')}</div> : null}
                </div>
            ) : null}
        </>
    )
}
