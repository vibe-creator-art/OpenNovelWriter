'use client'

import { useState, type ReactNode, type Ref } from 'react'
import { useTranslations } from 'next-intl'
import {
    ArrowLeft,
    ArrowLeftRight,
    ArrowRight,
    BookOpenText,
    Clock3,
    Minus,
    MousePointerClick,
    Plus,
    Sparkles,
    UserCheck,
    X,
} from 'lucide-react'

import { StoryEntityMark } from '@/components/editor/story-entity-kind'
import {
    StoryFactCategoryIcon,
    storyFactCategoryColor,
    storyFactCategoryTint,
} from '@/components/editor/story-fact-category'
import {
    isStoryEdgeFact,
    shortStoryValue,
    storyCategoryRank,
    storyFactTouches,
    storyIntervalWords,
    storyMomentOrdinal,
    type StoryFactView,
    type StoryMomentScene,
    type StoryStateIndex,
} from '@/components/editor/story-state-visualization-utils'
import {
    isStoryEvent,
    storyFactPhase,
    type StoryStateEntity,
    type StoryStateMoment,
    type StoryStateSource,
} from '@/lib/story-state-model'
import { cn } from '@/lib/utils'

/** What the side column shows above 「本刻变化」. */
export type StoryStateDetail =
    | { type: 'fact'; factId: string }
    | { type: 'pair'; aId: string; bId: string }
    | { type: 'events'; entityId: string; order: number }

type Tone = 'happens' | 'starts' | 'ends'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ss-accent/30'
/** Hover box for an un-carded row: it bleeds a little past the text so the text itself stays aligned. */
const ROW_HOVER = '-mx-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-ss-fill-hover max-md:py-2.5'
/** Room for a finger around a small link between lines of text, on a phone. */
const TAP_ROOM = 'relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3'
/** A category with more rows than this folds down to FOLDED_ROWS. */
const FOLD_AFTER = 5
const FOLDED_ROWS = 4

/**
 * What is picked in the view, and below it what changes at this moment. A column beside the canvas; on a
 * phone, a sheet that slides over it, whose head stays on top and says what is picked.
 */
