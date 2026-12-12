'use client'

import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CalendarDays, Flame } from 'lucide-react'
import type { NovelWritingDay } from '@/lib/api'
import { REVIEW_REMOVED, dateKeyToUtc, estimateTextWidth, playEntrance, weekdayIndex } from '@/components/editor/review/chart-utils'
import { shiftDateKey, writingStreaks } from '@/components/editor/review/review-data'
import {
    REVIEW_ACCENT,
    REVIEW_NEUTRAL,
    REVIEW_TOOLTIP_CLASS,
    ReviewCard,
    formatSigned,
    useElementSize,
} from '@/components/editor/review/review-ui'
import { cn } from '@/lib/utils'

const GAP = 3
const MIN_CELL = 10
const MAX_CELL = 15
/** Left column for the weekday labels. */
const LABEL_W = 26
/** Row above the grid for the month labels. */
const MONTH_H = 16
const MAX_WEEKS = 53
/** How much accent each of the four steps carries. */
const LEVEL_MIX = [28, 50, 75, 100] as const

type Geometry = { cell: number; weeks: number; gridW: number; gridH: number }
type CalendarCell = { dateKey: string; column: number; row: number; record: NovelWritingDay | null; level: number }

function levelFill(level: number) {
    if (level <= 0) return REVIEW_NEUTRAL
    return `color-mix(in srgb, var(--review-accent) ${LEVEL_MIX[level - 1]}%, transparent)`
}

/** Cells as large as the height allows (up to MAX_CELL), then as many weeks as fit across. */
function calendarGeometry(width: number, height: number): Geometry | null {
    if (width <= 0 || height <= 0) return null
    const byHeight = Math.floor((height - MONTH_H - 6 * GAP) / 7)
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, byHeight))
    const weeks = Math.max(1, Math.min(MAX_WEEKS, Math.floor((width - LABEL_W + GAP) / (cell + GAP))))
    return { cell, weeks, gridW: LABEL_W + weeks * (cell + GAP) - GAP, gridH: MONTH_H + 7 * (cell + GAP) - GAP }
}

/**
 * Every day from the Monday `weeks - 1` weeks back to today, column by column. Shades come from
 * where a day ranks among the window's writing days (quartiles), so one huge day does not wash
 * out the rest.
 */
function buildCells(days: NovelWritingDay[], todayDateKey: string, weeks: number) {
    const byKey = new Map(days.map((day) => [day.dateKey, day]))
    const firstMonday = shiftDateKey(todayDateKey, -weekdayIndex(todayDateKey) - 7 * (weeks - 1))
    const cells: CalendarCell[] = []
    let key = firstMonday
    for (let index = 0; index < weeks * 7 && key <= todayDateKey; index++) {
        cells.push({ dateKey: key, column: Math.floor(index / 7), row: index % 7, record: byKey.get(key) ?? null, level: 0 })
        key = shiftDateKey(key, 1)
    }
    const added = cells
        .map((cell) => cell.record?.netWordCount ?? 0)
        .filter((net) => net > 0)
        .sort((a, b) => a - b)
    for (const cell of cells) {
        if (!cell.record) continue
        const net = cell.record.netWordCount
        // A day that only cut words, or broke even, still counts as worked: the lightest step.
        if (net <= 0) {
            cell.level = 1
            continue
        }
        let atOrBelow = 0
        while (atOrBelow < added.length && added[atOrBelow] <= net) atOrBelow += 1
        cell.level = Math.max(1, Math.ceil((4 * atOrBelow) / added.length))
    }
    return { cells, firstMonday }
}

