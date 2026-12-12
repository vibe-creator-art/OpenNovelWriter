'use client'

import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type KeyboardEvent, type PointerEvent, type RefObject, type SetStateAction } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ChartColumn } from 'lucide-react'
import type { Chapter } from '@/lib/api'
import { columnPath, estimateTextWidth, niceTicks, playEntrance, tickFormatter } from '@/components/editor/review/chart-utils'
import { sortChapters } from '@/components/editor/review/review-data'
import { REVIEW_ACCENT, REVIEW_TOOLTIP_CLASS, ReviewCard, ReviewEmpty, useElementSize } from '@/components/editor/review/review-ui'
import { cn } from '@/lib/utils'

/** Fixed column for the y labels, outside the scrolling plot so it stays put. */
const GUTTER = 40
/** Narrowest slot a chapter may take (a 2px bar and a 2px gap); past it the plot scrolls sideways. */
const MIN_SLOT = 4
const RIGHT_PAD = 4
const AXIS_H = 18
const MEAN_PILL_H = 16
const TICK_STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]

/** Average words per chapter that has text: an empty chapter just created should not pull it down. */
function meanLength(chapters: Chapter[]) {
    const written = chapters.filter((chapter) => chapter.wordCount > 0)
    if (written.length === 0) return 0
    return written.reduce((sum, chapter) => sum + chapter.wordCount, 0) / written.length
}

export function ChapterLengthChart({
    chapters,
    onNavigateToChapter,
    className,
}: {
    chapters: Chapter[]
    onNavigateToChapter: (chapterId: string) => void
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const sorted = useMemo(() => sortChapters(chapters), [chapters])
    const mean = useMemo(() => meanLength(sorted), [sorted])

    return (
        <ReviewCard
            icon={<ChartColumn />}
            title={t('chapterLength.title')}
            hint={t('chapterLength.hint')}
            className={className}
            bodyClassName="flex flex-col"
            actions={sorted.length > 0 ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                    {t('chapterLength.summary', { chapters: sorted.length, mean: Math.round(mean).toLocaleString(locale) })}
                </span>
            ) : null}
        >
            {sorted.length === 0 ? (
                <ReviewEmpty className="flex-1">{t('chapterLength.empty')}</ReviewEmpty>
            ) : mean === 0 ? (
                <ReviewEmpty className="flex-1">{t('chapterLength.noWords')}</ReviewEmpty>
            ) : (
                <ChapterBars chapters={sorted} mean={mean} onNavigateToChapter={onNavigateToChapter} />
            )}
        </ReviewCard>
    )
}

type Layout = ReturnType<typeof chapterLayout>

function chapterLayout(
    chapters: Chapter[],
    mean: number,
    width: number,
    height: number,
    locale: string,
    actLabel: (act: number) => string
) {
    const count = chapters.length
    const plotW = Math.max(width, count * MIN_SLOT + RIGHT_PAD)
    const slot = (plotW - RIGHT_PAD) / count
    const barW = Math.min(24, Math.max(2, slot - Math.max(2, slot * 0.25)))
    const centers = chapters.map((_, index) => (index + 0.5) * slot)

    // Consecutive chapters of one act share a band.
    const acts: Array<{ number: number; start: number; end: number }> = []
    chapters.forEach((chapter, index) => {
        const last = acts[acts.length - 1]
        if (last && last.number === chapter.actNumber) last.end = index
        else acts.push({ number: chapter.actNumber, start: index, end: index })
    })
    const multiAct = acts.length > 1
    const bands = multiAct
        ? acts.map((act, index) => {
            const x = act.start * slot
            const bandW = (act.end - act.start + 1) * slot
            const label = actLabel(act.number)
            return { key: `${act.number}-${act.start}`, x, width: bandW, tinted: index % 2 === 1, label, showLabel: estimateTextWidth(label) + 10 <= bandW }
        })
        : []

    const top = multiAct ? 22 : 10
    const bottom = Math.max(top + 40, height - AXIS_H)
    const hi = Math.max(mean, ...chapters.map((chapter) => chapter.wordCount)) * 1.06
    const yAt = (value: number) => bottom - (value / hi) * (bottom - top)
    const tickValues = niceTicks(0, hi, 3)
    const formatTick = tickFormatter(locale, tickValues)
    const yTicks = tickValues.map((value) => ({ value, y: yAt(value), label: formatTick(value) }))
    const bars = chapters.map((chapter, index) => chapter.wordCount > 0
        ? columnPath(centers[index] - barW / 2, barW, bottom, Math.min(yAt(chapter.wordCount), bottom - 1.5))
        : '')

    // Chapter numbers at the smallest round step that leaves them clear room, not just no overlap.
    const labelW = estimateTextWidth(String(count)) + 8
    const minSpacing = Math.max(labelW + 14, 36)
    const step = TICK_STEPS.find((candidate) => candidate * slot >= minSpacing) ?? TICK_STEPS[TICK_STEPS.length - 1]
    const numbers: number[] = []
    if (step > 1 && (step - 1) * slot >= labelW) numbers.push(1)
    for (let number = step; number <= count; number += step) numbers.push(number)
    const xTicks = numbers.map((number) => {
        const x = centers[number - 1]
        const half = estimateTextWidth(String(number)) / 2
        if (x - half < 0) return { number, x: 0, anchor: 'start' as const }
        if (x + half > plotW) return { number, x: plotW, anchor: 'end' as const }
        return { number, x, anchor: 'middle' as const }
    })

    return { plotW, slot, centers, bands, top, bottom, yTicks, bars, meanY: yAt(mean), xTicks }
}


