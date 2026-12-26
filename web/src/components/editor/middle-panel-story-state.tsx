'use client'

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import {
    Activity,
    CircleUserRound,
    Crosshair,
    EyeOff,
    Filter,
    Network,
    Orbit,
    RadioTower,
    RefreshCw,
    Search,
    SlidersHorizontal,
    TimerOff,
    X,
} from 'lucide-react'

import { StoryEntityFacesProvider, StoryEntityKindIcon, compareStoryEntityKinds } from '@/components/editor/story-entity-kind'
import { buildWholeGraphLayout, StoryStateGraph, type StoryGraphEntity } from '@/components/editor/story-state-graph'
import { StoryStateLegend } from '@/components/editor/story-state-legend'
import { onStoryStateChange } from '@/components/editor/story-state-events'
import { StoryStateScrubber } from '@/components/editor/story-state-scrubber'
import { StoryStateSideColumn, type StoryStateDetail } from '@/components/editor/story-state-side-column'
import { StoryStateTimeline } from '@/components/editor/story-state-timeline'
import {
    bundleStoryEdges,
    countUnfiled,
    focusStoryGraph,
    indexStoryState,
    searchStoryState,
    storyBundleId,
    storyEntityFaces,
    storyEntityWeights,
    storyLegend,
    storyMomentActivity,
    storyMomentScene,
    storyNeighbourhood,
    storyNodeChips,
    storyTimelineLanes,
    type StoryEdgeBundle,
    type StoryEntityFace,
    type StoryFaceTerm,
    type StoryFactView,
    type StoryNodeChip,
} from '@/components/editor/story-state-visualization-utils'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { useStoryStateSheet } from '@/components/editor/use-story-state-sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useIsMobile } from '@/hooks/use-is-mobile'
import { storyStateApi } from '@/lib/api'
import { NOVEL_REFRESH_REQUESTED_EVENT, type NovelRefreshRequestedEventDetail } from '@/lib/novel-refresh-events'
import type { StoryStateSnapshot } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'

type StoryStateMode = 'graph' | 'timeline'

/** Whether 「只看选中」 is on, remembered per browser. It is on until the author turns it off. */
const FOCUS_STORAGE_KEY = 'editor_story_state_focus_selected'
/** Whether entities show their terms' pictures, remembered per browser. On until the author turns it off. */
const AVATARS_STORAGE_KEY = 'editor_story_state_show_avatars'
const NO_FACES: ReadonlyMap<string, StoryEntityFace> = new Map()
const PLAY_STEP_MS = 1100
/** The unfiled note shows once this share of what is in view is unfiled. */
const UNFILED_NOTE_SHARE = 0.25

/** A switch of this view that is on unless this browser has turned it off. */
function readStoredSwitch(key: string) {
    if (typeof window === 'undefined') return true
    return window.localStorage.getItem(key) !== '0'
}