export function WritingCalendar({
    days,
    todayDateKey,
    className,
}: {
    days: NovelWritingDay[]
    todayDateKey: string
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const areaRef = useRef<HTMLDivElement>(null)
    const size = useElementSize(areaRef)
    const geometry = useMemo(() => calendarGeometry(size.width, size.height), [size.height, size.width])
    const weeks = geometry?.weeks ?? 0
    const calendar = useMemo(() => (weeks > 0 ? buildCells(days, todayDateKey, weeks) : null), [days, todayDateKey, weeks])
    const streaks = useMemo(() => writingStreaks(days, todayDateKey), [days, todayDateKey])
    const dailyMean = useMemo(() => {
        const written = days.filter((day) => day.netWordCount !== 0)
        if (written.length === 0) return 0
        return Math.round(written.reduce((sum, day) => sum + day.netWordCount, 0) / written.length)
    }, [days])

    return (
        <ReviewCard
            icon={<CalendarDays />}
            title={t('calendar.title')}
            hint={t('calendar.hint')}
            className={className}
            bodyClassName="flex flex-col gap-3"
            actions={<CalendarLegend />}
        >
            <div ref={areaRef} className="relative min-h-[118px] flex-1">
                {geometry && calendar ? (
                    <CalendarGrid
                        cells={calendar.cells}
                        firstMonday={calendar.firstMonday}
                        geometry={geometry}
                        todayDateKey={todayDateKey}
                        areaWidth={size.width}
                        areaHeight={size.height}
                    />
                ) : null}
            </div>
            <div className="grid grid-cols-3 divide-x divide-border/70 border-t border-border/70 pt-3">
                <CalendarStat
                    label={t('calendar.currentStreak')}
                    value={streaks.current.toLocaleString(locale)}
                    unit={t('calendar.dayUnit', { count: streaks.current })}
                    icon={streaks.current > 0 ? <Flame className="h-3 w-3" style={{ color: REVIEW_ACCENT }} aria-hidden="true" /> : null}
                />
                <CalendarStat
                    label={t('calendar.longestStreak')}
                    value={streaks.longest.toLocaleString(locale)}
                    unit={t('calendar.dayUnit', { count: streaks.longest })}
                />
                <CalendarStat
                    label={t('calendar.dailyMean')}
                    value={dailyMean.toLocaleString(locale)}
                    unit={t('calendar.wordUnit')}
                    title={t('calendar.dailyMeanHint')}
                />
            </div>
        </ReviewCard>
    )
}

/** Sits in the header so the grid below keeps its full height for the cells. */
function CalendarLegend() {
    const t = useTranslations('editor.reviewDashboard')
    return (
        <div className="flex items-center gap-3 whitespace-nowrap text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
                <span
                    className="h-2.5 w-2.5 rounded-[3px]"
                    style={{ backgroundColor: levelFill(1), boxShadow: `inset 0 0 0 1px ${REVIEW_REMOVED}` }}
                    aria-hidden="true"
                />
                {t('calendar.removedDay')}
            </span>
            <span className="flex items-center gap-[3px]">
                <span className="mr-1">{t('legendFewer')}</span>
                {[0, 1, 2, 3, 4].map((level) => (
                    <span key={level} className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: levelFill(level) }} aria-hidden="true" />
                ))}
                <span className="ml-1">{t('legendMore')}</span>
            </span>
        </div>
    )
}

function CalendarStat({ label, value, unit, icon, title }: { label: string; value: string; unit: string; icon?: ReactNode; title?: string }) {
    return (
        <div className="min-w-0 px-3 first:pl-0 last:pr-0" title={title}>
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                {icon}
                <span className="truncate">{label}</span>
            </div>
            <div className="mt-0.5 flex items-baseline gap-1">
                <span className="truncate text-lg font-semibold leading-tight tracking-tight">{value}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{unit}</span>
            </div>
        </div>
    )
}

