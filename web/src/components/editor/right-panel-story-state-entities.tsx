'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, History, RotateCcw, Unlink, Waypoints } from 'lucide-react'

import { Collapse } from '@/components/editor/agent-motion'
import { PanelEmpty, PanelRow, PanelSectionHeader } from '@/components/editor/panel-list'
import { storyFactCategoryColor } from '@/components/editor/story-fact-category'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { UNCATEGORIZED_STORY_FACT, type StoryStateEntity } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'
import { FactChip, FactDetailSlot, FactLine } from './right-panel-story-state-fact'
import {
    STORY_CARD_INVOLVED,
    stepStoryMoment,
    storyEntityCard,
    storyEntityGroups,
    storyFactInterval,
    storyTextMatches,
    type StoryCardItem,
    type StoryCardRow,
    type StoryEntityListItem,
} from './right-panel-story-state-model'
import {
    CategoryMark,
    FoldButton,
    Highlight,
    KindMark,
    useFold,
    useIntervalText,
    useStoryStatePanel,
    useStoryStateText,
} from './right-panel-story-state-parts'

// 人物与事物: the ledger's entities by kind; a row opens in place to the entity's card, which reads
// like a character sheet at a chosen moment of the story.

const NOW = 'now'
/** A row of sentences shows this many before "还有 N 条"; a row of chips, CHIP_LIMIT. */
const LINE_LIMIT = 4
const CHIP_LIMIT = 10

export function StoryStateEntitiesView() {
    const { t } = useStoryStateText()
    const { index, query, place } = useStoryStatePanel()
    const groups = useMemo(() => storyEntityGroups(index, query), [index, query])

    if (query && groups.length === 0) {
        return <PanelEmpty description={t('entities.noMatch', { query })} />
    }

    const found = groups.reduce((sum, group) => sum + group.items.length, 0)
    return (
        <div className="space-y-2">
            {query && (
                <div className="px-2 text-xs tabular-nums text-muted-foreground">{t('entities.found', { count: found })}</div>
            )}
            {groups.map((group) => (
                <EntityGroup
                    key={group.kind}
                    kind={group.kind}
                    items={group.items}
                    folded={!query && place.foldedKinds.includes(group.kind)}
                />
            ))}
        </div>
    )
}

function EntityGroup({ kind, items, folded }: { kind: string; items: StoryEntityListItem[]; folded: boolean }) {
    const { ts } = useStoryStateText()
    const { place, updatePlace, query } = useStoryStatePanel()
    return (
        <section>
            <PanelSectionHeader
                label={ts.has(`kinds.${kind}`) ? ts(`kinds.${kind}`) : ts('kinds.OTHER')}
                count={items.length}
                inset={Boolean(query)}
                expanded={!folded}
                onToggle={query ? undefined : () => {
                    const kinds = place.foldedKinds.includes(kind)
                        ? place.foldedKinds.filter((item) => item !== kind)
                        : [...place.foldedKinds, kind]
                    updatePlace({ foldedKinds: kinds })
                }}
            />
            <Collapse open={!folded}>
                <div className="space-y-px pt-0.5">
                    {items.map((item) => <EntityRow key={item.entity.id} item={item} />)}
                </div>
            </Collapse>
        </section>
    )
}

function SearchHint({ item }: { item: StoryEntityListItem }) {
    const { t } = useStoryStateText()
    const match = item.match
    if (!match || match.field === 'name' || match.field === 'alias') return null
    if (match.field === 'summary') return <Highlight text={item.entity.summary ?? ''} />
    const [first, ...rest] = match.facts
    return (
        <>
            <Highlight text={first.fact.factText} />
            {rest.length > 0 && <span className="ml-1 text-muted-foreground/70">{t('entities.moreMatches', { count: rest.length })}</span>}
        </>
    )
}

function AliasChip({ alias }: { alias: string }) {
    return (
        <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-foreground/[0.06] px-1.5 text-[11px] leading-none text-muted-foreground">
            <Highlight text={alias} />
        </span>
    )
}

