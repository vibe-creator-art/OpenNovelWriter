'use client'

import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ArrowDown, ArrowUp, ListOrdered } from 'lucide-react'
import { cn } from '@/lib/utils'
import { dispatchOpenTermEntry } from '@/components/editor/terms/term-entry-events'
import type { TermEntry } from '@/components/editor/terms/types'
import type { MentionMatrix, TimelineChapter } from '@/components/editor/review/review-data'
import {
    REVIEW_ACCENT,
    REVIEW_NEUTRAL,
    ReviewCard,
    ReviewEmpty,
    Segmented,
    useElementSize,
} from '@/components/editor/review/review-ui'
import { TermAvatar } from '@/components/editor/terms/term-avatar'

/** How many stretches the book is cut into for a term's spread. */
export const TERM_SPREAD_BUCKETS = 24
/** A term that was named this often and then stayed away this many chapters is flagged as dropped. */
export const DROPPED_MIN_MENTIONS = 10
export const DROPPED_MIN_CHAPTERS = 10

/** A run of timeline chapters, `start` inclusive, `end` exclusive. */
export type SpreadBucket = {
    start: number
    end: number
    fromChapter: number
    toChapter: number
}

export type TermStat = {
    entry: TermEntry
    mentions: number
    /** Chapters that name the term at least once. */
    chapterCount: number
    /** Timeline index of the first / last chapter that names the term; -1 when it is never named. */
    firstIndex: number
    lastIndex: number
    firstChapter: TimelineChapter | null
    lastChapter: TimelineChapter | null
    /** Chapters between the term's last appearance and the last chapter; null when it is never named. */
    silentChapters: number | null
    /** It mattered (many mentions) and then went quiet for a long stretch. */
    dropped: boolean
    /** Mentions per stretch of the book, one value per `buildSpreadBuckets` bucket. */
    spread: number[]
}

/** Even runs of chapters across the book; one chapter per bucket when the book is shorter than `count`. */
export function buildSpreadBuckets(timeline: TimelineChapter[], count = TERM_SPREAD_BUCKETS): SpreadBucket[] {
    const total = Math.min(count, timeline.length)
    const buckets: SpreadBucket[] = []
    for (let index = 0; index < total; index++) {
        const start = Math.floor((index * timeline.length) / total)
        const end = Math.floor(((index + 1) * timeline.length) / total)
        buckets.push({ start, end, fromChapter: timeline[start].number, toChapter: timeline[end - 1].number })
    }
    return buckets
}

export function buildTermStats(
    entries: TermEntry[],
    timeline: TimelineChapter[],
    mentionMatrix: MentionMatrix,
    spreadBuckets = TERM_SPREAD_BUCKETS
): TermStat[] {
    const buckets = buildSpreadBuckets(timeline, spreadBuckets)
    const finalChapter = timeline.at(-1)?.number ?? 0
    return entries.map((entry) => {
        const counts = mentionMatrix.chapterCountsByTermId.get(entry.id) ?? []
        let firstIndex = -1
        let lastIndex = -1
        let chapterCount = 0
        for (let index = 0; index < timeline.length; index++) {
            if ((counts[index] ?? 0) <= 0) continue
            if (firstIndex < 0) firstIndex = index
            lastIndex = index
            chapterCount += 1
        }
        const mentions = mentionMatrix.totalByTermId.get(entry.id) ?? 0
        const firstChapter = firstIndex < 0 ? null : timeline[firstIndex]
        const lastChapter = lastIndex < 0 ? null : timeline[lastIndex]
        const silentChapters = lastChapter ? finalChapter - lastChapter.number : null
        const spread = buckets.map((bucket) => {
            let sum = 0
            for (let index = bucket.start; index < bucket.end; index++) sum += counts[index] ?? 0
            return sum
        })
        return {
            entry,
            mentions,
            chapterCount,
            firstIndex,
            lastIndex,
            firstChapter,
            lastChapter,
            silentChapters,
            dropped: silentChapters !== null && silentChapters >= DROPPED_MIN_CHAPTERS && mentions >= DROPPED_MIN_MENTIONS,
            spread,
        }
    })
}

type SortKey = 'mentions' | 'chapters' | 'first' | 'last' | 'silent'
type SortState = { key: SortKey; desc: boolean }
type CategoryFilter = 'all' | 'characters' | 'locations' | 'others'

/** The direction a column sorts in when it is first picked: biggest first, except for "where it starts". */
const FIRST_DIRECTION_DESC: Record<SortKey, boolean> = { mentions: true, chapters: true, first: false, last: false, silent: true }

