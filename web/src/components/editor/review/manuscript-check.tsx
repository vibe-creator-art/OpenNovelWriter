'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ChevronRight, CircleCheck, Stethoscope } from 'lucide-react'
import type { Chapter } from '@/lib/api'
import { sortChapters } from '@/components/editor/review/review-data'
import { REVIEW_GOOD, ReviewCard, ReviewEmpty, Segmented } from '@/components/editor/review/review-ui'

type Kind = 'long' | 'short' | 'noSummary' | 'empty'
type Filter = 'all' | Kind

type Finding = {
    key: string
    kind: Kind
    chapter: Chapter
    /** 1-based position of the chapter in reading order. */
    number: number
    /** Words against the median, for a length finding. */
    ratio: number
}

const KINDS: readonly Kind[] = ['long', 'short', 'noSummary', 'empty']
const LONG_FACTOR = 1.8
const SHORT_FACTOR = 0.4
/** With fewer chapters than this, a median says nothing about what a usual chapter is. */
const MIN_CHAPTERS_FOR_LENGTH = 3

/** One hue per kind of finding; badges tint their background with it and darken their text toward it. */
const KIND_HUE: Record<Kind, string> = {
    long: 'var(--review-accent)',
    short: 'var(--review-series-2)',
    noSummary: 'var(--review-series-7)',
    empty: 'var(--muted-foreground)',
}