function EntityRow({ item }: { item: StoryEntityListItem }) {
    const { t } = useStoryStateText()
    const { place, updatePlace, takeReveal } = useStoryStatePanel()
    const { entity, currentCount } = item
    const open = place.openEntityId === entity.id
    const wrapperRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!open || !takeReveal(entity.id)) return
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        wrapperRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
    }, [open, entity.id, takeReveal])

    return (
        <div
            ref={wrapperRef}
            className={cn(
                'scroll-mt-2 rounded-lg transition-[background-color,box-shadow,margin] duration-200 motion-reduce:transition-none',
                open && 'my-1.5 bg-background shadow-sm ring-1 ring-border dark:bg-foreground/[0.03] dark:shadow-none'
            )}
        >
            <PanelRow
                aria-expanded={open}
                className={cn(open && 'hover:bg-transparent')}
                onSelect={() => updatePlace({ openEntityId: open ? null : entity.id, openFactId: null })}
                leading={<KindMark kind={entity.kind} />}
                titleClassName="flex min-w-0 items-center gap-1.5"
                title={
                    <>
                        <span className="max-w-full shrink-0 truncate font-medium">
                            <Highlight text={entity.name} />
                        </span>
                        {!open && entity.aliases.length > 0 && (
                            <span className="flex min-w-0 flex-1 gap-1 overflow-hidden [mask-image:linear-gradient(to_right,black_80%,transparent)]">
                                {entity.aliases.map((alias) => <AliasChip key={alias.id} alias={alias.alias} />)}
                            </span>
                        )}
                    </>
                }
                meta={currentCount > 0 ? (
                    <span title={t('entities.currentCount', { count: currentCount })}>{currentCount}</span>
                ) : undefined}
                secondary={item.match && (item.match.field === 'summary' || item.match.field === 'fact')
                    ? <SearchHint item={item} />
                    : undefined}
            />
            <Collapse open={open}>
                <EntityCard entity={entity} />
            </Collapse>
        </div>
    )
}

function EntityCard({ entity }: { entity: StoryStateEntity }) {
    const { t } = useStoryStateText()
    const { index, place, query, showPending } = useStoryStatePanel()
    const at = place.atMomentId && index.momentById.has(place.atMomentId) ? place.atMomentId : null
    const card = useMemo(() => storyEntityCard(index, entity.id, at), [index, entity.id, at])
    const nothing = card.rows.length === 0 && card.events.length === 0 && card.ended.length === 0
    const matches = (items: StoryCardItem[]) => items.some((item) => storyTextMatches(item.entry.fact.factText, query))
    const holdsOpenFact = (items: StoryCardItem[]) => items.some((item) => item.entry.fact.id === place.openFactId)

    return (
        <div className="@container/card px-3 pb-3">
            {entity.summary && (
                <p className="break-words text-xs leading-5 text-muted-foreground">
                    <Highlight text={entity.summary} />
                </p>
            )}
            {entity.aliases.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-[11px] text-muted-foreground">{t('entities.aliases')}</span>
                    {entity.aliases.map((alias) => <AliasChip key={alias.id} alias={alias.alias} />)}
                </div>
            )}

            <MomentPicker at={at} />

            <div className="mt-2 border-t border-foreground/[0.07] pt-2.5">
                {nothing ? (
                    <p className="py-1 text-xs leading-5 text-muted-foreground">{t(at ? 'card.nothingYet' : 'card.nothing')}</p>
                ) : (
                    <div className="grid grid-cols-1 gap-y-1 @[13rem]/card:grid-cols-[max-content_minmax(0,1fr)] @[13rem]/card:gap-x-3 @[13rem]/card:gap-y-2.5">
                        {card.rows.map((row) => <CardRow key={row.key} row={row} at={at} />)}
                    </div>
                )}

                {card.events.length > 0 && (
                    <CardFold
                        className="mt-3"
                        icon={<CategoryMark category="EVENT" size="sm" />}
                        label={t('card.history', { count: card.events.length })}
                        startOpen={matches(card.events) || holdsOpenFact(card.events)}
                    >
                        <EventRail items={card.events} at={at} />
                    </CardFold>
                )}
                {card.ended.length > 0 && (
                    <CardFold
                        className={card.events.length > 0 ? 'mt-0.5' : 'mt-3'}
                        icon={<History className="size-3.5 shrink-0" />}
                        label={t('card.ended', { count: card.ended.length })}
                        startOpen={matches(card.ended) || holdsOpenFact(card.ended)}
                    >
                        <EndedList items={card.ended} at={at} />
                    </CardFold>
                )}

                {card.unsourcedCount > 0 && (
                    <button
                        type="button"
                        onClick={showPending}
                        className="mt-2 flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] leading-4 text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                        <Unlink className="size-3 shrink-0" />
                        <span className="min-w-0 flex-1">{t('card.unsourced', { count: card.unsourcedCount })}</span>
                        <ArrowRight className="size-3 shrink-0" />
                    </button>
                )}
            </div>
        </div>
    )
}

