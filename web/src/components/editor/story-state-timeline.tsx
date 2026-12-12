'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown, Radio } from 'lucide-react'

import { StoryEntityMark } from '@/components/editor/story-entity-kind'
import { storyFactCategoryColor } from '@/components/editor/story-fact-category'
import {
    shortStoryValue,
    storyMomentOrdinal,
    type StoryFactView,
    type StoryLane,
    type StoryStateIndex,
} from '@/components/editor/story-state-visualization-utils'
import { UNCATEGORIZED_STORY_FACT, storyFactHolds, storyFactPhase } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'

const LABEL_WIDTH = 236
const COLUMN_WIDTH = 112
const HEADER_HEIGHT = 78
const ROW_HEIGHT = 20
const BAR_HEIGHT = 14
const EVENT_ROW_HEIGHT = 22
const LANE_PADDING = 10
/** A folded lane shows this many rows of states. */
const FOLDED_ROWS = 4
/** Bars narrower than this carry no text. */
const BAR_TEXT_MIN_WIDTH = 64

function columnCenter(order: number) {
    return order * COLUMN_WIDTH + COLUMN_WIDTH / 2
}

function prefersReducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * One lane per entity: its states as bars tinted by category, its events as points on their moment, and the
 * moment the scrubber is on as a glowing line. What holds at that moment is drawn brighter than the rest.
 */