function median(values: number[]) {
    const sorted = values.slice().sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Chapters far from the usual length, with no summary, or with no text yet, in reading order. */
function examine(chapters: Chapter[]) {
    const ordered = sortChapters(chapters)
    const lengths = ordered.map((chapter) => chapter.wordCount).filter((words) => words > 0)
    const typical = lengths.length >= MIN_CHAPTERS_FOR_LENGTH ? median(lengths) : 0
    const findings: Finding[] = []

    ordered.forEach((chapter, index) => {
        const number = index + 1
        const ratio = typical > 0 ? chapter.wordCount / typical : 0
        if (typical > 0 && chapter.wordCount > typical * LONG_FACTOR) {
            findings.push({ key: `${chapter.id}-long`, kind: 'long', chapter, number, ratio })
        }
        if (typical > 0 && chapter.wordCount > 0 && chapter.wordCount < typical * SHORT_FACTOR) {
            findings.push({ key: `${chapter.id}-short`, kind: 'short', chapter, number, ratio })
        }
        if (chapter.wordCount > 0 && !chapter.summary?.trim()) {
            findings.push({ key: `${chapter.id}-summary`, kind: 'noSummary', chapter, number, ratio })
        }
        if (chapter.wordCount === 0) {
            findings.push({ key: `${chapter.id}-empty`, kind: 'empty', chapter, number, ratio })
        }
    })

    return { findings, typical }
}

export function ManuscriptCheck({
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
    const { findings, typical } = useMemo(() => examine(chapters), [chapters])

    return (
        <ReviewCard
            icon={<Stethoscope />}
            title={t('check.title')}
            hint={t('check.hint')}
            className={className}
            bodyClassName="flex flex-col gap-3"
            actions={typical > 0 ? (
                <span className="text-xs tabular-nums text-muted-foreground">{t('check.median', { value: Math.round(typical).toLocaleString(locale) })}</span>
            ) : null}
        >
            {chapters.length === 0 ? (
                <ReviewEmpty className="flex-1">{t('check.noChapters')}</ReviewEmpty>
            ) : findings.length === 0 ? (
                <div className="flex min-h-[140px] flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                    <span
                        className="flex h-10 w-10 items-center justify-center rounded-full"
                        style={{
                            backgroundColor: `color-mix(in srgb, ${REVIEW_GOOD} 14%, transparent)`,
                            color: `color-mix(in srgb, ${REVIEW_GOOD} 70%, var(--foreground))`,
                        }}
                        aria-hidden="true"
                    >
                        <CircleCheck className="h-5 w-5" />
                    </span>
                    <p className="text-sm font-medium">{t('check.allClear')}</p>
                    <p className="text-xs text-muted-foreground">{t('check.allClearHint')}</p>
                </div>
            ) : (
                <FindingsView findings={findings} typical={typical} onNavigateToChapter={onNavigateToChapter} />
            )}
        </ReviewCard>
    )
}

/** How far the list's edge fades out while more rows lie beyond it. */
const EDGE_FADE = 28

/**
 * Whether the list has rows hidden above or below. Watched through the list's own size (the card
 * resizing, or a filter changing its rows) and its scrolling.
 */
function useScrollEdges(scrollRef: RefObject<HTMLDivElement | null>, contentRef: RefObject<HTMLDivElement | null>) {
    const [edges, setEdges] = useState({ above: false, below: false })
    const update = useCallback(() => {
        const node = scrollRef.current
        if (!node) return
        const above = node.scrollTop > 1
        const below = node.scrollHeight - node.scrollTop - node.clientHeight > 1
        setEdges((previous) => (previous.above === above && previous.below === below ? previous : { above, below }))
    }, [scrollRef])

    useEffect(() => {
        const observer = new ResizeObserver(update)
        if (scrollRef.current) observer.observe(scrollRef.current)
        if (contentRef.current) observer.observe(contentRef.current)
        return () => observer.disconnect()
    }, [contentRef, scrollRef, update])

    return { edges, update }
}

function FindingsView({
    findings,
    typical,
    onNavigateToChapter,
}: {
    findings: Finding[]
    typical: number
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const [filter, setFilter] = useState<Filter>('all')
    const scrollRef = useRef<HTMLDivElement>(null)
    const contentRef = useRef<HTMLDivElement>(null)
    const { edges, update } = useScrollEdges(scrollRef, contentRef)

    const counts = useMemo(() => {
        const byKind: Record<Filter, number> = { all: findings.length, long: 0, short: 0, noSummary: 0, empty: 0 }
        for (const finding of findings) byKind[finding.kind] += 1
        return byKind
    }, [findings])
    const visible = filter === 'all' ? findings : findings.filter((finding) => finding.kind === filter)

    const filterLabels: Record<Filter, string> = {
        all: t('check.all'),
        long: t('check.long'),
        short: t('check.short'),
        noSummary: t('check.noSummary'),
        empty: t('check.empty'),
    }

    const chooseFilter = (next: Filter) => {
        setFilter(next)
        // Each filter starts at its first row.
        if (scrollRef.current) scrollRef.current.scrollTop = 0
    }

    const badgeText = (finding: Finding) => {
        const words = finding.chapter.wordCount.toLocaleString(locale)
        if (finding.kind === 'long') return t('check.badgeLong', { words })
        if (finding.kind === 'short') return t('check.badgeShort', { words })
        return filterLabels[finding.kind]
    }
    const detailText = (finding: Finding) => {
        if (finding.kind === 'long' || finding.kind === 'short') {
            return t('check.ratioDetail', {
                ratio: finding.ratio.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                median: Math.round(typical).toLocaleString(locale),
            })
        }
        if (finding.kind === 'noSummary') return t('check.noSummaryDetail')
        return t('check.emptyDetail')
    }

    // A row cut by the card's edge fades out instead, so it reads as "more below" rather than as clipping.
    const mask = edges.above || edges.below
        ? `linear-gradient(to bottom, ${edges.above ? 'transparent' : '#000'} 0, #000 ${edges.above ? EDGE_FADE : 0}px, #000 calc(100% - ${edges.below ? EDGE_FADE : 0}px), ${edges.below ? 'transparent' : '#000'} 100%)`
        : undefined

    return (
        <>
            {/* The filter row scrolls sideways rather than wrapping when the column is narrow. */}
            <div className="onw-editor-scrollbar -mx-1 shrink-0 overflow-x-auto px-1 pb-0.5">
                <Segmented<Filter>
                    value={filter}
                    onChange={chooseFilter}
                    ariaLabel={t('check.filterLabel')}
                    options={(['all', ...KINDS] as Filter[]).map((option) => ({
                        value: option,
                        label: (
                            <span className="flex items-center gap-1 whitespace-nowrap">
                                {filterLabels[option]}
                                <span className="text-[10.5px] tabular-nums opacity-60">{counts[option]}</span>
                            </span>
                        ),
                    }))}
                />
            </div>
            <div
                ref={scrollRef}
                className="onw-editor-scrollbar -mx-2 min-h-0 flex-1 overflow-y-auto"
                style={{ maskImage: mask, WebkitMaskImage: mask }}
                onScroll={update}
            >
                <div ref={contentRef}>
                    {visible.length === 0 ? (
                        <div className="flex min-h-[80px] items-center justify-center px-4 text-center text-xs text-muted-foreground">
                            {t('check.filterClear')}
                        </div>
                    ) : (
                        <ul className="space-y-px">
                            {visible.map((finding) => {
                                const hue = KIND_HUE[finding.kind]
                                return (
                                    <li key={finding.key}>
                                        <button
                                            type="button"
                                            title={detailText(finding)}
                                            onClick={() => onNavigateToChapter(finding.chapter.id)}
                                            className="group flex w-full items-center gap-2.5 rounded-lg px-2 py-[7px] text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none"
                                        >
                                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                                {t('check.chapterNumber', { number: finding.number })}
                                            </span>
                                            <span className="min-w-0 flex-1 truncate text-[13px]">{finding.chapter.title}</span>
                                            <span
                                                className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                                                style={{
                                                    backgroundColor: `color-mix(in srgb, ${hue} 14%, transparent)`,
                                                    color: `color-mix(in srgb, ${hue} 62%, var(--foreground))`,
                                                }}
                                            >
                                                {badgeText(finding)}
                                            </span>
                                            <ChevronRight
                                                className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                                                aria-hidden="true"
                                            />
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </div>
            </div>
        </>
    )
}