/** 「截至 [moment ▾]」 with steps back and forth through the story's time points. */
function MomentPicker({ at }: { at: string | null }) {
    const { t, ts } = useStoryStateText()
    const { index, updatePlace } = useStoryStatePanel()
    const { moments } = index
    const latest = moments.at(-1) ?? null
    const moment = at ? index.momentById.get(at) ?? null : null
    const earlier = stepStoryMoment(index, at, -1)
    const later = stepStoryMoment(index, at, 1)
    const setAt = (momentId: string | null) => updatePlace({ atMomentId: momentId })

    if (moments.length === 0) return null

    const stepButton = 'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-3.5'

    return (
        <div className="mt-2 flex items-center gap-1 text-xs">
            <span className="shrink-0 text-muted-foreground">{t('card.asOf')}</span>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button
                        type="button"
                        title={moment ? ts('momentOrdinal', { n: index.momentNumber.get(moment.id) ?? 0 }) : t('card.pickMoment')}
                        aria-label={t('card.pickMoment')}
                        className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.08]"
                    >
                        {moment ? (
                            <span className="shrink-0 rounded bg-foreground/[0.08] px-1 text-[11px] font-medium tabular-nums leading-4 text-foreground/80">
                                {index.momentNumber.get(moment.id)}
                            </span>
                        ) : (
                            <span className="shrink-0 rounded bg-ss-starts-fill px-1 text-[11px] font-medium leading-4 text-ss-starts-text">
                                {ts('now')}
                            </span>
                        )}
                        <span className="min-w-0 truncate text-foreground/90">{(moment ?? latest)?.label}</span>
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" collisionPadding={8} className="max-h-80 w-72 max-w-[calc(100vw-1rem)]">
                    <DropdownMenuRadioGroup value={at ?? NOW} onValueChange={(value) => setAt(value === NOW ? null : value)}>
                        <DropdownMenuRadioItem value={NOW} className="gap-1.5 text-xs">
                            <span className="shrink-0 rounded bg-ss-starts-fill px-1 text-[11px] font-medium leading-4 text-ss-starts-text">{ts('now')}</span>
                            <span className="min-w-0 truncate text-muted-foreground">{latest?.label}</span>
                        </DropdownMenuRadioItem>
                        <DropdownMenuSeparator />
                        {[...moments].reverse().map((item) => (
                            <DropdownMenuRadioItem key={item.id} value={item.id} className="gap-2 text-xs">
                                <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{index.momentNumber.get(item.id)}</span>
                                <span className="min-w-0 truncate">{item.label}</span>
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                </DropdownMenuContent>
            </DropdownMenu>
            <span className="min-w-0 flex-1" />
            {at !== null && (
                <button type="button" className={stepButton} title={t('card.backToNow')} aria-label={t('card.backToNow')} onClick={() => setAt(null)}>
                    <RotateCcw />
                </button>
            )}
            <button
                type="button"
                className={stepButton}
                title={t('card.earlier')}
                aria-label={t('card.earlier')}
                disabled={earlier === undefined}
                onClick={() => earlier !== undefined && setAt(earlier)}
            >
                <ChevronLeft />
            </button>
            <button
                type="button"
                className={stepButton}
                title={t('card.later')}
                aria-label={t('card.later')}
                disabled={later === undefined}
                onClick={() => later !== undefined && setAt(later)}
            >
                <ChevronRight />
            </button>
        </div>
    )
}

function CardRow({ row, at }: { row: StoryCardRow; at: string | null }) {
    const { t, ts } = useStoryStateText()
    const { showPending } = useStoryStatePanel()
    const intervalText = useIntervalText()
    const involved = row.key === STORY_CARD_INVOLVED
    const name = involved
        ? t('card.involved')
        : ts.has(`categoryRows.${row.key}`) ? ts(`categoryRows.${row.key}`) : ts('categoryRows.OTHER')
    const chips = row.display === 'chips' ? row.items.filter((item) => item.label) : []
    const lines = row.display === 'chips' ? row.items.filter((item) => !item.label) : row.items
    const chipFold = useFold(chips, CHIP_LIMIT)
    const lineFold = useFold(lines, LINE_LIMIT)

    return (
        <>
            <div className="flex h-6 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
                {involved ? (
                    <span aria-hidden="true" className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-foreground/[0.06] [&_svg]:size-3">
                        <Waypoints />
                    </span>
                ) : (
                    <CategoryMark category={row.key} />
                )}
                <span>{name}</span>
            </div>
            <div className="min-w-0 pb-1.5 @[13rem]/card:pb-0">
                {chips.length > 0 && (
                    <>
                        <div className="flex flex-wrap items-center gap-1">
                            {chipFold.shown.map((item) => <FactChip key={item.entry.fact.id} item={item} atMomentId={at} />)}
                            {chipFold.more}
                        </div>
                        {chips.map((item) => <FactDetailSlot key={item.entry.fact.id} entry={item.entry} atMomentId={at} />)}
                    </>
                )}
                {lines.length > 0 && (
                    <div className={cn(chips.length > 0 && 'mt-1')}>
                        {lineFold.shown.map((item) => (
                            <FactLine
                                key={item.entry.fact.id}
                                item={item}
                                atMomentId={at}
                                emphasis={row.display === 'place' && item.label !== null}
                                lead={involved ? <CategoryMark category={item.entry.fact.category} size="sm" /> : undefined}
                                note={row.display === 'place' ? intervalText(storyFactInterval(item.entry)) : undefined}
                            />
                        ))}
                        {lineFold.more && <div className="-ml-1.5">{lineFold.more}</div>}
                    </div>
                )}
                {row.key === UNCATEGORIZED_STORY_FACT && (
                    <button
                        type="button"
                        onClick={showPending}
                        className="-ml-1.5 mt-1 flex items-start gap-1 rounded-sm px-1.5 py-0.5 text-left text-[11px] leading-4 text-muted-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                        <span className="min-w-0">{t('card.unfiled')}</span>
                        <ArrowRight className="mt-0.5 size-3 shrink-0" />
                    </button>
                )}
            </div>
        </>
    )
}

function CardFold({
    label,
    icon,
    startOpen,
    className,
    children,
}: {
    label: string
    icon: ReactNode
    startOpen: boolean
    className?: string
    children: ReactNode
}) {
    const [chosen, setChosen] = useState<boolean | null>(null)
    const open = chosen ?? startOpen
    return (
        <section className={className}>
            <FoldButton open={open} onToggle={() => setChosen(!open)} icon={icon} className="-ml-1.5 w-[calc(100%+0.375rem)]">
                {label}
            </FoldButton>
            <Collapse open={open}>{children}</Collapse>
        </section>
    )
}

/** 经历: events on a thin rail, newest first, each under the moment it happened at. */
function EventRail({ items, at }: { items: StoryCardItem[]; at: string | null }) {
    const { ts } = useStoryStateText()
    const { shown, more } = useFold(items, 6)
    return (
        <div className="pb-1 pt-1">
            <ol className="relative ml-[7px] border-l border-foreground/[0.1] pl-3.5">
                {shown.map((item) => {
                    const moment = item.entry.from
                    const here = item.phase === 'happens'
                    return (
                        <li key={item.entry.fact.id} className="relative pb-1.5 last:pb-0">
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'absolute top-[5px] rounded-full ring-[3px] ring-background',
                                    here ? '-left-[19px] size-[9px]' : '-left-[18px] size-[7px] opacity-80'
                                )}
                                style={{ backgroundColor: here ? 'var(--ss-starts)' : storyFactCategoryColor('EVENT') }}
                            />
                            <div className="truncate text-[11px] leading-4 text-muted-foreground" title={moment?.label}>
                                {moment ? moment.label : ts('interval.atUnknown')}
                            </div>
                            <FactLine item={item} atMomentId={at} showChange={false} />
                        </li>
                    )
                })}
            </ol>
            {more && <div className="ml-[22px]">{more}</div>}
        </div>
    )
}

/** 已结束的状态: what used to hold, the most recently ended first, each with when it held. */
function EndedList({ items, at }: { items: StoryCardItem[]; at: string | null }) {
    const intervalText = useIntervalText()
    const { shown, more } = useFold(items, 6)
    return (
        <div className="pb-1 pl-[22px] pt-0.5">
            {shown.map((item) => (
                <FactLine
                    key={item.entry.fact.id}
                    item={item}
                    atMomentId={at}
                    lead={<CategoryMark category={item.entry.fact.category} size="sm" />}
                    note={intervalText(storyFactInterval(item.entry))}
                />
            ))}
            {more && <div className="-ml-1.5">{more}</div>}
        </div>
    )
}