export function StoryStateTimeline({
    index,
    lanes,
    atOrder,
    selectedEntityId,
    selectedFactId,
    onSelectMoment,
    onSelectEntity,
    onOpenFact,
    onOpenEvents,
}: {
    index: StoryStateIndex
    lanes: StoryLane[]
    atOrder: number | null
    selectedEntityId: string | null
    selectedFactId: string | null
    onSelectMoment: (momentId: string) => void
    onSelectEntity: (entityId: string) => void
    onOpenFact: (factId: string, entityId: string) => void
    onOpenEvents: (entityId: string, order: number) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const scrollRef = useRef<HTMLDivElement>(null)
    const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set())
    const moments = index.moments
    const trackWidth = Math.max(moments.length, (moments.at(-1)?.storyOrder ?? 0) + 1) * COLUMN_WIDTH

    // Keep the moment the scrubber is on in view.
    useEffect(() => {
        const container = scrollRef.current
        if (!container || atOrder === null) return
        const x = LABEL_WIDTH + columnCenter(atOrder)
        const visibleFrom = container.scrollLeft + LABEL_WIDTH + 24
        const visibleTo = container.scrollLeft + container.clientWidth - 24
        if (x >= visibleFrom && x <= visibleTo) return
        container.scrollTo({
            left: Math.max(0, x - LABEL_WIDTH - (container.clientWidth - LABEL_WIDTH) / 2),
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        })
    }, [atOrder])

    if (moments.length === 0) {
        return (
            <div className="flex h-full items-center justify-center px-8 text-center">
                <div className="max-w-md rounded-3xl border border-ss-border bg-ss-surface px-8 py-10 shadow-2xl backdrop-blur-xl">
                    <Radio className="mx-auto h-9 w-9 text-ss-accent" />
                    <div className="mt-4 font-semibold text-ss-text">{t('timelineNoMomentsTitle')}</div>
                    <p className="mt-2 text-sm leading-6 text-ss-text-muted">{t('timelineNoMomentsDescription')}</p>
                </div>
            </div>
        )
    }

    const toggleLane = (entityId: string) => setUnfolded((current) => {
        const next = new Set(current)
        if (next.has(entityId)) next.delete(entityId)
        else next.add(entityId)
        return next
    })

    const playheadX = atOrder === null ? null : columnCenter(atOrder)

    return (
        <div ref={scrollRef} className="h-full overflow-auto onw-editor-scrollbar">
            <div className="relative" style={{ width: LABEL_WIDTH + trackWidth, minWidth: '100%' }}>
                <div className="sticky top-0 z-30 flex border-b border-ss-border bg-ss-sticky" style={{ height: HEADER_HEIGHT }}>
                    <div className="sticky left-0 z-40 flex shrink-0 items-end border-r border-ss-border bg-ss-sticky px-5 pb-3" style={{ width: LABEL_WIDTH }}>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ss-accent-text">{t('lanesTitle')}</div>
                    </div>
                    <div className="relative shrink-0" style={{ width: trackWidth }}>
                        {playheadX !== null && (
                            <div className="pointer-events-none absolute inset-y-0 z-0 bg-ss-accent-2/[0.07]" style={{ left: playheadX - COLUMN_WIDTH / 2, width: COLUMN_WIDTH }} />
                        )}
                        {moments.map((moment) => {
                            const current = moment.storyOrder === atOrder
                            return (
                                <button
                                    key={moment.id}
                                    type="button"
                                    onClick={() => onSelectMoment(moment.id)}
                                    className={cn(
                                        'group absolute inset-y-0 z-10 flex flex-col items-center justify-end gap-1 px-2 pb-2.5 text-center transition-colors',
                                        current ? 'text-ss-accent-2' : 'text-ss-text-muted hover:text-ss-text-secondary'
                                    )}
                                    style={{ left: moment.storyOrder * COLUMN_WIDTH, width: COLUMN_WIDTH }}
                                    title={`${ts('momentOrdinal', { n: storyMomentOrdinal(moment) })} · ${moment.label}`}
                                >
                                    <span className={cn('text-[10px] tabular-nums', current ? 'font-semibold' : 'text-ss-text-faint')}>{storyMomentOrdinal(moment)}</span>
                                    <span className={cn('line-clamp-2 text-[10.5px] leading-[14px]', current && 'font-medium')}>{moment.label}</span>
                                    <span className={cn('onw-ss-moment-dot mt-0.5 h-2 w-2 rounded-full border-2', current && 'scale-125')} />
                                </button>
                            )
                        })}
                    </div>
                </div>

                {lanes.length === 0 ? (
                    <div className="flex h-64 items-center justify-center text-sm text-ss-text-muted" style={{ width: `min(100%, ${LABEL_WIDTH + trackWidth}px)` }}>{t('timelineEmpty')}</div>
                ) : lanes.map((lane) => {
                    const entityId = lane.entity.id
                    const open = unfolded.has(entityId)
                    const rows = open ? lane.rows : lane.rows.slice(0, FOLDED_ROWS)
                    const hiddenFacts = lane.rows.slice(rows.length).reduce((sum, row) => sum + row.length, 0)
                    const hasEvents = lane.eventGroups.length > 0
                    const height = LANE_PADDING * 2 + (hasEvents ? EVENT_ROW_HEIGHT : 0) + rows.length * ROW_HEIGHT
                    const selected = entityId === selectedEntityId
                    return (
                        <div key={entityId} className={cn('group/lane flex border-b border-ss-border transition-colors', selected ? 'bg-ss-row-selected' : 'hover:bg-ss-fill')}>
                            <div
                                className={cn('sticky left-0 z-20 flex shrink-0 items-start gap-2.5 border-r border-ss-border bg-ss-sticky px-4', selected && 'shadow-[inset_3px_0_0_var(--ss-accent-2)]')}
                                style={{ width: LABEL_WIDTH, minHeight: Math.max(height, 52), paddingTop: LANE_PADDING }}
                            >
                                <StoryEntityMark entity={lane.entity} size={28} className={cn('mt-0.5', selected && 'is-selected')} />
                                <div className="min-w-0 flex-1">
                                    <button
                                        type="button"
                                        onClick={() => onSelectEntity(entityId)}
                                        className={cn('block max-w-full truncate text-left text-[13px] font-semibold transition-colors', selected ? 'text-ss-accent-2' : 'text-ss-text-secondary hover:text-ss-text')}
                                    >
                                        {lane.entity.name}
                                    </button>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-ss-text-faint">
                                        <span>{ts(`kinds.${lane.entity.kind}`)}</span>
                                        <span>·</span>
                                        <span className="tabular-nums">{t('laneFacts', { count: lane.factCount })}</span>
                                    </div>
                                    {(hiddenFacts > 0 || open) && lane.rows.length > FOLDED_ROWS && (
                                        <button
                                            type="button"
                                            onClick={() => toggleLane(entityId)}
                                            className="mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] text-ss-accent-text transition-colors hover:bg-ss-fill-hover"
                                        >
                                            <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} />
                                            {open ? t('laneFold') : t('laneMore', { count: hiddenFacts })}
                                        </button>
                                    )}
                                </div>
                            </div>
                            <div className="relative shrink-0" style={{ width: trackWidth, height: Math.max(height, 52) }}>
                                {moments.map((moment) => (
                                    <div key={moment.id} className="absolute inset-y-0 w-px bg-[var(--ss-grid-line)]" style={{ left: columnCenter(moment.storyOrder) }} />
                                ))}
                                {playheadX !== null && (
                                    <>
                                        <div className="pointer-events-none absolute inset-y-0 bg-ss-accent-2/[0.05]" style={{ left: playheadX - COLUMN_WIDTH / 2, width: COLUMN_WIDTH }} />
                                        <div className="onw-ss-playhead pointer-events-none absolute inset-y-0 z-20 w-px" style={{ left: playheadX }} />
                                    </>
                                )}
                                {lane.eventGroups.map((group) => {
                                    const happensHere = group.order === atOrder
                                    const single = group.facts.length === 1
                                    return (
                                        <button
                                            key={group.order}
                                            type="button"
                                            onClick={() => (single ? onOpenFact(group.facts[0].id, entityId) : onOpenEvents(entityId, group.order))}
                                            className={cn('onw-ss-event absolute z-10 flex items-center gap-1', happensHere && 'is-now', single && group.facts[0].id === selectedFactId && 'is-selected')}
                                            style={{ left: columnCenter(group.order) - 6, top: LANE_PADDING + (EVENT_ROW_HEIGHT - 12) / 2, '--tone': storyFactCategoryColor('EVENT') } as CSSProperties}
                                            title={group.facts.map((fact) => fact.factText).join('\n')}
                                        >
                                            <span className="onw-ss-event-mark h-3 w-3 rotate-45 rounded-[3px]" />
                                            {!single && <span className="text-[10px] font-semibold tabular-nums text-ss-text-muted">{group.facts.length}</span>}
                                        </button>
                                    )
                                })}
                                {rows.map((row, rowIndex) => row.map((fact) => (
                                    <StateBar
                                        key={fact.id}
                                        fact={fact}
                                        index={index}
                                        atOrder={atOrder}
                                        top={LANE_PADDING + (hasEvents ? EVENT_ROW_HEIGHT : 0) + rowIndex * ROW_HEIGHT + (ROW_HEIGHT - BAR_HEIGHT) / 2}
                                        trackWidth={trackWidth}
                                        selected={fact.id === selectedFactId}
                                        onOpen={() => onOpenFact(fact.id, entityId)}
                                    />
                                )))}
                            </div>
                        </div>
                    )
                })}
            </div>
        </div>
    )
}