export function MiddlePanelStoryState({
    novelId,
    onNavigateToChapter,
}: {
    novelId: string
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const [loaded, setLoaded] = useState<{ novelId: string; snapshot: StoryStateSnapshot } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [reloadToken, setReloadToken] = useState(0)
    const [refreshing, setRefreshing] = useState(false)
    // The novel's terms, for the pictures of entities that share a term's name.
    const terms = useStoredTermEntries(novelId)

    useEffect(() => {
        let canceled = false
        storyStateApi.snapshot(novelId)
            .then((snapshot) => {
                if (canceled) return
                setLoaded({ novelId, snapshot })
                setError(null)
            })
            .catch((reason) => {
                console.error('Failed to load Story State:', reason)
                if (!canceled) setError(reason instanceof Error ? reason.message : t('loadError'))
            })
            .finally(() => {
                if (!canceled) setRefreshing(false)
            })
        return () => { canceled = true }
    }, [novelId, reloadToken, t])

    const reload = useCallback(() => {
        setRefreshing(true)
        setReloadToken((token) => token + 1)
    }, [])

    // The right panel edits and deletes facts, and an Agent writes them; show the result here too.
    useEffect(() => {
        const stopListening = onStoryStateChange(novelId, reload)
        const onAgentWrite = (event: Event) => {
            if ((event as CustomEvent<NovelRefreshRequestedEventDetail>).detail?.novelId === novelId) reload()
        }
        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, onAgentWrite)
        return () => {
            stopListening()
            window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, onAgentWrite)
        }
    }, [novelId, reload])

    const snapshot = loaded?.novelId === novelId ? loaded.snapshot : null

    if (!snapshot && !error) {
        return (
            <div className="onw-story-state-shell relative flex h-full min-h-[620px] items-center justify-center overflow-hidden max-md:min-h-0">
                <div className="relative z-10 text-center">
                    <Orbit className="mx-auto h-10 w-10 animate-spin text-ss-accent [animation-duration:3s] motion-reduce:animate-none" />
                    <div className="mt-4 text-sm tracking-wide">{t('loading')}</div>
                </div>
            </div>
        )
    }

    if (!snapshot) {
        return (
            <div className="onw-story-state-shell relative flex h-full min-h-[620px] items-center justify-center overflow-hidden px-6 text-center max-md:min-h-0">
                <div className="relative z-10">
                    <TimerOff className="mx-auto h-10 w-10 text-destructive" />
                    <div className="mt-4 text-sm text-destructive">{error || t('loadError')}</div>
                    <Button className="mt-5 max-md:h-10" variant="outline" onClick={reload} disabled={refreshing}>
                        <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin')} />{t('retry')}
                    </Button>
                </div>
            </div>
        )
    }

    return (
        <StoryStateView
            key={novelId}
            snapshot={snapshot}
            terms={terms}
            refreshing={refreshing}
            refreshError={error}
            onRefresh={reload}
            onNavigateToChapter={onNavigateToChapter}
        />
    )
}