export function StoryStateSideColumn({
    ref,
    index,
    scene,
    moment,
    selectedEntityId,
    detail,
    onSelectEntity,
    onOpenFact,
    onBack,
    onClose,
    onNavigateToChapter,
    onToggleSheet,
    unfiledHint,
}: {
    ref: Ref<HTMLElement>
    index: StoryStateIndex
    scene: StoryMomentScene
    /** The moment the scrubber is on; null when the novel has none (the view shows now). */
    moment: StoryStateMoment | null
    selectedEntityId: string | null
    detail: StoryStateDetail | null
    onSelectEntity: (entityId: string) => void
    onOpenFact: (factId: string) => void
    onBack: () => void
    onClose: () => void
    onNavigateToChapter: (chapterId: string) => void
    /** Raises the sheet over the canvas, or lowers it again. */
    onToggleSheet: () => void
    /** How many unfiled facts are in view, when it is worth a word. The legend says it where it has the room; on a phone it is said here. */
    unfiledHint: number | null
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const entity = selectedEntityId ? index.entityById.get(selectedEntityId) ?? null : null
    const atOrder = scene.atOrder

    // What is picked: a heading, which a phone shows in the sheet's head, and what there is to say about it.
    let heading: ((markSize: number) => ReactNode) | null = null
    let body: ReactNode = null
    if (detail?.type === 'fact') {
        const fact = index.factById.get(detail.factId)
        if (fact) {
            heading = () => <FactHeading fact={fact} atOrder={atOrder} />
            body = (
                <FactDetail
                    fact={fact}
                    index={index}
                    onSelectEntity={onSelectEntity}
                    onNavigateToChapter={onNavigateToChapter}
                />
            )
        }
    } else if (detail?.type === 'pair') {
        const a = index.entityById.get(detail.aId)
        const b = index.entityById.get(detail.bId)
        const facts = scene.holding.filter((fact) => isStoryEdgeFact(fact)
            && storyFactTouches(fact, detail.aId) && storyFactTouches(fact, detail.bId))
        if (a && b) {
            heading = () => (
                <div className="flex min-w-0 items-center gap-2 text-base font-semibold text-ss-text">
                    <EntityLink name={a.name} onClick={() => onSelectEntity(a.id)} />
                    <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-ss-text-faint" />
                    <EntityLink name={b.name} onClick={() => onSelectEntity(b.id)} />
                </div>
            )
            body = (
                <>
                    <div className="mt-1 text-[11px] text-ss-text-muted">{t('pairCount', { count: facts.length })}</div>
                    <FactList facts={facts} index={index} empty={t('pairNone')} onOpenFact={onOpenFact} />
                </>
            )
        }
    } else if (detail?.type === 'events') {
        const owner = index.entityById.get(detail.entityId)
        const at = index.moments.find((item) => item.storyOrder === detail.order)
        const facts = index.facts.filter((fact) => fact.sourced && isStoryEvent(fact)
            && fact.subjectEntityId === detail.entityId && fact.fromOrder === detail.order)
        if (owner) {
            heading = () => (
                <div className="flex min-w-0 items-center gap-2.5">
                    <StoryEntityMark entity={owner} size={28} />
                    <div className="min-w-0">
                        <div className="truncate text-base font-semibold leading-6 text-ss-text max-md:whitespace-normal max-md:leading-5">{owner.name}</div>
                        <div className="text-[11px] text-ss-text-muted">
                            {t('eventsAt', { count: facts.length, moment: at?.label ?? '' })}
                        </div>
                    </div>
                </div>
            )
            body = <FactList facts={facts} index={index} empty={t('pairNone')} onOpenFact={onOpenFact} />
        }
    } else if (entity) {
        heading = (markSize) => <EntityHeading entity={entity} debut={scene.debutEntityIds.has(entity.id)} markSize={markSize} />
        body = <EntityCard key={entity.id} entity={entity} index={index} scene={scene} onSelectEntity={onSelectEntity} onOpenFact={onOpenFact} />
    }

    return (
        <aside
            ref={ref}
            className={cn(
                'min-h-0 overflow-y-auto bg-ss-sidebar onw-editor-scrollbar',
                'max-md:relative max-md:z-10 max-md:min-h-[58cqh] max-md:overflow-visible max-md:rounded-t-2xl max-md:shadow-[0_-8px_28px_rgb(0_0_0/0.12)]'
            )}
        >
            {/* The head of the sheet. It moves with a drag like the rest of the view; a tap raises or lowers it. */}
            <div className="sticky top-0 z-10 flex min-h-14 items-center gap-1 rounded-t-2xl border-t border-ss-border bg-ss-sidebar pb-1 pl-4 pr-2 pt-2.5 md:hidden">
                <button type="button" onClick={onToggleSheet} aria-label={t('toggleDetails')} className={cn('absolute inset-0 rounded-t-2xl', FOCUS_RING)} />
                <span aria-hidden className="pointer-events-none absolute left-1/2 top-1.5 h-1 w-9 -translate-x-1/2 rounded-full bg-ss-border-strong" />
                {detail && entity && (
                    <button type="button" onClick={onBack} title={t('backTo', { name: entity.name })} aria-label={t('backTo', { name: entity.name })} className={cn('relative -ml-3 flex size-10 shrink-0 items-center justify-center rounded-lg text-ss-text-muted', FOCUS_RING)}>
                        <ArrowLeft className="h-4 w-4" />
                    </button>
                )}
                <div className="pointer-events-none relative min-w-0 flex-1 [&_button]:pointer-events-auto">
                    {heading ? heading(30) : <MomentCounts scene={scene} />}
                </div>
                {heading && (
                    <button type="button" onClick={onClose} title={t('close')} aria-label={t('close')} className={cn('relative flex size-10 shrink-0 items-center justify-center rounded-lg text-ss-text-muted', FOCUS_RING)}>
                        <X className="h-4 w-4" />
                    </button>
                )}
            </div>

            {heading && (
                <div
                    className={cn(
                        'onw-ss-card relative m-3 rounded-xl border border-ss-border bg-ss-surface p-4 shadow-[var(--ss-node-shadow)]',
                        'max-md:m-0 max-md:rounded-none max-md:border-0 max-md:border-b max-md:bg-transparent max-md:pt-1 max-md:shadow-none'
                    )}
                >
                    <div className="absolute right-2.5 top-2.5 flex items-center gap-0.5 max-md:hidden">
                        {detail && entity && (
                            <button type="button" onClick={onBack} title={t('backTo', { name: entity.name })} className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] text-ss-text-muted transition-colors hover:bg-ss-fill-hover hover:text-ss-text">
                                <ArrowLeft className="h-3.5 w-3.5" />
                                <span className="max-w-24 truncate">{entity.name}</span>
                            </button>
                        )}
                        <button type="button" onClick={onClose} title={t('close')} aria-label={t('close')} className="flex h-7 w-7 items-center justify-center rounded-lg text-ss-text-muted transition-colors hover:bg-ss-fill-hover hover:text-ss-text">
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                    <section>
                        <div className={cn('max-md:hidden', detail?.type === 'fact' ? 'pr-16' : 'pr-8')}>{heading(44)}</div>
                        {body}
                    </section>
                </div>
            )}

            <MomentChanges
                index={index}
                scene={scene}
                moment={moment}
                titled={heading !== null}
                onOpenFact={onOpenFact}
                onNavigateToChapter={onNavigateToChapter}
            />

            {unfiledHint !== null && (
                <p className="px-4 pb-4 text-[11px] leading-5 text-ss-text-muted md:hidden">{t('unfiledHint', { count: unfiledHint })}</p>
            )}

            {/* With nothing selected the hint is a quiet footnote, not the column's headline. */}
            {!heading && (
                <div className="flex items-center gap-1.5 px-4 pb-5 text-[11px] leading-5 text-ss-text-muted">
                    <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-ss-text-faint" />
                    {t('selectHint')}
                </div>
            )}
        </aside>
    )
}