function ChapterBars({
    chapters,
    mean,
    onNavigateToChapter,
}: {
    chapters: Chapter[]
    mean: number
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const scrollRef = useRef<HTMLDivElement>(null)
    const size = useElementSize(scrollRef)
    const [hover, setHover] = useState<number | null>(null)
    const [scrollLeft, setScrollLeft] = useState(0)

    const layout: Layout | null = useMemo(
        () => size.width > 0 && size.height > 0
            ? chapterLayout(chapters, mean, size.width, size.height, locale, (act) => t('chapterLength.act', { number: act }))
            : null,
        [chapters, locale, mean, size.height, size.width, t]
    )

    const hovered = hover === null || !layout ? null : chapters[hover]
    const hoverX = hover === null || !layout ? 0 : GUTTER + layout.centers[hover] - scrollLeft
    const tooltipOnLeft = hoverX > (GUTTER + size.width) / 2

    return (
        <div className="relative flex min-h-[160px] flex-1">
            <svg width={GUTTER} height={size.height} className="block shrink-0" aria-hidden="true">
                {layout?.yTicks.map((tick) => (
                    <text key={tick.value} x={GUTTER - 8} y={tick.y + 3} textAnchor="end" className="fill-muted-foreground tabular-nums" fontSize="10">
                        {tick.label}
                    </text>
                ))}
            </svg>
            <div
                ref={scrollRef}
                className="onw-editor-scrollbar min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
                onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
            >
                {layout ? (
                    <ChapterPlot
                        chapters={chapters}
                        mean={mean}
                        layout={layout}
                        height={size.height}
                        hover={hover}
                        onHover={setHover}
                        scrollRef={scrollRef}
                        onNavigateToChapter={onNavigateToChapter}
                    />
                ) : null}
            </div>

            {hovered && hover !== null && layout ? (
                <div
                    className={cn(REVIEW_TOOLTIP_CLASS, 'max-w-[260px]')}
                    style={{
                        left: tooltipOnLeft ? hoverX - 14 : hoverX + 14,
                        top: layout.top,
                        transform: tooltipOnLeft ? 'translateX(-100%)' : undefined,
                    }}
                >
                    <div className="truncate font-medium">
                        {t('chapterLength.chapterNumber', { number: hover + 1 })}
                        {hovered.title.trim() ? <span className="text-muted-foreground"> · {hovered.title}</span> : null}
                    </div>
                    <div className="mt-1 text-sm font-semibold tabular-nums">
                        {t('chapterLength.words', { count: hovered.wordCount.toLocaleString(locale) })}
                    </div>
                    {hovered.wordCount > 0 ? (
                        <div className="mt-0.5 whitespace-nowrap text-muted-foreground">
                            {t('chapterLength.ratio', {
                                ratio: (hovered.wordCount / mean).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                            })}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}

/** The scrolling plot. Mounted once the area is measured, so its entrance plays on real geometry. */
function ChapterPlot({
    chapters,
    mean,
    layout,
    height,
    hover,
    onHover,
    scrollRef,
    onNavigateToChapter,
}: {
    chapters: Chapter[]
    mean: number
    layout: Layout
    height: number
    hover: number | null
    onHover: Dispatch<SetStateAction<number | null>>
    scrollRef: RefObject<HTMLDivElement | null>
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
    const svgRef = useRef<SVGSVGElement>(null)

    useEffect(() => {
        // A long manuscript opens on its latest chapters, which are the ones being written.
        const node = scrollRef.current
        if (node && node.scrollWidth > node.clientWidth) node.scrollLeft = node.scrollWidth
        return playEntrance(svgRef.current)
    }, [scrollRef])

    const meanLabel = t('chapterLength.mean', { value: Math.round(mean).toLocaleString(locale) })
    const meanPillW = Math.ceil(estimateTextWidth(meanLabel)) + 14
    const meanPillX = layout.plotW - RIGHT_PAD - meanPillW

    const navigate = (index: number) => {
        const chapter = chapters[index]
        if (chapter) onNavigateToChapter(chapter.id)
    }
    const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const index = Math.floor((event.clientX - rect.left) / layout.slot)
        onHover(index >= 0 && index < chapters.length ? index : null)
    }
    const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
        const lastIndex = chapters.length - 1
        if (event.key === 'Enter' || event.key === ' ') {
            if (hover !== null) {
                event.preventDefault()
                navigate(hover)
            }
            return
        }
        if (event.key === 'Escape') {
            onHover(null)
            return
        }
        const moves: Record<string, (current: number) => number> = {
            ArrowLeft: (current) => Math.max(0, current - 1),
            ArrowRight: (current) => Math.min(lastIndex, current + 1),
            Home: () => 0,
            End: () => lastIndex,
        }
        const move = moves[event.key]
        if (!move) return
        event.preventDefault()
        const next = move(hover ?? lastIndex)
        onHover(next)
        // Keep the chosen bar in view when the plot scrolls.
        const node = scrollRef.current
        if (node) {
            const x = layout.centers[next]
            if (x < node.scrollLeft + 24) node.scrollLeft = x - 24
            else if (x > node.scrollLeft + node.clientWidth - 24) node.scrollLeft = x - node.clientWidth + 24
        }
    }

    return (
        <svg
            ref={svgRef}
            width={layout.plotW}
            height={height}
            viewBox={`0 0 ${layout.plotW} ${height}`}
            className="block rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            role="group"
            aria-label={t('chapterLength.chartLabel')}
            tabIndex={0}
            style={{ cursor: hover !== null ? 'pointer' : 'default' }}
            onPointerMove={onPointerMove}
            onPointerLeave={() => onHover(null)}
            onClick={() => { if (hover !== null) navigate(hover) }}
            onKeyDown={onKeyDown}
            onFocus={() => onHover((current) => current ?? chapters.length - 1)}
            onBlur={() => onHover(null)}
        >
            <defs>
                <linearGradient id={`${uid}-bar`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" style={{ stopColor: REVIEW_ACCENT }} />
                    <stop offset="100%" style={{ stopColor: REVIEW_ACCENT, stopOpacity: 0.62 }} />
                </linearGradient>
            </defs>

            {layout.bands.map((band) => (
                <g key={band.key}>
                    {band.tinted ? (
                        <rect x={band.x} y={0} width={band.width} height={layout.bottom} style={{ fill: 'var(--foreground)', opacity: 0.035 }} />
                    ) : null}
                    {band.showLabel ? (
                        <text x={band.x + 5} y={13} className="fill-muted-foreground" fontSize="10" fontWeight="500">
                            {band.label}
                        </text>
                    ) : null}
                </g>
            ))}

            {layout.yTicks.map((tick) => tick.value !== 0 ? (
                <line key={tick.value} x1={0} x2={layout.plotW} y1={tick.y} y2={tick.y} className="stroke-border/70" />
            ) : null)}

            {hover !== null ? (
                <rect
                    x={hover * layout.slot}
                    y={layout.top - 4}
                    width={layout.slot}
                    height={layout.bottom - layout.top + 4}
                    rx={2}
                    style={{ fill: 'var(--foreground)', opacity: 0.05 }}
                />
            ) : null}

            {layout.bars.map((d, index) => d ? (
                <path
                    key={chapters[index].id}
                    d={d}
                    data-grow=""
                    style={{
                        fill: `url(#${uid}-bar)`,
                        transformBox: 'fill-box',
                        transformOrigin: '50% 100%',
                        opacity: hover === null ? 0.92 : hover === index ? 1 : 0.4,
                        transition: 'opacity 160ms ease-out',
                    }}
                />
            ) : null)}

            <line x1={0} x2={layout.plotW} y1={layout.bottom} y2={layout.bottom} strokeWidth="1" style={{ stroke: 'var(--foreground)', opacity: 0.22 }} />

            <g data-fade="" pointerEvents="none">
                <line
                    x1={0}
                    x2={meanPillX}
                    y1={layout.meanY}
                    y2={layout.meanY}
                    strokeWidth="1"
                    strokeDasharray="4 3"
                    style={{ stroke: 'var(--foreground)', opacity: 0.5 }}
                />
                {/* The label sits in a pill in the card colour, so bars taller than the mean never run through it. */}
                <rect
                    x={meanPillX}
                    y={layout.meanY - MEAN_PILL_H / 2}
                    width={meanPillW}
                    height={MEAN_PILL_H}
                    rx={MEAN_PILL_H / 2}
                    strokeWidth="1"
                    style={{ fill: 'var(--card)', fillOpacity: 0.95, stroke: 'var(--border)' }}
                />
                <text
                    x={meanPillX + meanPillW / 2}
                    y={layout.meanY + 3.5}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="500"
                    className="fill-foreground/80 tabular-nums"
                >
                    {meanLabel}
                </text>
            </g>

            {layout.xTicks.map((tick) => (
                <text
                    key={tick.number}
                    x={tick.x}
                    y={height - 4}
                    textAnchor={tick.anchor}
                    className={cn('tabular-nums', hover === tick.number - 1 ? 'fill-foreground' : 'fill-muted-foreground')}
                    fontSize="10"
                >
                    {tick.number}
                </text>
            ))}
        </svg>
    )
}