function sortValue(row: TermStat, key: SortKey) {
    if (key === 'mentions') return row.mentions
    if (key === 'chapters') return row.chapterCount
    if (key === 'first') return row.firstIndex
    if (key === 'last') return row.lastIndex
    return row.silentChapters ?? 0
}

/** Terms never named stay at the bottom whatever the sort: they have nothing to rank by. */
function sortStats(rows: TermStat[], sort: SortState, collator: Intl.Collator) {
    const named = rows.filter((row) => row.mentions > 0)
    const unnamed = rows.filter((row) => row.mentions === 0)
    named.sort((a, b) => {
        const diff = sortValue(a, sort.key) - sortValue(b, sort.key)
        if (diff !== 0) return sort.desc ? -diff : diff
        return b.mentions - a.mentions || collator.compare(a.entry.title, b.entry.title)
    })
    unnamed.sort((a, b) => collator.compare(a.entry.title, b.entry.title))
    return [...named, ...unnamed]
}

function matchesFilter(entry: TermEntry, filter: CategoryFilter) {
    if (filter === 'all') return true
    if (filter === 'others') return entry.categoryId !== 'characters' && entry.categoryId !== 'locations'
    return entry.categoryId === filter
}

// Column widths in px. The name column takes what is left and never gets narrower than NAME_MIN_W:
// below that the sparkline shrinks, then the optional columns go, from the right, rather than
// squeezing every cell. On a wide card the numbers get a little more air and the sparkline takes
// what the name does not need, so the figures do not huddle at the far right.
const RANK_W = 44
const TRAIL_W = 12
const NAME_MIN_W = 130
/** On a wide card the name keeps this much; the rest goes to the sparkline (up to SPARK_MAX_W). */
const NAME_COMFORT_W = 240
const SPARK_MAX_W = 420
const WIDE_TABLE_W = 900
/** The spread cell's padding around its sparkline. */
const SPREAD_PAD = 16

type TableLayout = {
    chapterCount: boolean
    first: boolean
    /** Sparkline width; 0 hides the spread column. */
    spark: number
    mentionsW: number
    chapterCountW: number
    /** "第 12 章" and the "23 章" pill grow with the chapter count's digits. */
    chapterW: number
    silentW: number
}

const LAYOUT_STEPS: Array<Pick<TableLayout, 'chapterCount' | 'first' | 'spark'>> = [
    { chapterCount: true, first: true, spark: 88 },
    { chapterCount: true, first: true, spark: 64 },
    { chapterCount: true, first: true, spark: 0 },
    { chapterCount: true, first: false, spark: 0 },
    { chapterCount: false, first: false, spark: 0 },
]

function tableLayout(width: number, lastChapter: number): TableLayout {
    const digits = String(Math.max(1, lastChapter)).length
    const wide = width >= WIDE_TABLE_W
    const mentionsW = wide ? 96 : 64
    // Room for its header, "Chapters", at 11px.
    const chapterCountW = wide ? 76 : 64
    // About 30px of "第  章" (or "Ch. "), 7px a digit, and the cell's and the button's padding.
    const chapterW = 46 + digits * 7 + (wide ? 12 : 0)
    const silentW = 46 + digits * 7 + (wide ? 12 : 0)
    const used = (step: (typeof LAYOUT_STEPS)[number]) => RANK_W + TRAIL_W + mentionsW + chapterW + silentW
        + (step.chapterCount ? chapterCountW : 0)
        + (step.first ? chapterW : 0)
        + (step.spark > 0 ? step.spark + SPREAD_PAD : 0)
    const widths = { mentionsW, chapterCountW, chapterW, silentW }
    // Before the first measurement keep everything; the observer corrects it before the user can read it.
    if (width <= 0) return { ...LAYOUT_STEPS[0], ...widths }
    const step = LAYOUT_STEPS.find((candidate) => width - used(candidate) >= NAME_MIN_W) ?? LAYOUT_STEPS[LAYOUT_STEPS.length - 1]
    const spare = width - used(step) - NAME_COMFORT_W
    const spark = step === LAYOUT_STEPS[0] && spare > 0 ? Math.min(SPARK_MAX_W, step.spark + spare) : step.spark
    return { ...step, spark, ...widths }
}

/** Stretches of the book a sparkline of this width shows: about one per 4.5px, in steps of 12 so a resize rarely recounts. */
function spreadBucketCount(sparkWidth: number) {
    return Math.max(TERM_SPREAD_BUCKETS, Math.min(96, Math.round(sparkWidth / 4.5 / 12) * 12))
}