function EntityLink({ name, onClick }: { name: string; onClick: () => void }) {
    return (
        <button type="button" onClick={onClick} className="min-w-0 truncate rounded-md text-left transition-colors hover:text-ss-accent-2 max-md:min-h-10 max-md:whitespace-normal">
            {name}
        </button>
    )
}

/** A small rule between sections: label, hairline, optional count. */
function SectionRule({ label, count }: { label: string; count?: number }) {
    return (
        <div className="mt-5 flex items-center gap-2 text-[11px] font-medium text-ss-text-muted">
            <span>{label}</span>
            <span className="h-px flex-1 bg-ss-border" />
            {count !== undefined && <span className="tabular-nums text-ss-text-faint">{count}</span>}
        </div>
    )
}

function StaleMark({ label }: { label: string }) {
    return (
        <span className="inline-flex items-center gap-1 text-[10.5px] text-ss-episodes-text">
            <span className="h-1.5 w-1.5 rounded-full bg-ss-episodes" />
            {label}
        </span>
    )
}

function StaleDot({ label }: { label: string }) {
    return <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-ss-episodes" title={label} />
}

// ---------------------------------------------------------------------------------------------
// Names inside a sentence
// ---------------------------------------------------------------------------------------------

function escapeRegExp(text: string) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Splits `text` into runs, marking the runs that are one of `names`. Longer names are tried first so that
 * a full name wins over a shorter alias inside it.
 */