function StoryStateView({
    snapshot,
    terms,
    refreshing,
    refreshError,
    onRefresh,
    onNavigateToChapter,
}: {
    snapshot: StoryStateSnapshot
    terms: ReadonlyArray<StoryFaceTerm>
    refreshing: boolean
    refreshError: string | null
    onRefresh: () => void
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.storyStateDashboard')
    const ts = useTranslations('editor.storyState')
    const [mode, setMode] = useState<StoryStateMode>('graph')
    /** The moment the scrubber is on; null follows the latest. */
    const [momentId, setMomentId] = useState<string | null>(null)
    const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null)
    const [detail, setDetail] = useState<StoryStateDetail | null>(null)
    const [query, setQuery] = useState('')
    const [kindFilter, setKindFilter] = useState('ALL')
    const [hiddenCategories, setHiddenCategories] = useState<ReadonlySet<string>>(() => new Set())
    const [focusSelected, setFocusSelected] = useState(() => readStoredSwitch(FOCUS_STORAGE_KEY))
    const [showAvatars, setShowAvatars] = useState(() => readStoredSwitch(AVATARS_STORAGE_KEY))
    const [playing, setPlaying] = useState(false)
    /** On a phone the search and the filters open under the first line of the header. */
    const [toolsOpen, setToolsOpen] = useState(false)

    const index = useMemo(() => indexStoryState(snapshot), [snapshot])
    const isMobile = useIsMobile()
    const wholeLayout = useMemo(() => buildWholeGraphLayout(index, isMobile ? 'round' : 'wide'), [index, isMobile])
    const weights = useMemo(() => storyEntityWeights(index), [index])
    const faces = useMemo(() => storyEntityFaces(snapshot.entities, terms), [snapshot.entities, terms])
    const activity = useMemo(() => storyMomentActivity(index), [index])
    const moments = index.moments

    const chosenIndex = momentId ? moments.findIndex((moment) => moment.id === momentId) : -1
    const momentIndex = chosenIndex >= 0 ? chosenIndex : moments.length - 1
    const moment = moments[momentIndex] ?? null
    const atOrder = moment?.storyOrder ?? null
    const scene = useMemo(() => storyMomentScene(index, atOrder), [atOrder, index])

    // A selection that no longer exists after a reload is simply not shown.
    const selectedId = selectedEntityId && index.entityById.has(selectedEntityId) ? selectedEntityId : null
    const shownDetail = detail?.type === 'fact' && !index.factById.has(detail.factId) ? null : detail
    const { viewRef, sheetRef, toggle: toggleSheet } = useStoryStateSheet(shownDetail ?? selectedId)

    const categoryName = useCallback((category: string) => ts(`categories.${category}`), [ts])
    const search = useMemo(() => searchStoryState(index, query, categoryName), [categoryName, index, query])
    const kindOk = useCallback((entityId: string | null) => entityId !== null
        && (kindFilter === 'ALL' || index.entityById.get(entityId)?.kind === kindFilter), [index, kindFilter])
    const kinds = useMemo(() => Array.from(new Set(snapshot.entities.map((entity) => entity.kind))).sort(compareStoryEntityKinds), [snapshot.entities])
    const unsourcedCount = useMemo(() => index.facts.filter((fact) => !fact.sourced).length, [index])

    // ---- the graph at this moment ----
    /** Entities something happens to, begins for or ends for at this very moment: each gets a mark on its node. */
    const changedIds = useMemo(() => {
        const ids = new Set<string>()
        for (const fact of [...scene.happens, ...scene.starts, ...scene.ends]) {
            ids.add(fact.subjectEntityId)
            if (fact.objectEntityId) ids.add(fact.objectEntityId)
        }
        return ids
    }, [scene])
    const graphFacts = useMemo(() => scene.holding.filter((fact) => kindOk(fact.subjectEntityId) || kindOk(fact.objectEntityId)), [kindOk, scene.holding])
    const drawnFacts = useMemo(() => graphFacts.filter((fact) => !hiddenCategories.has(fact.category)), [graphFacts, hiddenCategories])
    const graph = useMemo(() => {
        const allBundles = bundleStoryEdges(drawnFacts, atOrder)
        const chips = storyNodeChips(drawnFacts)
        const drawnIds = new Set(drawnFacts.flatMap((fact) => (fact.objectEntityId ? [fact.subjectEntityId, fact.objectEntityId] : [fact.subjectEntityId])))
        const focusCenterId = focusSelected && selectedId ? selectedId : null
        let bundles: StoryEdgeBundle[] = allBundles
        let ids: Set<string> = drawnIds
        if (focusCenterId) {
            const focused = focusStoryGraph(allBundles, focusCenterId)
            bundles = focused.bundles
            ids = focused.entityIds
        } else if (selectedId && wholeLayout.has(selectedId)) {
            ids = new Set([...drawnIds, selectedId])
        }
        const entities: StoryGraphEntity[] = Array.from(ids).flatMap((id) => {
            const entity = index.entityById.get(id)
            return entity
                ? [{ entity, chips: chips.get(id) ?? [], debut: scene.debutEntityIds.has(id), changed: changedIds.has(id), absent: !drawnIds.has(id) }]
                : []
        })
        return { bundles, entities, focusCenterId }
    }, [atOrder, changedIds, drawnFacts, focusSelected, index, scene.debutEntityIds, selectedId, wholeLayout])

    const selectedBundleId = useMemo(() => {
        if (shownDetail?.type === 'pair') return storyBundleId(shownDetail.aId, shownDetail.bId)
        if (shownDetail?.type === 'fact') {
            const fact = index.factById.get(shownDetail.factId)
            if (fact?.objectEntityId && fact.objectEntityId !== fact.subjectEntityId) return storyBundleId(fact.subjectEntityId, fact.objectEntityId)
        }
        return null
    }, [index, shownDetail])

    // ---- the timeline ----
    const timelineSourced = useMemo(() => index.facts.filter((fact) => fact.sourced && kindOk(fact.subjectEntityId)), [index, kindOk])
    const lanes = useMemo(() => {
        const facts = timelineSourced.filter((fact) => !hiddenCategories.has(fact.category))
        let result = storyTimelineLanes(index, facts)
        if (search) result = result.filter((lane) => search.entityIds.has(lane.entity.id))
        if (focusSelected && selectedId) {
            const around = storyNeighbourhood(bundleStoryEdges(index.facts.filter((fact) => fact.sourced), null), selectedId)
            result = result.filter((lane) => around.has(lane.entity.id))
        }
        return result
    }, [focusSelected, hiddenCategories, index, search, selectedId, timelineSourced])

    const legendFacts: StoryFactView[] = mode === 'graph' ? graphFacts : timelineSourced
    const legend = useMemo(() => storyLegend(legendFacts), [legendFacts])
    const unfiledInView = useMemo(() => countUnfiled(legendFacts), [legendFacts])
    const unfiledHint = unfiledInView >= 3 && unfiledInView >= legendFacts.length * UNFILED_NOTE_SHARE ? unfiledInView : null

    // ---- playing through the moments ----
    useEffect(() => {
        if (!playing) return
        const timer = window.setInterval(() => {
            const current = moments.findIndex((item) => item.id === momentId)
            const position = current >= 0 ? current : moments.length - 1
            if (position >= moments.length - 1) {
                setPlaying(false)
                return
            }
            setMomentId(moments[position + 1].id)
        }, PLAY_STEP_MS)
        return () => window.clearInterval(timer)
    }, [momentId, moments, playing])

    const selectMomentIndex = useCallback((next: number) => {
        setPlaying(false)
        const clamped = Math.max(0, Math.min(next, moments.length - 1))
        if (moments[clamped]) setMomentId(moments[clamped].id)
    }, [moments])

    const togglePlay = () => {
        if (playing) {
            setPlaying(false)
            return
        }
        if (momentIndex >= moments.length - 1 && moments[0]) setMomentId(moments[0].id)
        setPlaying(true)
    }

    // ---- selection ----
    const selectEntity = useCallback((entityId: string) => {
        setSelectedEntityId(entityId)
        setDetail(null)
    }, [])
    const openFact = useCallback((factId: string) => setDetail({ type: 'fact', factId }), [])
    const openChip = useCallback((entityId: string, chip: StoryNodeChip) => {
        setSelectedEntityId(entityId)
        setDetail(chip.factIds.length === 1 ? { type: 'fact', factId: chip.factIds[0] } : null)
    }, [])
    const openBundle = useCallback((bundle: StoryEdgeBundle) => {
        setDetail(bundle.facts.length === 1
            ? { type: 'fact', factId: bundle.facts[0].id }
            : { type: 'pair', aId: bundle.sourceId, bId: bundle.targetId })
    }, [])
    /** Steps back: first the open detail, then the selected entity. */
    const clearOne = useCallback(() => {
        if (detail) setDetail(null)
        else setSelectedEntityId(null)
    }, [detail])
    const clearAll = () => {
        setDetail(null)
        setSelectedEntityId(null)
    }

    const toggleFocus = () => {
        const next = !focusSelected
        setFocusSelected(next)
        window.localStorage.setItem(FOCUS_STORAGE_KEY, next ? '1' : '0')
    }
    const toggleAvatars = () => {
        const next = !showAvatars
        setShowAvatars(next)
        window.localStorage.setItem(AVATARS_STORAGE_KEY, next ? '1' : '0')
    }

    const toggleCategory = (category: string) => setHiddenCategories((current) => {
        const next = new Set(current)
        if (next.has(category)) next.delete(category)
        else next.add(category)
        return next
    })

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement
        if (target.closest('input, textarea, select, [role="combobox"], [role="listbox"]')) return
        if (event.key === 'Escape') clearOne()
        else if (event.key === 'ArrowLeft' && momentIndex > 0) selectMomentIndex(momentIndex - 1)
        else if (event.key === 'ArrowRight' && momentIndex < moments.length - 1) selectMomentIndex(momentIndex + 1)
        else return
        event.preventDefault()
    }

    const hasStoryState = moments.length > 0 || snapshot.entities.length > 0 || snapshot.facts.length > 0
    const filtering = kindFilter !== 'ALL' || hiddenCategories.size > 0 || search !== null

    let notice: ReactNode = null
    if (focusSelected && !selectedId) notice = <CanvasNotice icon={<Crosshair className="h-3.5 w-3.5" />}>{t('focusPickHint')}</CanvasNotice>
    else if (graph.entities.length === 0) notice = <CanvasNotice>{filtering ? t('noMatches') : t('nothingHere')}</CanvasNotice>
    else if (search && search.entityIds.size === 0) notice = <CanvasNotice>{t('noMatches')}</CanvasNotice>

    const refreshButton = (className: string) => (
        <Button type="button" variant="ghost" size="icon" className={cn('text-ss-text-muted hover:bg-ss-fill-hover hover:text-ss-text', className)} onClick={onRefresh} disabled={refreshing} title={refreshError ?? t('refresh')} aria-label={t('refresh')}>
            <RefreshCw className={cn('h-4 w-4', refreshing && 'animate-spin', refreshError && 'text-destructive')} />
        </Button>
    )

    const view = (
        <div
            ref={viewRef}
            className={cn(
                'onw-story-state-shell relative flex h-[calc(100vh-3.5rem)] min-h-[680px] flex-col overflow-hidden',
                // On a phone the whole view scrolls: that is what slides the sheet over the canvas.
                'max-md:h-full max-md:min-h-0 max-md:overflow-y-auto max-md:overscroll-contain max-md:[container-type:size] max-md:motion-safe:scroll-smooth'
            )}
            onKeyDown={onKeyDown}
        >
            <header className="relative z-20 shrink-0 border-b border-ss-border bg-ss-header px-5 py-3 max-md:px-3 max-md:py-1.5">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3 max-md:gap-2">
                    <div className="min-w-0 max-md:sr-only">
                        <h1 className="text-[15px] font-semibold leading-5">{t('title')}</h1>
                        <p className="mt-0.5 text-[11px] leading-4 text-ss-text-muted">{t('subtitle')}</p>
                    </div>

                    <div className="flex rounded-lg bg-ss-fill p-0.5" role="tablist">
                        <ModeButton active={mode === 'graph'} icon={<Network className="h-3.5 w-3.5" />} label={t('graphMode')} onClick={() => setMode('graph')} />
                        <ModeButton active={mode === 'timeline'} icon={<Activity className="h-3.5 w-3.5" />} label={t('timelineMode')} onClick={() => setMode('timeline')} />
                    </div>

                    {/* Counts are said in words, not boxed: what changes at this moment is told by the side column. */}
                    <div className="hidden min-w-0 items-center gap-3 text-[11px] text-ss-text-muted xl:flex">
                        <Stat label={t('presentEntities')} count={scene.presentEntityIds.size} />
                        <span className="h-3 w-px bg-ss-border-strong" />
                        <Stat label={t('holdingStates')} count={scene.holding.length} />
                        {unsourcedCount > 0 && (
                            <span className="flex items-center gap-1 text-ss-text-faint" title={`${t('hiddenUnsourced', { count: unsourcedCount })}\n${t('hiddenUnsourcedHint')}`}>
                                <EyeOff className="h-3 w-3" />
                                <span className="tabular-nums">{unsourcedCount}</span>
                            </span>
                        )}
                    </div>

                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={cn('relative ml-auto size-10 text-ss-text-muted hover:bg-ss-fill-hover hover:text-ss-text md:hidden', toolsOpen && 'bg-ss-fill-hover text-ss-text')}
                        aria-expanded={toolsOpen}
                        title={t('tools')}
                        aria-label={t('tools')}
                        onClick={() => setToolsOpen(!toolsOpen)}
                    >
                        <SlidersHorizontal className="h-4 w-4" />
                        {(search !== null || kindFilter !== 'ALL') && <span aria-hidden className="absolute right-2 top-2 h-2 w-2 rounded-full bg-ss-accent-2" />}
                    </Button>
                    {refreshButton('size-10 md:hidden')}

                    <div className={cn('ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 max-md:w-full', !toolsOpen && 'max-md:hidden')}>
                        <div className="relative w-52 max-md:w-auto max-md:min-w-40 max-md:flex-1 2xl:w-60">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ss-text-muted" />
                            <Input
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Escape') setQuery('')
                                }}
                                placeholder={t(isMobile ? 'searchPlaceholderShort' : 'searchPlaceholder')}
                                aria-label={t('searchPlaceholder')}
                                className={cn('h-8 border-ss-border bg-ss-surface pl-9 text-[13px] text-ss-text shadow-none placeholder:text-ss-text-faint focus-visible:border-ss-accent/50 focus-visible:ring-ss-accent/10 max-md:h-10 max-md:text-base', search ? 'pr-16 max-md:pr-10' : 'pr-3')}
                            />
                            {search && (
                                <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1.5 max-md:right-0">
                                    <span className="text-[10px] tabular-nums text-ss-text-faint max-md:hidden">{t('searchMatches', { count: search.entityIds.size })}</span>
                                    <button type="button" onClick={() => setQuery('')} className="text-ss-text-muted hover:text-ss-text max-md:flex max-md:size-10 max-md:items-center max-md:justify-center" aria-label={t('clearSearch')}>
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            )}
                        </div>
                        <Select value={kindFilter} onValueChange={setKindFilter}>
                            <SelectTrigger size="sm" className="h-8 w-32 border-ss-border bg-ss-surface text-ss-text-secondary shadow-none max-md:w-auto max-md:text-sm max-md:data-[size=sm]:h-10">
                                {kindFilter === 'ALL' && <Filter className="h-3.5 w-3.5" />}
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="max-md:[&_[role=option]]:min-h-10">
                                <SelectItem value="ALL">{t('allKinds')}</SelectItem>
                                {kinds.map((kind) => (
                                    <SelectItem key={kind} value={kind}>
                                        <StoryEntityKindIcon kind={kind} className="h-3.5 w-3.5" />
                                        {ts(`kinds.${kind}`)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {/* Offered only when a term's picture can be shown: otherwise it would switch nothing. */}
                        {faces.size > 0 && (
                            <HeaderSwitch on={showAvatars} onToggle={toggleAvatars} icon={<CircleUserRound className="h-3.5 w-3.5" />} label={t('showAvatars')} hint={t('showAvatarsHint')} />
                        )}
                        <HeaderSwitch on={focusSelected} onToggle={toggleFocus} icon={<Crosshair className="h-3.5 w-3.5" />} label={t('focusSelected')} hint={t('focusSelectedHint')} />
                        {refreshButton('h-8 w-8 max-md:hidden')}
                    </div>
                </div>
            </header>

            {!hasStoryState ? (
                <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center p-8 text-center max-md:min-h-fit max-md:p-5">
                    <div className="max-w-lg rounded-2xl border border-ss-border bg-ss-surface px-10 py-12 shadow-[var(--ss-node-shadow)] max-md:px-6 max-md:py-10">
                        <RadioTower className="mx-auto h-10 w-10 text-ss-text-faint" />
                        <h2 className="mt-5 text-lg font-semibold">{t('emptyTitle')}</h2>
                        <p className="mt-3 text-sm leading-6 text-ss-text-muted">{t('emptyDescription')}</p>
                    </div>
                </div>
            ) : (
                <>
                    <div className="relative z-10 grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_clamp(300px,30%,380px)] max-md:block max-md:flex-none">
                        {/* On a phone the canvas fills the first screen, between the header and the head of the sheet, and stays put while the sheet covers it. */}
                        <div
                            className={cn(
                                'relative flex min-w-0 flex-col overflow-hidden border-r border-ss-border',
                                'max-md:sticky max-md:-top-10 max-md:border-r-0',
                                toolsOpen
                                    ? 'max-md:h-[max(15rem,calc(100cqh-19rem-env(safe-area-inset-bottom)))]'
                                    : 'max-md:h-[max(15rem,calc(100cqh-13rem-env(safe-area-inset-bottom)))]'
                            )}
                        >
                            {/* The categories lie over a corner of the graph; over the timeline, and on a phone, they have a strip of their own. */}
                            {legend.length > 0 && (
                                <div className={cn('shrink-0 border-b border-ss-border bg-ss-header', mode === 'graph' && 'md:hidden')}>
                                    <StoryStateLegend
                                        legend={legend}
                                        hidden={hiddenCategories}
                                        onToggle={toggleCategory}
                                        onShowAll={() => setHiddenCategories(new Set())}
                                        unfiledHint={unfiledHint}
                                        inline
                                    />
                                </div>
                            )}
                            {mode === 'graph' ? (
                                <div className="relative min-h-0 flex-1">
                                    <StoryStateGraph
                                        entities={graph.entities}
                                        bundles={graph.bundles}
                                        wholeLayout={wholeLayout}
                                        weights={weights}
                                        focusCenterId={graph.focusCenterId}
                                        fitKey={kindFilter}
                                        selectedEntityId={selectedId}
                                        selectedBundleId={selectedBundleId}
                                        search={search}
                                        onSelectEntity={selectEntity}
                                        onOpenChip={openChip}
                                        onOpenBundle={openBundle}
                                        onClear={clearOne}
                                        overlay={(
                                            <StoryStateLegend
                                                legend={legend}
                                                hidden={hiddenCategories}
                                                onToggle={toggleCategory}
                                                onShowAll={() => setHiddenCategories(new Set())}
                                                unfiledHint={unfiledHint}
                                            />
                                        )}
                                        notice={notice}
                                    />
                                </div>
                            ) : (
                                <div className="min-h-0 flex-1">
                                    <StoryStateTimeline
                                        index={index}
                                        lanes={lanes}
                                        atOrder={atOrder}
                                        selectedEntityId={selectedId}
                                        selectedFactId={shownDetail?.type === 'fact' ? shownDetail.factId : null}
                                        onSelectMoment={(id) => {
                                            setPlaying(false)
                                            setMomentId(id)
                                        }}
                                        onSelectEntity={selectEntity}
                                        onOpenFact={(factId, entityId) => {
                                            setSelectedEntityId(entityId)
                                            setDetail({ type: 'fact', factId })
                                        }}
                                        onOpenEvents={(entityId, order) => {
                                            const at = moments.find((item) => item.storyOrder === order)
                                            if (at) {
                                                setPlaying(false)
                                                setMomentId(at.id)
                                            }
                                            setSelectedEntityId(entityId)
                                            setDetail({ type: 'events', entityId, order })
                                        }}
                                    />
                                </div>
                            )}
                        </div>

                        <StoryStateSideColumn
                            ref={sheetRef}
                            index={index}
                            scene={scene}
                            moment={moment}
                            selectedEntityId={selectedId}
                            detail={shownDetail}
                            onSelectEntity={selectEntity}
                            onOpenFact={openFact}
                            onBack={() => setDetail(null)}
                            onClose={clearAll}
                            onNavigateToChapter={onNavigateToChapter}
                            onToggleSheet={toggleSheet}
                            unfiledHint={unfiledHint}
                        />
                    </div>

                    <StoryStateScrubber
                        moments={moments}
                        activity={activity}
                        momentIndex={momentIndex}
                        playing={playing}
                        onSelect={selectMomentIndex}
                        onTogglePlay={togglePlay}
                    />
                </>
            )}
        </div>
    )
    // Every mark under the view, in the graph, the timeline and the side column, reads its picture from here.
    return <StoryEntityFacesProvider value={showAvatars ? faces : NO_FACES}>{view}</StoryEntityFacesProvider>
}

function ModeButton({ active, icon, label, onClick }: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
    return (
        <Button
            type="button"
            role="tab"
            aria-selected={active}
            size="sm"
            variant="ghost"
            className={cn(
                'h-7 gap-1.5 rounded-md px-2.5 text-xs text-ss-text-muted hover:bg-transparent hover:text-ss-text max-md:h-10 max-md:px-3.5 max-md:text-[13px]',
                active && 'bg-ss-surface font-medium text-ss-text shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:bg-ss-surface'
            )}
            onClick={onClick}
        >
            {icon}{label}
        </Button>
    )
}

function Stat({ label, count }: { label: string; count: number }) {
    return (
        <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate">{label}</span>
            <span className="text-[13px] font-semibold tabular-nums text-ss-text">{count}</span>
        </span>
    )
}

function HeaderSwitch({ on, onToggle, icon, label, hint }: { on: boolean; onToggle: () => void; icon: ReactNode; label: string; hint: string }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={on}
            onClick={onToggle}
            title={hint}
            className={cn('onw-ss-switch flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs transition-colors max-md:h-10 max-md:flex-1 max-md:text-[13px]', on ? 'is-on' : 'border-ss-border bg-ss-surface text-ss-text-muted hover:bg-ss-fill-hover hover:text-ss-text')}
        >
            {icon}
            {label}
            <span className="onw-ss-switch-track relative h-3.5 w-6 rounded-full max-md:ml-auto">
                <span className="onw-ss-switch-knob absolute top-0.5 h-2.5 w-2.5 rounded-full" />
            </span>
        </button>
    )
}

function CanvasNotice({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
    return (
        <div className="flex items-center gap-2 rounded-lg border border-ss-border bg-ss-header px-3 py-1.5 text-[11px] text-ss-text-muted shadow-[var(--ss-node-shadow)]">
            {icon}
            {children}
        </div>
    )
}
