'use client'

import { useMemo } from 'react'
import { GitCommitVertical } from 'lucide-react'

import { Collapse } from '@/components/editor/agent-motion'
import { PanelEmpty } from '@/components/editor/panel-list'
import { StoryFactCategoryIcon, storyFactCategoryColor } from '@/components/editor/story-fact-category'
import { STORY_EVENT_CATEGORY } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'
import { FactLine } from './right-panel-story-state-fact'
import { storyTextMatches, storyTimeline, type StoryFactEntry, type StoryTimelineMoment } from './right-panel-story-state-model'
import {
    CategoryMark,
    ChapterChip,
    Highlight,
    useFold,
    useStoryStatePanel,
    useStoryStateText,
} from './right-panel-story-state-parts'

// 时间线: the story's time points in story order on a numbered rail. A point opens in place to what
// happens, starts and ends at it.

const EVENT_COLOR = storyFactCategoryColor(STORY_EVENT_CATEGORY)

export function StoryStateTimelineView() {
    const { t } = useStoryStateText()
    const { index, query } = useStoryStatePanel()
    const timeline = useMemo(() => storyTimeline(index, query), [index, query])

    if (index.moments.length === 0) {
        return <PanelEmpty icon={<GitCommitVertical />} description={t('timeline.empty')} />
    }
    if (query && timeline.length === 0) {
        return <PanelEmpty description={t('timeline.noMatch', { query })} />
    }

    // The number column is as wide as the longest number, so every label starts at the same place.
    const digits = String(index.moments.length).length
    const column = `max(1.25rem, calc(${digits}ch + 0.75rem))`

    return (
        <div>
            {query && (
                <div className="px-2 pb-1 text-xs tabular-nums text-muted-foreground">{t('timeline.found', { count: timeline.length })}</div>
            )}
            <ol>
                {timeline.map((item, position) => (
                    <MomentRow key={item.moment.id} item={item} column={column} rail={position < timeline.length - 1} />
                ))}
            </ol>
        </div>
    )
}

function Counts({ item }: { item: StoryTimelineMoment }) {
    const { t } = useStoryStateText()
    const happens = item.happens.length
    const starts = item.starts.length
    const ends = item.ends.length
    if (happens + starts + ends === 0) return null
    return (
        <span className="flex h-5 shrink-0 items-center gap-1.5 text-xs tabular-nums">
            {happens > 0 && (
                <span className="inline-flex items-center gap-0.5 text-muted-foreground" title={t('timeline.happensCount', { count: happens })}>
                    <span style={{ color: EVENT_COLOR }} className="inline-flex [&_svg]:size-3">
                        <StoryFactCategoryIcon category={STORY_EVENT_CATEGORY} />
                    </span>
                    {happens}
                </span>
            )}
            {starts > 0 && <span className="text-ss-starts-text" title={t('timeline.startsCount', { count: starts })}>+{starts}</span>}
            {ends > 0 && <span className="text-ss-ends-text" title={t('timeline.endsCount', { count: ends })}>−{ends}</span>}
        </span>
    )
}