function CalendarGrid({
    cells,
    firstMonday,
    geometry,
    todayDateKey,
    areaWidth,
    areaHeight,
}: {
    cells: CalendarCell[]
    firstMonday: string
    geometry: Geometry
    todayDateKey: string
    areaWidth: number
    areaHeight: number
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const svgRef = useRef<SVGSVGElement>(null)
    const [hover, setHover] = useState<number | null>(null)
    const { cell, weeks, gridW, gridH } = geometry
    const pitch = cell + GAP

    const dayFormat = useMemo(
        () => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' }),
        [locale]
    )

    // A month is named over the first column whose Monday falls in it; a name that would crowd the
    // one before is dropped, except that the grid's first column gives way to a real month start.
    const monthLabels = useMemo(() => {
        const format = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
        const labels: Array<{ column: number; x: number; text: string; width: number }> = []
        let previousMonth = ''
        for (let column = 0; column < weeks; column++) {
            const monday = shiftDateKey(firstMonday, column * 7)
            const month = monday.slice(0, 7)
            if (month === previousMonth) continue
            previousMonth = month
            const text = format.format(dateKeyToUtc(monday))
            const x = LABEL_W + column * (cell + GAP)
            const width = estimateTextWidth(text)
            const before = labels[labels.length - 1]
            if (before && x < before.x + before.width + 6) {
                if (before.column !== 0) continue
                labels.pop()
            }
            labels.push({ column, x, text, width })
        }
        return labels
    }, [cell, firstMonday, locale, weeks])

    const weekdayLabels = [
        { row: 0, text: t('calendar.weekdayMon') },
        { row: 2, text: t('calendar.weekdayWed') },
        { row: 4, text: t('calendar.weekdayFri') },
    ]

    useEffect(() => playEntrance(svgRef.current), [])

    const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const column = Math.floor((event.clientX - rect.left - LABEL_W + GAP / 2) / pitch)
        const row = Math.floor((event.clientY - rect.top - MONTH_H + GAP / 2) / pitch)
        const index = column * 7 + row
        setHover(column >= 0 && column < weeks && row >= 0 && row < 7 && index < cells.length ? index : null)
    }

    const hovered = hover === null ? null : cells[hover]
    const todayCell = cells.find((item) => item.dateKey === todayDateKey) ?? null
    const offsetX = Math.max(0, (areaWidth - gridW) / 2)
    const offsetY = Math.max(0, (areaHeight - gridH) / 2)

    let tooltip: ReactNode = null
    if (hovered) {
        const centerX = LABEL_W + hovered.column * pitch + cell / 2
        const cellTop = MONTH_H + hovered.row * pitch
        // Near the edges the tooltip opens inward; on the top rows it drops below the cell.
        const align = centerX < gridW * 0.28 ? 'start' : centerX > gridW * 0.72 ? 'end' : 'center'
        const below = hovered.row < 3
        const translateX = align === 'center' ? '-50%' : align === 'end' ? '-100%' : '0'
        const net = hovered.record?.netWordCount ?? 0
        tooltip = (
            <div
                className={cn(REVIEW_TOOLTIP_CLASS, 'min-w-[150px] whitespace-nowrap')}
                style={{
                    left: align === 'start' ? centerX - cell / 2 - 4 : align === 'end' ? centerX + cell / 2 + 4 : centerX,
                    top: below ? cellTop + cell + 8 : cellTop - 8,
                    transform: `translate(${translateX}, ${below ? '0' : '-100%'})`,
                }}
            >
                <div className="flex items-center gap-2 font-medium">
                    {dayFormat.format(dateKeyToUtc(hovered.dateKey))}
                    {hovered.dateKey === todayDateKey ? (
                        <span className="rounded bg-muted px-1 py-px text-[10px] font-medium text-muted-foreground">{t('calendar.today')}</span>
                    ) : null}
                </div>
                {hovered.record ? (
                    <>
                        <div className="mt-1.5 flex items-center justify-between gap-4">
                            <span className="flex items-center gap-1.5 text-muted-foreground">
                                <span
                                    className="h-2.5 w-[3px] rounded-full"
                                    style={{ backgroundColor: net > 0 ? REVIEW_ACCENT : net < 0 ? REVIEW_REMOVED : REVIEW_NEUTRAL }}
                                />
                                {t('dailyChange')}
                            </span>
                            <span className="font-semibold tabular-nums">{formatSigned(net)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-4">
                            <span className="pl-[9px] text-muted-foreground">{t('endingTotal')}</span>
                            <span className="font-medium tabular-nums">{hovered.record.endingWordCount.toLocaleString()}</span>
                        </div>
                    </>
                ) : (
                    <div className="mt-1 text-muted-foreground">{t('calendar.noChange')}</div>
                )}
            </div>
        )
    }

    return (
        <div className="absolute" style={{ left: offsetX, top: offsetY, width: gridW }}>
            <svg
                ref={svgRef}
                width={gridW}
                height={gridH}
                viewBox={`0 0 ${gridW} ${gridH}`}
                className="block overflow-visible"
                role="img"
                aria-label={t('calendar.title')}
                onPointerMove={onPointerMove}
                onPointerLeave={() => setHover(null)}
            >
                {monthLabels.map((label) => (
                    <text key={label.column} x={label.x} y={11} className="fill-muted-foreground" fontSize="10">
                        {label.text}
                    </text>
                ))}
                {weekdayLabels.map((label) => (
                    <text
                        key={label.row}
                        x={LABEL_W - 6}
                        y={MONTH_H + label.row * pitch + cell / 2 + 3.5}
                        textAnchor="end"
                        className="fill-muted-foreground"
                        fontSize="10"
                    >
                        {label.text}
                    </text>
                ))}
                {cells.map((item, index) => {
                    const removed = (item.record?.netWordCount ?? 0) < 0
                    const isHovered = hover === index
                    return (
                        <rect
                            key={item.dateKey}
                            x={LABEL_W + item.column * pitch}
                            y={MONTH_H + item.row * pitch}
                            width={cell}
                            height={cell}
                            rx={3}
                            data-pop=""
                            data-delay={weeks > 1 ? (item.column / (weeks - 1)).toFixed(3) : '0'}
                            style={{
                                fill: levelFill(item.level),
                                stroke: isHovered ? 'var(--foreground)' : removed ? REVIEW_REMOVED : 'none',
                                strokeWidth: isHovered ? 1.25 : 1,
                                transformBox: 'fill-box',
                                transformOrigin: 'center',
                            }}
                        />
                    )
                })}
                {todayCell ? (
                    <rect
                        x={LABEL_W + todayCell.column * pitch - 2}
                        y={MONTH_H + todayCell.row * pitch - 2}
                        width={cell + 4}
                        height={cell + 4}
                        rx={4.5}
                        fill="none"
                        strokeWidth="1.5"
                        pointerEvents="none"
                        style={{ stroke: 'var(--foreground)', opacity: 0.55 }}
                    />
                ) : null}
            </svg>

            {tooltip}
        </div>
    )
}