function splitOnNames(text: string, names: string[]): Array<{ text: string; name: boolean }> {
    const unique = Array.from(new Set(names.map((name) => name.trim()).filter(Boolean)))
        .sort((a, b) => b.length - a.length)
    if (unique.length === 0 || !text) return [{ text, name: false }]
    const pattern = new RegExp(`(${unique.map(escapeRegExp).join('|')})`, 'g')
    const lookup = new Set(unique)
    return text.split(pattern).filter(Boolean).map((part) => ({ text: part, name: lookup.has(part) }))
}

/** The names (and aliases) of the entities a fact is about. */
function factEntityNames(fact: StoryFactView, index: StoryStateIndex) {
    const names: string[] = []
    for (const id of [fact.subjectEntityId, fact.objectEntityId]) {
        const entity = id ? index.entityById.get(id) : null
        if (!entity) continue
        names.push(entity.name, ...entity.aliases.map((alias) => alias.alias))
    }
    return names
}

function FactSentence({ fact, index }: { fact: StoryFactView; index: StoryStateIndex }) {
    const parts = splitOnNames(fact.factText, factEntityNames(fact, index))
    if (!parts.some((part) => part.name)) return <>{fact.factText}</>
    return (
        <>
            {parts.map((part, i) => part.name
                ? <span key={i} className="font-medium text-ss-text">{part.text}</span>
                : <span key={i}>{part.text}</span>)}
        </>
    )
}

// ---------------------------------------------------------------------------------------------
// An entity at this moment
// ---------------------------------------------------------------------------------------------

function EntityHeading({ entity, debut, markSize }: { entity: StoryStateEntity; debut: boolean; markSize: number }) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    return (
        <div className="flex items-center gap-3">
            <StoryEntityMark entity={entity} size={markSize} className="is-selected" />
            <div className="min-w-0">
                <h2 className="truncate text-base font-semibold leading-6 text-ss-text max-md:whitespace-normal max-md:leading-5">{entity.name}</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-ss-text-muted max-md:mt-0">
                    <span>{ts(`kinds.${entity.kind}`)}</span>
                    {debut && <span className="text-ss-starts-text">· {t('nodeDebut')}</span>}
                </div>
            </div>
        </div>
    )
}