function MomentRow({ item, column, rail }: { item: StoryTimelineMoment; column: string; rail: boolean }) {
    const { ts } = useStoryStateText()
    const { place, updatePlace, query } = useStoryStatePanel()
    const { moment } = item
    const open = place.openMomentId === moment.id
    const chapter = moment.sourceChapter
    const sentenceHit = query && !storyTextMatches(moment.label, query) ? item.matchedFacts[0] : undefined

    return (
        <li className="relative">
            {rail && (
                <span
                    aria-hidden="true"
                    className="absolute -bottom-1.5 top-7 w-px bg-border"
                    style={{ left: `calc(0.5rem + ${column} / 2)` }}
                />
            )}
            <button
                type="button"
                aria-expanded={open}
                onClick={() => updatePlace({ openMomentId: open ? null : moment.id, openFactId: null })}
                className={cn(
                    'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
                    open ? 'bg-foreground/[0.05]' : 'hover:bg-foreground/[0.04]'
                )}
            >
                <span className="relative flex shrink-0 justify-center" style={{ width: column }}>
                    <span
                        className={cn(
                            'relative flex h-5 min-w-5 items-center justify-center rounded-full border px-1 text-[11px] tabular-nums transition-colors duration-200',
                            open ? 'border-foreground bg-foreground text-background' : 'bg-background text-muted-foreground'
                        )}
                        title={ts('momentOrdinal', { n: item.number })}
                    >
                        {item.number}
                    </span>
                </span>
                <span className="min-w-0 flex-1">
                    <span className="flex items-start gap-2">
                        <span className={cn('min-w-0 flex-1 break-words text-sm leading-5', open && 'font-medium')}>
                            <Highlight text={moment.label} />
                        </span>
                        <Counts item={item} />
                    </span>
                    {sentenceHit ? (
                        <span className="block truncate text-xs leading-5 text-muted-foreground">
                            <Highlight text={sentenceHit.fact.factText} />
                        </span>
                    ) : chapter && !open ? (
                        <span className="block truncate text-xs leading-5 text-muted-foreground">
                            {ts('source.chapter', { number: chapter.number, title: chapter.title })}
                        </span>
                    ) : null}
                </span>
            </button>
            <Collapse open={open}>
                <div className="pb-2 pr-2 pt-1" style={{ paddingLeft: `calc(1rem + ${column})` }}>
                    <MomentDetail item={item} />
                </div>
            </Collapse>
        </li>
    )
}

function MomentDetail({ item }: { item: StoryTimelineMoment }) {
    const { t } = useStoryStateText()
    const chapter = item.moment.sourceChapter
    const quiet = item.happens.length + item.starts.length + item.ends.length === 0
    return (
        <div className="space-y-2.5">
            {chapter && (
                <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-[11px] text-muted-foreground">{t('timeline.fromChapter')}</span>
                    <ChapterChip chapter={chapter} />
                </div>
            )}
            {quiet && <p className="text-xs leading-5 text-muted-foreground">{t('timeline.quiet')}</p>}
            <MomentGroup kind="happens" entries={item.happens} momentId={item.moment.id} />
            <MomentGroup kind="starts" entries={item.starts} momentId={item.moment.id} />
            <MomentGroup kind="ends" entries={item.ends} momentId={item.moment.id} />
        </div>
    )
}

const GROUP_DOT: Record<'happens' | 'starts' | 'ends', string> = {
    happens: '',
    starts: 'bg-ss-starts',
    ends: 'bg-ss-ends',
}

const GROUP_LABEL = {
    happens: 'timeline.happens',
    starts: 'timeline.starts',
    ends: 'timeline.ends',
} as const

function MomentGroup({ kind, entries, momentId }: { kind: 'happens' | 'starts' | 'ends'; entries: StoryFactEntry[]; momentId: string }) {
    const { t } = useStoryStateText()
    // Read at this moment: a link to an entity from here opens its card as it stood then.
    const items = useMemo(() => entries.map((entry) => ({ entry, label: null, phase: 'holds' as const })), [entries])
    const { shown, more } = useFold(items, 6)
    if (entries.length === 0) return null
    return (
        <section>
            <div
                className={cn(
                    'mb-0.5 flex items-center gap-1.5 text-[11px] font-medium leading-5',
                    kind === 'starts' ? 'text-ss-starts-text' : kind === 'ends' ? 'text-ss-ends-text' : 'text-muted-foreground'
                )}
            >
                <span
                    aria-hidden="true"
                    className={cn('size-1.5 rounded-full', GROUP_DOT[kind])}
                    style={kind === 'happens' ? { backgroundColor: EVENT_COLOR } : undefined}
                />
                {t(GROUP_LABEL[kind])}
                <span className="font-normal tabular-nums text-muted-foreground/70">{entries.length}</span>
            </div>
            {shown.map((item) => (
                <FactLine
                    key={item.entry.fact.id}
                    item={item}
                    atMomentId={momentId}
                    showChange={false}
                    lead={<CategoryMark category={item.entry.fact.category} size="sm" />}
                />
            ))}
            {more && <div className="-ml-1.5">{more}</div>}
        </section>
    )
}
