'use client'

import { memo, useCallback, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Check, ChevronDown, Grid3x3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { dispatchOpenTermEntry } from '@/components/editor/terms/term-entry-events'
import type { TermEntry } from '@/components/editor/terms/types'
import { estimateTextWidth } from '@/components/editor/review/chart-utils'
import type { MentionMatrix, TimelineChapter } from '@/components/editor/review/review-data'
import { REVIEW_ACCENT, REVIEW_TOOLTIP_CLASS, ReviewCard, ReviewEmpty, Segmented, useElementSize } from '@/components/editor/review/review-ui'
import { TermAvatar } from '@/components/editor/terms/term-avatar'
import {
    HEAT_CELL_GAP,
    HEAT_LEVELS,
    columnAt,
    columnCounts,
    firstMentionIndex,
    heatCap,
    heatLevel,
    layoutHeatColumns,
    type HeatColumn,
} from '@/components/editor/review/term-heatmap-columns'

const TOP_PRESETS = [10, 15, 20] as const
type TopCount = (typeof TOP_PRESETS)[number]
type TermSelection =
    | { mode: 'top'; n: TopCount }
    | { mode: 'custom'; ids: string[] }

function readSelection(raw: string | null): TermSelection | null {
    if (!raw) return null
    try {
        const value = JSON.parse(raw) as { mode?: unknown; n?: unknown; ids?: unknown }
        if (value?.mode === 'top' && (value.n === 10 || value.n === 15 || value.n === 20)) {
            return { mode: 'top', n: value.n }
        }
        if (value?.mode === 'custom' && Array.isArray(value.ids)) {
            return { mode: 'custom', ids: value.ids.filter((id): id is string => typeof id === 'string') }
        }
    } catch {}
    return null
}

type HeatSort = 'total' | 'first'
type HeatShape = 'square' | 'band'
/** How the reader likes the grid drawn; kept across novels. */
type HeatView = { sort: HeatSort; shape: HeatShape }

const VIEW_STORAGE_KEY = 'review_heatmap_view'
const DEFAULT_VIEW: HeatView = { sort: 'total', shape: 'square' }

function readView(raw: string | null): HeatView {
    if (!raw) return DEFAULT_VIEW
    try {
        const value = JSON.parse(raw) as { sort?: unknown; shape?: unknown }
        return {
            sort: value?.sort === 'first' ? 'first' : 'total',
            shape: value?.shape === 'band' ? 'band' : 'square',
        }
    } catch {
        return DEFAULT_VIEW
    }
}

const ROW_H = 28
const CELL_H: Record<HeatShape, number> = { square: 20, band: 12 }
const ACT_H = 24
const SUM_BAR_H = 26
/** The bars of the totals row, the line they stand on, and the space under it. */
const SUM_H = SUM_BAR_H + 10
const AXIS_H = 20
const TOTAL_BAR_W = 44
/** Cells appear from the first column to the last over this long. */
const SWEEP_MS = 480
const NO_COUNTS: number[] = []

const STICK_LEFT = 'sticky left-0 z-10 shrink-0 bg-card'
const STICK_RIGHT = 'sticky right-0 z-10 shrink-0 bg-card'

/** How much of the accent each step holds, palest first. Mixed into the card, so every step is opaque. */
const HEAT_SHARES = [20, 40, 60, 80, 100]
const SUM_COLOR = 'color-mix(in srgb, var(--foreground) 22%, transparent)'
const TOTAL_COLOR = `color-mix(in srgb, ${REVIEW_ACCENT} 72%, var(--card))`
const HOVER_COLUMN_COLOR = 'color-mix(in srgb, var(--foreground) 7%, transparent)'

function heatColor(level: number) {
    if (level <= 0) return 'color-mix(in srgb, var(--foreground) 5%, transparent)'
    return `color-mix(in srgb, ${REVIEW_ACCENT} ${HEAT_SHARES[Math.min(level, HEAT_LEVELS) - 1]}%, var(--card))`
}

function sweepDelay(index: number, count: number) {
    return count > 1 ? `${Math.round((index / (count - 1)) * SWEEP_MS)}ms` : '0ms'
}

type HeatRow = {
    entry: TermEntry
    total: number
    /** Timeline index of the first chapter that names the term. */
    first: number
    chapterCounts: number[]
    counts: number[]
}

/** One term's cells. Pointer positions are reported in px from the grid's left edge. */
const HeatCells = memo(function HeatCells({
    columns,
    counts,
    cap,
    shape,
    width,
    rowIndex,
    onPoint,
    onPick,
}: {
    columns: HeatColumn[]
    counts: number[]
    cap: number
    shape: HeatShape
    width: number
    rowIndex: number
    onPoint: (row: number | null, x: number) => void
    onPick: (row: number | null, x: number) => void
}) {
    return (
        <div
            className="relative cursor-pointer"
            style={{ width, height: CELL_H[shape] }}
            onPointerMove={(event) => onPoint(rowIndex, event.clientX - event.currentTarget.getBoundingClientRect().left)}
            onClick={(event) => onPick(rowIndex, event.clientX - event.currentTarget.getBoundingClientRect().left)}
        >
            {columns.map((column, index) => {
                const backgroundColor = heatColor(heatLevel(counts[index] ?? 0, cap))
                const animationDelay = sweepDelay(index, columns.length)
                if (shape === 'square') {
                    return (
                        <i
                            key={column.key}
                            className="onw-heat-cell absolute top-0 block h-full"
                            style={{ left: column.x, width: column.width, borderRadius: Math.min(4, Math.max(1.5, column.width * 0.25)), backgroundColor, animationDelay }}
                        />
                    )
                }
                // A ribbon: cells reach their neighbour, and only the ends of a run (an act, a chapter) are rounded.
                const previous = columns[index - 1]
                const next = columns[index + 1]
                const left = previous && column.x - (previous.x + previous.width) <= HEAT_CELL_GAP ? 0 : 3
                const right = next && next.x - (column.x + column.width) <= HEAT_CELL_GAP ? 0 : 3
                return (
                    <i
                        key={column.key}
                        className="onw-heat-fade absolute top-0 block h-full"
                        style={{
                            left: column.x,
                            width: column.width + (right === 0 ? HEAT_CELL_GAP : 0),
                            borderRadius: `${left}px ${right}px ${right}px ${left}px`,
                            backgroundColor,
                            animationDelay,
                        }}
                    />
                )
            })}
        </div>
    )
})

/** The mentions of all shown terms, column by column. */
const SumBars = memo(function SumBars({ columns, totals, max }: { columns: HeatColumn[]; totals: number[]; max: number }) {
    return (
        <>
            {columns.map((column, index) => {
                const total = totals[index] ?? 0
                if (total === 0) return null
                const radius = Math.min(2, column.width / 2)
                return (
                    <i
                        key={column.key}
                        className="onw-heat-bar absolute bottom-0 block"
                        style={{
                            left: column.x,
                            width: column.width,
                            height: Math.max(2, Math.round((total / max) * SUM_BAR_H)),
                            borderRadius: `${radius}px ${radius}px 0 0`,
                            backgroundColor: SUM_COLOR,
                            animationDelay: sweepDelay(index, columns.length),
                        }}
                    />
                )
            })}
        </>
    )
})

function ToolbarGroup({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{label}</span>
            {children}
        </div>
    )
}

/**
 * Terms down the side, the manuscript chapter by chapter from left to right. The whole book fits
 * the card; only a very narrow card (a phone) makes the grid scroll sideways.
 */
export function TermHeatmapCard({
    novelId,
    entries,
    rankedEntries,
    timeline,
    mentionMatrix,
    focusedTermId,
    onFocusTerm,
    onNavigateToChapter,
    className,
}: {
    novelId: string
    /** Active terms. */
    entries: TermEntry[]
    /** The same terms, most mentioned first. */
    rankedEntries: TermEntry[]
    timeline: TimelineChapter[]
    mentionMatrix: MentionMatrix
    /** The term highlighted across the page. */
    focusedTermId: string | null
    onFocusTerm: (termId: string | null) => void
    onNavigateToChapter: (chapterId: string) => void
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const scrollRef = useRef<HTMLDivElement>(null)
    const { width } = useElementSize(scrollRef)
    const storageKey = `review_heatmap_terms_${novelId}`
    const [selectionOverride, setSelectionOverride] = useState<{ key: string; selection: TermSelection } | null>(null)
    const storedSelection = useMemo(() => {
        if (typeof window === 'undefined') return null
        return readSelection(window.localStorage.getItem(storageKey))
    }, [storageKey])
    const selection = useMemo<TermSelection>(() => (
        (selectionOverride?.key === storageKey ? selectionOverride.selection : null)
        ?? storedSelection
        ?? { mode: 'top', n: 10 }
    ), [selectionOverride, storageKey, storedSelection])

    const persistSelection = useCallback((next: TermSelection) => {
        setSelectionOverride({ key: storageKey, selection: next })
        window.localStorage.setItem(storageKey, JSON.stringify(next))
    }, [storageKey])

    const [view, setView] = useState<HeatView>(() => (
        typeof window === 'undefined' ? DEFAULT_VIEW : readView(window.localStorage.getItem(VIEW_STORAGE_KEY))
    ))
    const changeView = (patch: Partial<HeatView>) => {
        const next = { ...view, ...patch }
        setView(next)
        window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(next))
    }

    /** The cell under the pointer or chosen with the keys; `row` is null on the totals row. */
    const [hover, setHover] = useState<{ row: number | null; col: number } | null>(null)
    const [scrollLeft, setScrollLeft] = useState(0)

    const selectedTermIds = useMemo(() => {
        if (selection.mode === 'top') return rankedEntries.slice(0, selection.n).map((entry) => entry.id)
        const activeIds = new Set(entries.map((entry) => entry.id))
        return selection.ids.filter((id) => activeIds.has(id))
    }, [entries, rankedEntries, selection])
    const selectedEntries = useMemo(() => selectedTermIds
        .map((id) => entries.find((entry) => entry.id === id) ?? null)
        .filter((entry): entry is TermEntry => entry !== null), [entries, selectedTermIds])

    // On a narrow card the names get less room and the totals lose their bar.
    const compact = width < 560
    const labelW = compact ? 112 : 168
    const totalW = compact ? 44 : 100

    const layout = useMemo(
        () => width > 0 && timeline.length > 0 ? layoutHeatColumns(timeline, Math.max(120, width - labelW - totalW)) : null,
        [labelW, timeline, totalW, width]
    )

    const rows = useMemo<HeatRow[]>(() => {
        if (!layout) return []
        const list = selectedEntries.map((entry) => {
            const chapterCounts = mentionMatrix.chapterCountsByTermId.get(entry.id) ?? NO_COUNTS
            const first = chapterCounts.findIndex((count) => count > 0)
            return {
                entry,
                total: mentionMatrix.totalByTermId.get(entry.id) ?? 0,
                first: first === -1 ? Number.MAX_SAFE_INTEGER : first,
                chapterCounts,
                counts: columnCounts(chapterCounts, layout.columns),
            }
        })
        return list.sort((a, b) => view.sort === 'first'
            ? a.first - b.first || b.total - a.total
            : b.total - a.total)
    }, [layout, mentionMatrix, selectedEntries, view.sort])

    const scale = useMemo(() => {
        const columnTotals = layout ? layout.columns.map((_, index) => rows.reduce((sum, row) => sum + (row.counts[index] ?? 0), 0)) : []
        return {
            cap: heatCap(rows.map((row) => row.counts)),
            columnTotals,
            maxColumnTotal: Math.max(1, ...columnTotals),
            maxTotal: Math.max(1, ...rows.map((row) => row.total)),
        }
    }, [layout, rows])

    const pointAt = useCallback((row: number | null, x: number) => {
        const col = layout ? columnAt(layout.columns, x) : null
        if (col === null) return
        setHover((current) => current && current.row === row && current.col === col ? current : { row, col })
    }, [layout])

    const pick = useCallback((row: number | null, col: number) => {
        const column = layout?.columns[col]
        if (!column) return
        const chapterCounts = row === null ? null : rows[row]?.chapterCounts
        const chapter = timeline[chapterCounts ? firstMentionIndex(chapterCounts, column) : column.chapterFrom - 1]
        if (chapter) onNavigateToChapter(chapter.id)
    }, [layout, onNavigateToChapter, rows, timeline])

    const pickAt = useCallback((row: number | null, x: number) => {
        const col = layout ? columnAt(layout.columns, x) : null
        if (col !== null) pick(row, col)
    }, [layout, pick])

    const clearHover = () => {
        setHover(null)
        onFocusTerm(null)
    }

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // Keys pressed on a term's name keep their own meaning.
        if (event.target !== event.currentTarget || !layout || rows.length === 0) return
        if (event.key === 'Escape') {
            clearHover()
            return
        }
        const current = hover ?? { row: 0, col: 0 }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            pick(current.row, current.col)
            return
        }
        const lastCol = layout.columns.length - 1
        const row = current.row ?? 0
        const moves: Record<string, { row: number; col: number }> = {
            ArrowLeft: { row, col: Math.max(0, current.col - 1) },
            ArrowRight: { row, col: Math.min(lastCol, current.col + 1) },
            ArrowUp: { row: Math.max(0, row - 1), col: current.col },
            ArrowDown: { row: Math.min(rows.length - 1, row + 1), col: current.col },
            Home: { row, col: 0 },
            End: { row, col: lastCol },
        }
        const next = moves[event.key]
        if (!next) return
        event.preventDefault()
        setHover(next)
        onFocusTerm(rows[next.row].entry.id)
        // Keep the chosen cell clear of the two fixed columns when the grid scrolls.
        const node = scrollRef.current
        const column = layout.columns[next.col]
        if (node && column) {
            if (column.x < node.scrollLeft) node.scrollLeft = column.x - 8
            else if (column.x + column.width > node.scrollLeft + node.clientWidth - labelW - totalW) {
                node.scrollLeft = column.x + column.width - (node.clientWidth - labelW - totalW) + 8
            }
        }
    }

    const onFocus = (event: FocusEvent<HTMLDivElement>) => {
        if (event.target !== event.currentTarget || hover || rows.length === 0) return
        setHover({ row: 0, col: 0 })
        onFocusTerm(rows[0].entry.id)
    }

    const onBlur = (event: FocusEvent<HTMLDivElement>) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        clearHover()
    }

    const multiAct = layout !== null && layout.acts.length > 1
    const sumTop = multiAct ? ACT_H : 0
    const rowsTop = sumTop + SUM_H
    const axisTop = rowsTop + rows.length * ROW_H
    const cellH = CELL_H[view.shape]
    const focusShown = focusedTermId !== null && rows.some((row) => row.entry.id === focusedTermId)

    const hoverColumn = hover && layout ? layout.columns[hover.col] ?? null : null
    const hoverRow = hover && hover.row !== null ? rows[hover.row] ?? null : null
    const hoverRowIndex = hoverRow && hover ? hover.row : null
    const hoverCount = hover && hoverRow ? hoverRow.counts[hover.col] ?? 0 : 0
    const hoverColumnTotal = hover ? scale.columnTotals[hover.col] ?? 0 : 0
    // On the totals row the detail names who is in the column, most mentioned first.
    const hoverLeaders = hover && hoverColumn && !hoverRow
        ? rows
            .map((row) => ({ id: row.entry.id, title: row.entry.title, count: row.counts[hover.col] ?? 0 }))
            .filter((item) => item.count > 0)
            .sort((a, b) => b.count - a.count)
            .slice(0, 3)
        : []
    const hoverColumnLabel = hoverColumn
        ? hoverColumn.chapterFrom === hoverColumn.chapterTo
            ? t('heatmap.chapterNumber', { number: hoverColumn.chapterFrom })
            : t('heatmap.chapterRange', { from: hoverColumn.chapterFrom, to: hoverColumn.chapterTo })
        : ''
    const hoverColumnTitle = hoverColumn ? hoverColumn.chapterTitle.trim() : ''
    const tipX = hoverColumn ? labelW + hoverColumn.x + hoverColumn.width / 2 - scrollLeft : 0
    const tipTop = hoverRowIndex === null ? sumTop : rowsTop + hoverRowIndex * ROW_H + (ROW_H - cellH) / 2

    return (
        <ReviewCard
            icon={<Grid3x3 />}
            title={t('heatmapTitle')}
            hint={t('heatmapHint')}
            className={className}
            actions={(
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs">
                            {t('displayTerms', { count: selectedTermIds.length })}<ChevronDown className="h-3.5 w-3.5" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-[420px] w-72 overflow-y-auto p-0">
                        <div className="sticky top-0 z-10 bg-popover p-1 pb-0">
                            <DropdownMenuLabel>{t('chooseTerms')}</DropdownMenuLabel>
                            {TOP_PRESETS.map((n) => {
                                const checked = selection.mode === 'top' && selection.n === n
                                return (
                                    <DropdownMenuItem key={n} className="pl-8" onSelect={() => persistSelection({ mode: 'top', n })}>
                                        {checked ? (
                                            <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
                                                <Check className="size-4" />
                                            </span>
                                        ) : null}
                                        {t('topTerms', { count: n })}
                                    </DropdownMenuItem>
                                )
                            })}
                            <DropdownMenuSeparator />
                        </div>
                        <div className="p-1 pt-0">
                            {rankedEntries.map((entry) => (
                                <DropdownMenuCheckboxItem
                                    key={entry.id}
                                    checked={selectedTermIds.includes(entry.id)}
                                    onCheckedChange={(checked) => {
                                        const nextIds = checked === true
                                            ? selectedTermIds.includes(entry.id) ? selectedTermIds : [...selectedTermIds, entry.id]
                                            : selectedTermIds.filter((id) => id !== entry.id)
                                        persistSelection({ mode: 'custom', ids: nextIds })
                                    }}
                                >
                                    <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                                    <span className="ml-2 text-xs tabular-nums text-muted-foreground">{mentionMatrix.totalByTermId.get(entry.id) ?? 0}</span>
                                </DropdownMenuCheckboxItem>
                            ))}
                        </div>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        >
            {selectedEntries.length === 0 || timeline.length === 0 ? (
                <ReviewEmpty>{t('heatmapEmpty')}</ReviewEmpty>
            ) : (
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <ToolbarGroup label={t('heatmap.sortLabel')}>
                            <Segmented<HeatSort>
                                ariaLabel={t('heatmap.sortLabel')}
                                value={view.sort}
                                onChange={(sort) => changeView({ sort })}
                                options={[
                                    { value: 'total', label: t('heatmap.sortTotal') },
                                    { value: 'first', label: t('heatmap.sortFirst') },
                                ]}
                            />
                        </ToolbarGroup>
                        <ToolbarGroup label={t('heatmap.shapeLabel')}>
                            <Segmented<HeatShape>
                                ariaLabel={t('heatmap.shapeLabel')}
                                value={view.shape}
                                onChange={(shape) => changeView({ shape })}
                                options={[
                                    { value: 'square', label: t('heatmap.shapeSquare') },
                                    { value: 'band', label: t('heatmap.shapeBand') },
                                ]}
                            />
                        </ToolbarGroup>
                        <div className="ml-auto flex items-center gap-[3px] text-[11px] text-muted-foreground" aria-hidden="true">
                            <span className="mr-1">{t('legendFewer')}</span>
                            {Array.from({ length: HEAT_LEVELS + 1 }, (_, level) => (
                                <span key={level} className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: heatColor(level) }} />
                            ))}
                            <span className="ml-1">{t('legendMore')}</span>
                        </div>
                    </div>

                    <div className="relative">
                        <div
                            ref={scrollRef}
                            className="onw-editor-scrollbar overflow-x-auto"
                            style={{ minHeight: SUM_H + selectedEntries.length * ROW_H + AXIS_H }}
                            onScroll={(event) => setScrollLeft(event.currentTarget.scrollLeft)}
                        >
                            {layout ? (
                                <div
                                    role="group"
                                    aria-label={t('heatmap.chartLabel')}
                                    tabIndex={0}
                                    className="relative rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                                    style={{ width: labelW + layout.width + totalW, height: axisTop + AXIS_H }}
                                    onKeyDown={onKeyDown}
                                    onFocus={onFocus}
                                    onBlur={onBlur}
                                    onPointerLeave={clearHover}
                                >
                                    {hoverColumn ? (
                                        <div
                                            aria-hidden="true"
                                            className="pointer-events-none absolute rounded-[5px]"
                                            style={{ left: labelW + hoverColumn.x - 2, width: hoverColumn.width + 4, top: sumTop, height: axisTop - sumTop, backgroundColor: HOVER_COLUMN_COLOR }}
                                        />
                                    ) : null}

                                    {multiAct ? (
                                        <div className="relative z-[1] flex" style={{ height: ACT_H }}>
                                            <div className={STICK_LEFT} style={{ width: labelW }} />
                                            <div className="relative shrink-0" style={{ width: layout.width }}>
                                                {layout.acts.map((act) => {
                                                    const label = t('heatmap.act', { number: act.number })
                                                    return (
                                                        <div
                                                            key={act.key}
                                                            title={label}
                                                            className="absolute top-0 h-4 overflow-hidden whitespace-nowrap border-b border-foreground/15 text-[10px] font-medium leading-none text-muted-foreground"
                                                            style={{ left: act.x, width: act.width }}
                                                        >
                                                            {estimateTextWidth(label) + 2 <= act.width ? label : null}
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                            <div className={STICK_RIGHT} style={{ width: totalW }} />
                                        </div>
                                    ) : null}

                                    <div className="relative z-[1] flex" style={{ height: SUM_H }} onPointerEnter={() => onFocusTerm(null)}>
                                        <div className={cn(STICK_LEFT, 'flex items-end px-1.5 pb-0.5 text-[11px] leading-none text-muted-foreground')} style={{ width: labelW, height: SUM_BAR_H + 1 }}>
                                            <span className="truncate">{t('heatmap.sum')}</span>
                                        </div>
                                        <div
                                            className="relative shrink-0 cursor-pointer border-b border-foreground/10"
                                            style={{ width: layout.width, height: SUM_BAR_H + 1 }}
                                            onPointerMove={(event) => pointAt(null, event.clientX - event.currentTarget.getBoundingClientRect().left)}
                                            onClick={(event) => pickAt(null, event.clientX - event.currentTarget.getBoundingClientRect().left)}
                                        >
                                            <SumBars columns={layout.columns} totals={scale.columnTotals} max={scale.maxColumnTotal} />
                                            {hoverColumn && hoverColumnTotal > 0 ? (
                                                <i
                                                    className="absolute bottom-0 block"
                                                    style={{
                                                        left: hoverColumn.x,
                                                        width: hoverColumn.width,
                                                        height: Math.max(2, Math.round((hoverColumnTotal / scale.maxColumnTotal) * SUM_BAR_H)),
                                                        borderRadius: `${Math.min(2, hoverColumn.width / 2)}px ${Math.min(2, hoverColumn.width / 2)}px 0 0`,
                                                        backgroundColor: REVIEW_ACCENT,
                                                    }}
                                                />
                                            ) : null}
                                        </div>
                                        <div className={STICK_RIGHT} style={{ width: totalW }} />
                                    </div>

                                    {rows.map((row, rowIndex) => {
                                        const focused = focusShown && focusedTermId === row.entry.id
                                        const dimmed = focusShown && !focused
                                        return (
                                            <div
                                                key={row.entry.id}
                                                className="relative z-[1] flex items-center"
                                                style={{ height: ROW_H }}
                                                onPointerEnter={() => onFocusTerm(row.entry.id)}
                                            >
                                                <button
                                                    type="button"
                                                    data-term-entry-trigger="true"
                                                    title={row.entry.title}
                                                    onClick={() => dispatchOpenTermEntry({ novelId, entryId: row.entry.id, tab: 'details' })}
                                                    className={cn(STICK_LEFT, 'group/label flex h-full items-center pr-2 text-left outline-none')}
                                                    style={{ width: labelW }}
                                                >
                                                    <span className={cn(
                                                        'flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-[3px] transition-[opacity,background-color] duration-200 group-hover/label:bg-muted group-focus-visible/label:bg-muted',
                                                        dimmed && 'opacity-40'
                                                    )}>
                                                        <TermAvatar entry={row.entry} className="h-5 w-5" />
                                                        <span className={cn('min-w-0 flex-1 truncate text-[13px] font-medium transition-colors', focused && 'text-orange-600 dark:text-orange-300')}>
                                                            {row.entry.title}
                                                        </span>
                                                    </span>
                                                </button>
                                                <div className={cn('shrink-0 transition-opacity duration-200', dimmed && 'opacity-35')}>
                                                    <HeatCells
                                                        columns={layout.columns}
                                                        counts={row.counts}
                                                        cap={scale.cap}
                                                        shape={view.shape}
                                                        width={layout.width}
                                                        rowIndex={rowIndex}
                                                        onPoint={pointAt}
                                                        onPick={pickAt}
                                                    />
                                                </div>
                                                <div className={cn(STICK_RIGHT, 'flex h-full items-center pl-3')} style={{ width: totalW }}>
                                                    <span
                                                        className={cn('flex items-center gap-2 transition-opacity duration-200', dimmed && 'opacity-40')}
                                                        title={t('heatmap.mentions', { count: row.total })}
                                                    >
                                                        {compact ? null : (
                                                            <span className="block h-1.5 shrink-0" style={{ width: TOTAL_BAR_W }}>
                                                                <i
                                                                    className="onw-heat-fade block h-full rounded-full"
                                                                    style={{ width: row.total > 0 ? Math.max(2, Math.round((row.total / scale.maxTotal) * TOTAL_BAR_W)) : 0, backgroundColor: TOTAL_COLOR }}
                                                                />
                                                            </span>
                                                        )}
                                                        <span className="text-[11px] tabular-nums text-muted-foreground">{row.total.toLocaleString(locale)}</span>
                                                    </span>
                                                </div>
                                            </div>
                                        )
                                    })}

                                    <div className="relative z-[1] flex" style={{ height: AXIS_H }}>
                                        <div className={STICK_LEFT} style={{ width: labelW }} />
                                        <div className="relative shrink-0" style={{ width: layout.width }}>
                                            {layout.ticks.map((tick) => (
                                                <span
                                                    key={tick.key}
                                                    className="absolute top-1.5 text-[10px] leading-none tabular-nums text-muted-foreground"
                                                    style={{ left: tick.x, transform: 'translateX(-50%)' }}
                                                >
                                                    {tick.label}
                                                </span>
                                            ))}
                                        </div>
                                        <div className={STICK_RIGHT} style={{ width: totalW }} />
                                    </div>

                                    {hoverColumn && hoverRowIndex !== null ? (
                                        <div
                                            aria-hidden="true"
                                            className="pointer-events-none absolute z-[2] rounded-[6px] border-[1.5px] border-foreground/70"
                                            style={{
                                                left: labelW + hoverColumn.x - 2,
                                                width: hoverColumn.width + 4,
                                                top: rowsTop + hoverRowIndex * ROW_H + (ROW_H - cellH) / 2 - 2,
                                                height: cellH + 4,
                                            }}
                                        />
                                    ) : null}
                                </div>
                            ) : null}
                        </div>

                        {hoverColumn ? (
                            <div
                                className={cn(REVIEW_TOOLTIP_CLASS, 'max-w-[280px]')}
                                style={{ left: Math.min(Math.max(tipX, 120), Math.max(120, width - 120)), top: tipTop - 8, transform: 'translate(-50%, -100%)' }}
                            >
                                <div className="truncate font-medium">
                                    {hoverColumnLabel}
                                    {hoverColumnTitle ? <span className="text-muted-foreground"> · {hoverColumnTitle}</span> : null}
                                </div>
                                {hoverRow ? (
                                    <div className="mt-1 flex items-center gap-2">
                                        <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: heatColor(heatLevel(hoverCount, scale.cap)) }} aria-hidden="true" />
                                        <span className="min-w-0 truncate">{hoverRow.entry.title}</span>
                                        <span className="ml-auto whitespace-nowrap pl-3 font-semibold tabular-nums">
                                            {hoverCount > 0 ? t('heatmap.mentions', { count: hoverCount }) : t('heatmap.noMention')}
                                        </span>
                                    </div>
                                ) : (
                                    <>
                                        <div className="mt-1 whitespace-nowrap font-semibold tabular-nums">
                                            {t('heatmap.columnSum', { count: hoverColumnTotal })}
                                        </div>
                                        {hoverLeaders.map((leader) => (
                                            <div key={leader.id} className="mt-0.5 flex items-center gap-2 text-muted-foreground">
                                                <span className="min-w-0 truncate">{leader.title}</span>
                                                <span className="ml-auto pl-3 tabular-nums">{leader.count.toLocaleString(locale)}</span>
                                            </div>
                                        ))}
                                    </>
                                )}
                            </div>
                        ) : null}
                    </div>

                    {layout && layout.chaptersPerColumn > 1 ? (
                        <p className="text-[11px] text-muted-foreground">{t('heatmap.binned', { count: layout.chaptersPerColumn })}</p>
                    ) : null}
                </div>
            )}
        </ReviewCard>
    )
}