function EntityCard({
    entity,
    index,
    scene,
    onSelectEntity,
    onOpenFact,
}: {
    entity: StoryStateEntity
    index: StoryStateIndex
    scene: StoryMomentScene
    onSelectEntity: (entityId: string) => void
    onOpenFact: (factId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const facts = scene.holding.filter((fact) => storyFactTouches(fact, entity.id))
    const groups = new Map<string, StoryFactView[]>()
    for (const fact of facts) groups.set(fact.category, [...(groups.get(fact.category) ?? []), fact])
    const ordered = Array.from(groups).sort(([a], [b]) => storyCategoryRank(a) - storyCategoryRank(b))

    return (
        <>
            {entity.aliases.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-[11px] text-ss-text-muted">{t('aliases')}</span>
                    {entity.aliases.map((alias) => (
                        <span key={alias.id} className="rounded-md bg-ss-fill px-1.5 py-0.5 text-[10.5px] text-ss-text-muted">{alias.alias}</span>
                    ))}
                </div>
            )}
            {entity.summary && <p className="mt-3 line-clamp-4 whitespace-pre-wrap text-xs leading-5 text-ss-text-muted" title={entity.summary}>{entity.summary}</p>}

            <SectionRule label={t('statesHere')} count={facts.length} />
            {ordered.length === 0 ? (
                <p className="mt-3 text-xs text-ss-text-faint">{t('noStatesHere')}</p>
            ) : (
                <div className="mt-3 space-y-4">
                    {ordered.map(([category, list]) => (
                        <EntityCategoryGroup
                            key={category}
                            category={category}
                            facts={list}
                            entityId={entity.id}
                            index={index}
                            onOpenFact={onOpenFact}
                            onSelectEntity={onSelectEntity}
                        />
                    ))}
                </div>
            )}
        </>
    )
}

function EntityCategoryGroup({
    category,
    facts,
    entityId,
    index,
    onOpenFact,
    onSelectEntity,
}: {
    category: string
    facts: StoryFactView[]
    entityId: string
    index: StoryStateIndex
    onOpenFact: (factId: string) => void
    onSelectEntity: (entityId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const [open, setOpen] = useState(false)
    const folds = facts.length > FOLD_AFTER
    const shown = folds && !open ? facts.slice(0, FOLDED_ROWS) : facts
    return (
        <div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium">
                <span className="inline-flex items-center gap-1.5" style={{ color: storyFactCategoryColor(category) }}>
                    <StoryFactCategoryIcon category={category} className="h-3.5 w-3.5" />
                    {ts(`categoryRows.${category}`)}
                </span>
                {facts.length > 1 && <span className="tabular-nums font-normal text-ss-text-faint">{facts.length}</span>}
            </div>
            {/* Rows hang off a hairline under the group's icon, like an outline. */}
            <div className="ml-[6px] mt-1 border-l border-ss-border pl-3">
                {shown.map((fact) => (
                    <EntityFactRow key={fact.id} fact={fact} entityId={entityId} index={index} onOpen={() => onOpenFact(fact.id)} onSelectEntity={onSelectEntity} />
                ))}
                {folds && (
                    <button
                        type="button"
                        onClick={() => setOpen((value) => !value)}
                        className={cn('mt-0.5 rounded-md text-[11px] text-ss-text-muted transition-colors hover:text-ss-accent-2 max-md:min-h-10 max-md:pr-4', FOCUS_RING)}
                    >
                        {open ? t('laneFold') : t('laneMore', { count: facts.length - FOLDED_ROWS })}
                    </button>
                )}
            </div>
        </div>
    )
}

function EntityFactRow({
    fact,
    entityId,
    index,
    onOpen,
    onSelectEntity,
}: {
    fact: StoryFactView
    entityId: string
    index: StoryStateIndex
    onOpen: () => void
    onSelectEntity: (entityId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const otherId = fact.subjectEntityId === entityId ? fact.objectEntityId : fact.subjectEntityId
    const other = otherId && otherId !== entityId ? index.entityById.get(otherId) ?? null : null
    const outgoing = fact.subjectEntityId === entityId
    const value = shortStoryValue(fact.objectValue)
    return (
        <div
            role="button"
            tabIndex={0}
            onClick={onOpen}
            onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpen()
                }
            }}
            className={cn('group block cursor-pointer', ROW_HOVER, FOCUS_RING)}
        >
            {(other || value || fact.stale) && (
                <div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {other && (
                        <button
                            type="button"
                            onClick={(event) => {
                                event.stopPropagation()
                                onSelectEntity(other.id)
                            }}
                            title={t('selectEntity', { name: other.name })}
                            className={cn('inline-flex min-w-0 max-w-full items-center gap-1 rounded-md text-xs font-medium text-ss-text transition-colors hover:text-ss-accent-2', TAP_ROOM)}
                        >
                            {outgoing ? <ArrowRight className="h-3 w-3 shrink-0 text-ss-text-faint" /> : <ArrowLeft className="h-3 w-3 shrink-0 text-ss-text-faint" />}
                            <span className="truncate max-md:whitespace-normal">{other.name}</span>
                        </button>
                    )}
                    {value && <span className={cn('rounded-md px-1.5 py-0.5 text-[10.5px] font-medium', storyFactCategoryTint(fact.category))}>{value}</span>}
                    {fact.stale && <StaleMark label={ts('marks.stale')} />}
                </div>
            )}
            <p className="line-clamp-2 text-xs leading-5 text-ss-text-secondary">{fact.factText}</p>
        </div>
    )
}

// ---------------------------------------------------------------------------------------------
// One fact
// ---------------------------------------------------------------------------------------------

/** Which `phase.*` message says how the fact stands at the moment looked at; null when that says nothing useful. */
function phaseKey(fact: StoryFactView, atOrder: number | null) {
    if (atOrder === null || (isStoryEvent(fact) && fact.fromOrder === null)) return null
    const phase = storyFactPhase(fact, atOrder)
    if (phase === 'upcoming') return isStoryEvent(fact) ? 'upcomingEvent' : 'upcoming'
    return phase
}

/** Its category, and how it stands at the moment looked at. */
function FactHeading({ fact, atOrder }: { fact: StoryFactView; atOrder: number | null }) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const phase = phaseKey(fact, atOrder)
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium', storyFactCategoryTint(fact.category))}>
                <StoryFactCategoryIcon category={fact.category} className="h-3.5 w-3.5" />
                {ts(`categories.${fact.category}`)}
            </span>
            {phase && (
                <span className={cn(
                    'rounded-md border px-1.5 py-0.5 text-[10.5px]',
                    phase === 'starts' || phase === 'holds' ? 'border-ss-starts-border text-ss-starts-text'
                        : phase === 'happens' ? 'border-ss-episodes/30 text-ss-episodes-text'
                            : phase === 'ends' ? 'border-ss-ends-border text-ss-ends-text'
                                : 'border-ss-border text-ss-text-muted'
                )}>
                    {t(`phase.${phase}`)}
                </span>
            )}
            {fact.stale && <StaleMark label={ts('marks.stale')} />}
        </div>
    )
}