function StateBar({
    fact,
    index,
    atOrder,
    top,
    trackWidth,
    selected,
    onOpen,
}: {
    fact: StoryFactView
    index: StoryStateIndex
    atOrder: number | null
    top: number
    trackWidth: number
    selected: boolean
    onOpen: () => void
}) {
    const left = fact.fromOrder === null ? 0 : columnCenter(fact.fromOrder)
    const right = fact.toOrder === null ? trackWidth : columnCenter(fact.toOrder) - 3
    const width = Math.max(right - left, 10)
    const phase = storyFactPhase(fact, atOrder)
    const text = fact.objectEntityId ? index.entityById.get(fact.objectEntityId)?.name ?? null : shortStoryValue(fact.objectValue)
    return (
        <button
            type="button"
            onClick={onOpen}
            title={fact.factText}
            className={cn(
                'onw-ss-bar absolute z-10 flex items-center overflow-hidden rounded-full px-2 text-left text-[10px] leading-none',
                fact.category === UNCATEGORIZED_STORY_FACT && 'is-unfiled',
                fact.fromOrder === null && 'is-open-start',
                fact.toOrder === null && 'is-open-end',
                storyFactHolds(phase) ? 'is-holding' : phase === 'ends' ? 'is-ending' : 'is-elsewhen',
                selected && 'is-selected'
            )}
            style={{ left, width, top, height: BAR_HEIGHT, '--tone': storyFactCategoryColor(fact.category) } as CSSProperties}
        >
            {text && width >= BAR_TEXT_MIN_WIDTH && <span className="truncate font-medium">{text}</span>}
        </button>
    )
}