const SPARK_BASE_H = 18
const FOCUS_TINT = 'color-mix(in srgb, var(--review-accent) 10%, transparent)'
const HEAD_CELL = 'sticky top-0 z-10 h-8 border-b bg-card px-2 text-[11px] font-medium text-muted-foreground'
const BODY_CELL = 'border-b border-border/50 px-2 align-middle'

type TermTableProps = {
    novelId: string
    /** Active terms only. */
    entries: TermEntry[]
    timeline: TimelineChapter[]
    mentionMatrix: MentionMatrix
    /** The term highlighted across the page (graph, heat map, this table). */
    focusedTermId: string | null
    /** Called with a row's term on hover, and with null when the pointer leaves the table. */
    onFocusTerm: (termId: string | null) => void
    onNavigateToChapter: (chapterId: string) => void
    className?: string
}

export function TermTable({
    novelId,
    entries,
    timeline,
    mentionMatrix,
    focusedTermId,
    onFocusTerm,
    onNavigateToChapter,
    className,
}: TermTableProps) {
    const t = useTranslations('editor.reviewDashboard.termTable')
    const locale = useLocale()
    const bodyRef = useRef<HTMLDivElement>(null)
    const { width } = useElementSize(bodyRef)
    const [filter, setFilter] = useState<CategoryFilter>('all')
    const [sort, setSort] = useState<SortState>({ key: 'mentions', desc: true })

    // The table bleeds to the card's edges (-mx-5), so it is 40px wider than the measured body.
    const layout = tableLayout(width > 0 ? width + 40 : 0, timeline.at(-1)?.number ?? 1)
    const bucketCount = spreadBucketCount(layout.spark)
    const stats = useMemo(() => buildTermStats(entries, timeline, mentionMatrix, bucketCount), [bucketCount, entries, mentionMatrix, timeline])
    const buckets = useMemo(() => buildSpreadBuckets(timeline, bucketCount), [bucketCount, timeline])
    const rows = useMemo(
        () => sortStats(stats.filter((row) => matchesFilter(row.entry, filter)), sort, new Intl.Collator(locale)),
        [filter, locale, sort, stats]
    )
    const maxMentions = rows.reduce((max, row) => Math.max(max, row.mentions), 1)
    const droppedCount = stats.filter((row) => row.dropped).length
    const bucketLabels = useMemo(() => buckets.map((bucket) => bucket.fromChapter === bucket.toChapter
        ? t('chapterShort', { index: bucket.fromChapter })
        : t('chapterRange', { from: bucket.fromChapter, to: bucket.toChapter })), [buckets, t])

    const openTerm = useCallback((entryId: string) => {
        dispatchOpenTermEntry({ novelId, entryId, tab: 'details' })
    }, [novelId])

    const pickSort = (key: SortKey) => {
        setSort((previous) => previous.key === key ? { key, desc: !previous.desc } : { key, desc: FIRST_DIRECTION_DESC[key] })
    }

    const sortHeader = (key: SortKey, label: string, title: string) => {
        const active = sort.key === key
        const Arrow = sort.desc ? ArrowDown : ArrowUp
        return (
            <th
                scope="col"
                className={cn(HEAD_CELL, 'text-right')}
                aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
            >
                <button
                    type="button"
                    title={title}
                    onClick={() => pickSort(key)}
                    className={cn(
                        'relative whitespace-nowrap rounded px-0.5 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
                        active && 'text-foreground'
                    )}
                >
                    {/* The arrow hangs off the label's left so picking a column never shifts or wraps its label. */}
                    {active ? <Arrow className="absolute right-full top-1/2 h-3 w-3 -translate-y-1/2" aria-hidden="true" /> : null}
                    {label}
                </button>
            </th>
        )
    }

    return (
        <ReviewCard
            icon={<ListOrdered />}
            title={t('title')}
            hint={droppedCount > 0 ? t('hintDropped', { count: droppedCount, chapters: DROPPED_MIN_CHAPTERS }) : t('hint')}
            className={className}
            bodyClassName="flex flex-col"
            actions={entries.length > 0 ? (
                <Segmented
                    value={filter}
                    onChange={setFilter}
                    ariaLabel={t('filterLabel')}
                    options={[
                        { value: 'all', label: t('filterAll') },
                        { value: 'characters', label: t('filterCharacters') },
                        { value: 'locations', label: t('filterLocations') },
                        { value: 'others', label: t('filterOthers') },
                    ]}
                />
            ) : undefined}
        >
            <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col">
                {entries.length === 0 ? (
                    <ReviewEmpty>{t('empty')}</ReviewEmpty>
                ) : rows.length === 0 ? (
                    <ReviewEmpty>{t('emptyFilter')}</ReviewEmpty>
                ) : (
                    <div
                        className="onw-editor-scrollbar -mx-5 -mb-5 min-h-0 flex-1 overflow-y-auto rounded-b-2xl pb-2"
                        onMouseLeave={() => onFocusTerm(null)}
                    >
                        <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
                            <colgroup>
                                <col style={{ width: RANK_W }} />
                                <col />
                                <col style={{ width: layout.mentionsW }} />
                                {layout.chapterCount ? <col style={{ width: layout.chapterCountW }} /> : null}
                                {layout.first ? <col style={{ width: layout.chapterW }} /> : null}
                                <col style={{ width: layout.chapterW }} />
                                <col style={{ width: layout.silentW }} />
                                {layout.spark > 0 ? <col style={{ width: layout.spark + SPREAD_PAD }} /> : null}
                                <col style={{ width: TRAIL_W }} />
                            </colgroup>
                            <thead>
                                <tr>
                                    <th scope="col" className={cn(HEAD_CELL, 'pl-5 text-left')}>#</th>
                                    <th scope="col" className={cn(HEAD_CELL, 'text-left')}>{t('colTerm')}</th>
                                    {sortHeader('mentions', t('colMentions'), t('colMentionsTitle'))}
                                    {layout.chapterCount ? sortHeader('chapters', t('colChapters'), t('colChaptersTitle')) : null}
                                    {layout.first ? sortHeader('first', t('colFirst'), t('colFirstTitle')) : null}
                                    {sortHeader('last', t('colLast'), t('colLastTitle'))}
                                    {sortHeader('silent', t('colSilent'), t('colSilentTitle'))}
                                    {layout.spark > 0 ? (
                                        <th scope="col" className={cn(HEAD_CELL, 'pl-3 pr-1 text-left')} title={t('colSpreadTitle')}>{t('colSpread')}</th>
                                    ) : null}
                                    <th scope="col" className={HEAD_CELL} aria-hidden="true" />
                                </tr>
                            </thead>
                            <tbody>
                                {/* Named terms come first, so a named term's place in the list is its rank. */}
                                {rows.map((row, index) => (
                                    <TermRow
                                        key={row.entry.id}
                                        row={row}
                                        rank={row.mentions > 0 ? index + 1 : null}
                                        focused={row.entry.id === focusedTermId}
                                        maxMentions={maxMentions}
                                        showChapterCount={layout.chapterCount}
                                        showFirst={layout.first}
                                        sparkWidth={layout.spark}
                                        bucketLabels={bucketLabels}
                                        onHover={onFocusTerm}
                                        onOpen={openTerm}
                                        onJump={onNavigateToChapter}
                                    />
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </ReviewCard>
    )
}

function Dash() {
    return <span className="text-xs text-muted-foreground/60">—</span>
}

const TermRow = memo(function TermRow({
    row,
    rank,
    focused,
    maxMentions,
    showChapterCount,
    showFirst,
    sparkWidth,
    bucketLabels,
    onHover,
    onOpen,
    onJump,
}: {
    row: TermStat
    rank: number | null
    focused: boolean
    maxMentions: number
    showChapterCount: boolean
    showFirst: boolean
    /** 0 hides the spread column. */
    sparkWidth: number
    bucketLabels: string[]
    onHover: (termId: string | null) => void
    onOpen: (entryId: string) => void
    onJump: (chapterId: string) => void
}) {
    const t = useTranslations('editor.reviewDashboard.termTable')
    const { entry } = row
    const named = row.mentions > 0

    const chapterCell = (chapter: TimelineChapter | null) => {
        if (!chapter) return <Dash />
        return (
            <button
                type="button"
                onClick={() => onJump(chapter.id)}
                title={t('jumpTitle', { chapter: chapter.number, title: chapter.title })}
                className="whitespace-nowrap rounded px-1 py-0.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
                {t('chapterShort', { index: chapter.number })}
            </button>
        )
    }

    let silent = <Dash />
    if (row.silentChapters !== null && row.silentChapters > 0) {
        silent = row.dropped ? (
            <span
                title={t('droppedTitle', { mentions: row.mentions, count: row.silentChapters })}
                className="inline-flex h-5 items-center whitespace-nowrap rounded-full bg-amber-500/15 px-2 text-[11px] font-semibold tabular-nums text-amber-700 ring-1 ring-inset ring-amber-500/30 dark:text-amber-300"
            >
                {t('chapterCount', { count: row.silentChapters })}
            </span>
        ) : (
            <span className="text-xs tabular-nums" title={t('silentTitle', { count: row.silentChapters })}>
                {row.silentChapters.toLocaleString()}
            </span>
        )
    }

    return (
        <tr
            className="h-9 transition-colors hover:bg-muted/45"
            style={focused ? { backgroundColor: FOCUS_TINT } : undefined}
            onMouseEnter={() => onHover(entry.id)}
            onFocus={() => onHover(entry.id)}
        >
            <td
                className={cn(BODY_CELL, 'pl-5 text-xs tabular-nums text-muted-foreground')}
                style={focused ? { boxShadow: `inset 3px 0 0 ${REVIEW_ACCENT}` } : undefined}
            >
                {rank ?? '—'}
            </td>
            <td className={BODY_CELL}>
                <button
                    type="button"
                    data-term-entry-trigger="true"
                    onClick={() => onOpen(entry.id)}
                    title={t('openTerm', { name: entry.title })}
                    className="group/name flex w-full min-w-0 items-center gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
                >
                    <TermAvatar entry={entry} className="h-6 w-6" />
                    <span className={cn(
                        'min-w-0 truncate text-[13px] font-medium underline-offset-[3px] group-hover/name:underline',
                        !named && 'text-muted-foreground'
                    )}>
                        {entry.title}
                    </span>
                </button>
            </td>
            <td className={cn(BODY_CELL, 'text-right')}>
                {named ? (
                    <div className="flex flex-col items-end gap-[3px]">
                        <span className="text-[13px] font-medium leading-none tabular-nums">{row.mentions.toLocaleString()}</span>
                        <span className="block h-[3px] w-full overflow-hidden rounded-full" style={{ backgroundColor: REVIEW_NEUTRAL }}>
                            <span
                                className="block h-full rounded-full"
                                style={{ width: `${Math.max(4, (row.mentions / maxMentions) * 100)}%`, backgroundColor: REVIEW_ACCENT }}
                            />
                        </span>
                    </div>
                ) : <Dash />}
            </td>
            {showChapterCount ? (
                <td className={cn(BODY_CELL, 'text-right text-xs tabular-nums')}>
                    {named ? row.chapterCount.toLocaleString() : <Dash />}
                </td>
            ) : null}
            {showFirst ? <td className={cn(BODY_CELL, 'px-1 text-right')}>{chapterCell(row.firstChapter)}</td> : null}
            <td className={cn(BODY_CELL, 'px-1 text-right')}>{chapterCell(row.lastChapter)}</td>
            <td className={cn(BODY_CELL, 'text-right')}>{silent}</td>
            {sparkWidth > 0 ? (
                <td className={cn(BODY_CELL, 'pl-3 pr-1')}>
                    {named ? <Sparkline values={row.spread} labels={bucketLabels} width={sparkWidth} /> : <Dash />}
                </td>
            ) : null}
            <td className={BODY_CELL} />
        </tr>
    )
})

/** Mentions across the book, each bar scaled to the term's own busiest stretch so the shape shows. */
function Sparkline({ values, labels, width }: { values: number[]; labels: string[]; width: number }) {
    const t = useTranslations('editor.reviewDashboard.termTable')
    if (values.length === 0) return null
    // A long sparkline gets a little more height so its peaks do not look flattened.
    const height = width > 200 ? 22 : SPARK_BASE_H
    const max = Math.max(1, ...values)
    const slot = width / values.length
    const barW = Math.max(1, Math.min(4, slot - 1.25))
    return (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
            <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} stroke={REVIEW_NEUTRAL} strokeWidth={1} />
            {values.map((value, index) => {
                const barH = value > 0 ? Math.max(2, (value / max) * (height - 1)) : 0
                return barH > 0 ? (
                    <rect
                        key={`bar-${index}`}
                        x={index * slot + (slot - barW) / 2}
                        y={height - barH}
                        width={barW}
                        height={barH}
                        rx={Math.min(1, barW / 2)}
                        fill={REVIEW_ACCENT}
                    />
                ) : null
            })}
            {values.map((value, index) => (
                <rect key={`hit-${index}`} x={index * slot} y={0} width={slot} height={height} fill="transparent">
                    <title>{t('spreadTitle', { range: labels[index] ?? '', count: value })}</title>
                </rect>
            ))}
        </svg>
    )
}