function FactDetail({
    fact,
    index,
    onSelectEntity,
    onNavigateToChapter,
}: {
    fact: StoryFactView
    index: StoryStateIndex
    onSelectEntity: (entityId: string) => void
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const subject = index.entityById.get(fact.subjectEntityId)
    const object = fact.objectEntityId ? index.entityById.get(fact.objectEntityId) ?? null : null
    const value = fact.objectValue?.trim() || null
    const interval = storyIntervalWords(fact, index.momentById)
    const sources = fact.sourceIds
        .map((id) => index.sourceById.get(id))
        .filter((source): source is StoryStateSource => Boolean(source))
        .sort((a, b) => (a.chapter?.number ?? Infinity) - (b.chapter?.number ?? Infinity))

    return (
        <>
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-semibold text-ss-text max-md:mt-0">
                {subject && <EntityLink name={subject.name} onClick={() => onSelectEntity(subject.id)} />}
                {object && (
                    <>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ss-text-faint" />
                        <EntityLink name={object.name} onClick={() => onSelectEntity(object.id)} />
                    </>
                )}
                {value && <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-medium', storyFactCategoryTint(fact.category))}>{value}</span>}
            </div>

            {/* The story's own sentence is the point of the card: set it like a quote. */}
            <p className="onw-ss-serif mt-3 whitespace-pre-wrap text-[15px] leading-7 text-ss-text max-md:mt-1">{fact.factText}</p>

            <div className="mt-3 flex items-start gap-1.5 text-[11.5px] leading-5 text-ss-text-muted">
                <Clock3 className="mt-[3px] h-3.5 w-3.5 shrink-0 text-ss-text-faint" />
                <span>{interval.key === 'always' || interval.key === 'atUnknown' ? ts(`interval.${interval.key}`) : ts(`interval.${interval.key}`, interval)}</span>
            </div>

            <SectionRule label={t('sources')} />
            <div className="mt-3 space-y-3">
                {sources.length > 0
                    ? sources.map((source) => <SourceQuote key={source.id} source={source} onNavigateToChapter={onNavigateToChapter} />)
                    : <p className="text-xs text-ss-ends-text">{ts('marks.unsourced')}</p>}
            </div>
        </>
    )
}

/** A source as a left-ruled quote; when it comes from a chapter the whole quote opens it. */
function SourceQuote({ source, onNavigateToChapter }: { source: StoryStateSource; onNavigateToChapter: (chapterId: string) => void }) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const chapter = source.chapter
    const changed = source.syncStatus !== 'fresh'
    const body = (
        <>
            <div className="flex items-center gap-1.5 text-[11px]">
                {chapter
                    ? <BookOpenText className="h-3.5 w-3.5 shrink-0 text-ss-text-faint transition-colors group-hover:text-ss-accent-2" />
                    : <UserCheck className="h-3.5 w-3.5 shrink-0 text-ss-text-faint" />}
                <span className="min-w-0 truncate font-medium text-ss-text-secondary transition-colors group-hover:text-ss-accent-2 max-md:whitespace-normal">
                    {chapter ? ts('source.chapter', { number: chapter.number, title: chapter.title }) : ts('source.manual')}
                </span>
                {changed && <span className="ml-auto shrink-0"><StaleMark label={ts('marks.stale')} /></span>}
            </div>
            <p className="mt-1 line-clamp-3 text-[11.5px] leading-5 text-ss-text-muted">{source.content}</p>
        </>
    )
    if (!chapter) return <div className="border-l-2 border-ss-border-strong pl-3">{body}</div>
    return (
        <button
            type="button"
            onClick={() => onNavigateToChapter(chapter.id)}
            title={t('openChapter')}
            className={cn('group block w-full border-l-2 border-ss-border-strong pl-3 text-left transition-colors hover:border-ss-accent-2', FOCUS_RING)}
        >
            {body}
        </button>
    )
}

// ---------------------------------------------------------------------------------------------
// Lists of facts
// ---------------------------------------------------------------------------------------------

function FactList({ facts, index, empty, onOpenFact }: { facts: StoryFactView[]; index: StoryStateIndex; empty: string; onOpenFact: (factId: string) => void }) {
    if (facts.length === 0) return <p className="mt-3 text-xs text-ss-text-faint">{empty}</p>
    return (
        <div className="mt-3">
            {facts.map((fact) => <FactLine key={fact.id} fact={fact} index={index} onOpen={() => onOpenFact(fact.id)} />)}
        </div>
    )
}

/**
 * A fact in a list: its category icon and its sentence, with the names it is about set darker. An ended fact
 * is greyed out rather than struck through (strikethrough is unreadable on wrapped Chinese lines).
 */
function FactLine({ fact, index, tone, onOpen }: { fact: StoryFactView; index: StoryStateIndex; tone?: Tone; onOpen: () => void }) {
    const ts = useTranslations('editor.storyState')
    const ended = tone === 'ends'
    return (
        <button
            type="button"
            onClick={onOpen}
            className={cn('flex w-[calc(100%+1rem)] items-start gap-2 text-left', ROW_HOVER, FOCUS_RING)}
        >
            <span
                className={cn('mt-[3px] shrink-0', ended && 'text-ss-ends')}
                style={ended ? undefined : { color: storyFactCategoryColor(fact.category) }}
                title={ts(`categories.${fact.category}`)}
            >
                <StoryFactCategoryIcon category={fact.category} className="h-3.5 w-3.5" />
            </span>
            <span className={cn('line-clamp-3 min-w-0 flex-1 text-[13px] leading-[1.6]', ended ? 'text-ss-text-muted' : 'text-ss-text-secondary')}>
                <FactSentence fact={fact} index={index} />
            </span>
            {fact.stale && <StaleDot label={ts('marks.stale')} />}
        </button>
    )
}

// ---------------------------------------------------------------------------------------------
// 本刻变化
// ---------------------------------------------------------------------------------------------

/** What happens, begins and ends at the moment, leaving out what does not. */
function momentChangeGroups(scene: StoryMomentScene): Array<{ tone: Tone; facts: StoryFactView[]; icon: ReactNode }> {
    return [
        { tone: 'happens' as const, facts: scene.happens, icon: <Sparkles className="h-3 w-3 text-ss-episodes" /> },
        { tone: 'starts' as const, facts: scene.starts, icon: <Plus className="h-3 w-3 text-ss-starts" /> },
        { tone: 'ends' as const, facts: scene.ends, icon: <Minus className="h-3 w-3 text-ss-ends" /> },
    ].filter((group) => group.facts.length > 0)
}

/** The sheet's heading while nothing is picked: 「本刻变化」 and how many there are of each sort. */
function MomentCounts({ scene }: { scene: StoryMomentScene }) {
    const t = useTranslations('editor.storyStateDashboard')
    const label = t('tickChanges', { happens: scene.happens.length, starts: scene.starts.length, ends: scene.ends.length })
    return (
        <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 text-sm font-medium text-ss-text">{t('momentChanges')}</span>
            <span role="img" aria-label={label} className="flex shrink-0 items-center gap-2.5 pr-2 text-xs tabular-nums text-ss-text-secondary">
                {momentChangeGroups(scene).map((group) => (
                    <span key={group.tone} className="flex items-center gap-1">{group.icon}{group.facts.length}</span>
                ))}
            </span>
        </div>
    )
}

function MomentChanges({
    index,
    scene,
    moment,
    titled,
    onOpenFact,
    onNavigateToChapter,
}: {
    index: StoryStateIndex
    scene: StoryMomentScene
    moment: StoryStateMoment | null
    /** Says 「本刻变化」 itself on a phone too; false when the head of the sheet says it. */
    titled: boolean
    onOpenFact: (factId: string) => void
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const shown = momentChangeGroups(scene)
    return (
        <section className={cn('px-4 pb-6 pt-3', !titled && 'max-md:pt-0')}>
            <div className={cn('text-[11px] font-medium text-ss-text-muted', !titled && 'max-md:hidden')}>{t('momentChanges')}</div>
            {moment ? (
                // A journal header: the moment's number set large, its name beside it.
                <div className="mt-2 flex items-start gap-3">
                    <span className="onw-ss-serif shrink-0 text-[34px] leading-none tabular-nums text-ss-text">{storyMomentOrdinal(moment)}</span>
                    <div className="min-w-0 pt-0.5">
                        {/* Medium, not bold: a serif's bold digits would outweigh the Chinese beside them. */}
                        <div className="onw-ss-serif line-clamp-2 text-[16px] font-medium leading-snug text-ss-text">{moment.label}</div>
                        {moment.sourceChapter && (
                            <button
                                type="button"
                                onClick={() => onNavigateToChapter(moment.sourceChapter!.id)}
                                className={cn('mt-1 inline-flex max-w-full min-w-0 items-center gap-1 rounded-md text-[11px] text-ss-text-muted transition-colors hover:text-ss-accent-2', TAP_ROOM)}
                                title={t('openChapter')}
                            >
                                <BookOpenText className="h-3 w-3 shrink-0" />
                                <span className="truncate max-md:whitespace-normal max-md:text-left">{ts('source.chapter', { number: moment.sourceChapter.number, title: moment.sourceChapter.title })}</span>
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                <p className="mt-1.5 text-[11px] leading-5 text-ss-text-faint">{t('noMomentsYet')}</p>
            )}

            {moment && (shown.length === 0 ? (
                <p className="mt-4 text-[11px] leading-5 text-ss-text-muted">{t('changesNone.happens')}</p>
            ) : (
                <div className="mt-4 space-y-4">
                    {shown.map((group) => (
                        <div key={group.tone}>
                            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-ss-text-muted">
                                {group.icon}
                                {t(`changes.${group.tone}`)}
                                <span className="tabular-nums font-normal text-ss-text-faint">{group.facts.length}</span>
                            </div>
                            <div className="space-y-0.5">
                                {group.facts.map((fact) => (
                                    <FactLine key={fact.id} fact={fact} index={index} tone={group.tone} onOpen={() => onOpenFact(fact.id)} />
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            ))}
        </section>
    )
}
