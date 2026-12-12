import { useMemo, useState, type PointerEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import type { ChapterMentionCount } from '@/components/editor/terms/manuscript-mentions'

// Past this many chapters, neighbours share a bar.
const MAX_BARS = 96
// Matches h-9: the height of the tallest bar.
const STRIP_PX = 36
const MIN_BAR_PX = 4
const TICK_PX = 2
// The whole sweep, first bar to last, and the most one bar waits after the one before.
const SWEEP_MS = 350
const BAR_DELAY_MS = 16
// More breaks than this and the act gaps narrow, so many short acts still leave room for the bars.
const WIDE_ACT_GAPS = 12
// Up to this many bars there is room for air between them; beyond it they stand a hairline apart.
const ROOMY_BARS = 64
// A chapter still called by its number is named by the number alone.
const DEFAULT_CHAPTER_TITLE = /^(?:Chapter\s+\d+|第\s*\d+\s*章)$/i

/** What a bar stands for, in words: its chapter or chapters, and how often the term comes up there. */
export type MentionStripReading = {
    chapter: string
    count: string
}

type TermEntryMentionStripProps = {
    chapters: ChapterMentionCount[]
    /** Background class of a bar with mentions. Default 'bg-vermilion' (the app's accent, a Tailwind colour defined in globals.css). */
    barClassName?: string
    onSelectChapter?: (chapterId: string) => void
    /** The line above the bars. It gets the bar under the mouse, to show in place of its own summary. */
    readout: (hovered: MentionStripReading | null) => ReactNode
}

/** One bar: a chapter, or a run of neighbouring chapters when the book has more than MAX_BARS. */
type StripBar = {
    key: string
    from: ChapterMentionCount
    to: ChapterMentionCount
    count: number
    /** The chapter a click opens: the first in the bar with mentions. */
    targetId: string | null
    /** Whether a new act begins in this bar. */
    actStart: boolean
}

function toBars(chapters: ChapterMentionCount[]): StripBar[] {
    const size = Math.ceil(chapters.length / MAX_BARS)
    const bars: StripBar[] = []
    for (let start = 0; start < chapters.length; start += size) {
        const group = chapters.slice(start, start + size)
        const from = group[0]
        const to = group[group.length - 1]
        const previous = bars[bars.length - 1]
        bars.push({
            key: from.chapterId,
            from,
            to,
            count: group.reduce((sum, chapter) => sum + chapter.count, 0),
            targetId: group.find((chapter) => chapter.count > 0)?.chapterId ?? null,
            actStart: Boolean(previous) && previous.to.actNumber !== to.actNumber,
        })
    }
    return bars
}

/**
 * How often a term comes up, chapter by chapter across the whole book: a bar per chapter, a tick
 * where it does not appear, a gap between acts. The line above reads out the bar under the mouse;
 * clicking a bar opens its chapter.
 */
export function TermEntryMentionStrip({ chapters, barClassName = 'bg-vermilion', onSelectChapter, readout }: TermEntryMentionStripProps) {
    const t = useTranslations('editor')
    const [hovered, setHovered] = useState<number | null>(null)

    const { bars, maxCount, narrowActGaps } = useMemo(() => {
        const bars = toBars(chapters)
        return {
            bars,
            maxCount: bars.reduce((max, bar) => Math.max(max, bar.count), 0),
            narrowActGaps: bars.filter((bar) => bar.actStart).length > WIDE_ACT_GAPS,
        }
    }, [chapters])
    // A bar that went away with an edit is no longer hovered.
    const active = hovered !== null && hovered < bars.length ? hovered : null

    const readings = useMemo(() => bars.map((bar): MentionStripReading => {
        const count = t('terms.panel.strip.count', { count: bar.count })
        if (bar.from !== bar.to) {
            return { chapter: t('terms.panel.strip.chapterRange', { from: bar.from.number, to: bar.to.number }), count }
        }
        const title = bar.from.title.trim()
        const chapter = t('terms.panel.strip.chapter', { number: bar.from.number })
        return { chapter: title && !DEFAULT_CHAPTER_TITLE.test(title) ? `${chapter} ${title}` : chapter, count }
    }), [bars, t])

    // A touch opens the chapter straight away, so only a mouse gets the readout. Moving across the
    // gaps between bars keeps the last bar, so the readout does not flicker.
    const handlePointerOver = (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'mouse') return
        const index = (event.target as HTMLElement).closest<HTMLElement>('[data-bar]')?.dataset.bar
        if (index !== undefined) setHovered(Number(index))
    }

    const barDelay = bars.length > 1 ? Math.min(BAR_DELAY_MS, SWEEP_MS / (bars.length - 1)) : 0
    const roomy = bars.length <= ROOMY_BARS

    return (
        <>
            {readout(active === null ? null : readings[active])}
            {bars.length > 0 && (
                <div
                    role="group"
                    aria-label={t('terms.panel.strip.label')}
                    className={cn('mt-1.5 flex h-9 items-end', roomy ? 'gap-0.5' : 'gap-px')}
                    onPointerOver={handlePointerOver}
                    onPointerLeave={() => setHovered(null)}
                >
                    {bars.map((bar, index) => {
                        const targetId = onSelectChapter ? bar.targetId : null
                        const height = bar.count > 0 ? Math.max(MIN_BAR_PX, Math.round((bar.count / maxCount) * STRIP_PX)) : TICK_PX
                        return (
                            <button
                                key={bar.key}
                                type="button"
                                tabIndex={-1}
                                data-bar={index}
                                aria-label={`${readings[index].chapter} · ${readings[index].count}`}
                                aria-disabled={targetId === null || undefined}
                                className={cn(
                                    'flex h-full min-w-0 flex-1 items-end',
                                    bar.actStart && (narrowActGaps ? 'ml-0.5' : 'ml-1'),
                                    targetId === null ? 'cursor-default' : 'cursor-pointer',
                                )}
                                onClick={targetId === null ? undefined : () => onSelectChapter?.(targetId)}
                            >
                                <span
                                    className={cn(
                                        'onw-heat-bar block w-full transition-[height,opacity] duration-200',
                                        roomy ? 'rounded-t-sm' : 'rounded-t-[1px]',
                                        bar.count > 0 ? barClassName : 'bg-foreground/15',
                                        active !== null && active !== index && 'opacity-35',
                                    )}
                                    style={{ height, animationDelay: `${Math.round(index * barDelay)}ms` }}
                                />
                            </button>
                        )
                    })}
                </div>
            )}
        </>
    )
}
