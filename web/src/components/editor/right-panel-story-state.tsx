'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, GitCommitVertical, ListTodo, Loader2, RefreshCw, Search, UsersRound, Waypoints, X } from 'lucide-react'

import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { buildMaterialQuote } from '@/components/editor/material-reader-utils'
import { PanelEmpty, PanelScroll } from '@/components/editor/panel-list'
import { onStoryStateChange, announceStoryStateChange } from '@/components/editor/story-state-events'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSearchQuery } from '@/hooks/use-search-query'
import { skillApi, storyStateApi } from '@/lib/api'
import { NOVEL_REFRESH_REQUESTED_EVENT, type NovelRefreshRequestedEventDetail } from '@/lib/novel-refresh-events'
import type { StoryStateSnapshot } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'
import { StoryStateEntitiesView } from './right-panel-story-state-entities'
import { useCategoryName } from './right-panel-story-state-fact'
import {
    STORY_BACKFILL_SKILL,
    indexStoryState,
    normalizeStorySearch,
    storyAgentRequest,
    storyFactInterval,
    storyPendingBadge,
} from './right-panel-story-state-model'
import {
    StoryStatePanelProvider,
    useIntervalText,
    useStoryStateText,
    type StoryStatePanelActions,
} from './right-panel-story-state-parts'
import { StoryStatePendingView } from './right-panel-story-state-pending'
import {
    STORY_STATE_PANEL_VIEWS,
    useStoryStatePanelStore,
    useStoryStatePlace,
    type StoryStatePanelPlace,
    type StoryStatePanelView,
} from './right-panel-story-state-store'
import { StoryStateTimelineView } from './right-panel-story-state-timeline'

// The Story State tab of the right panel: who is where, who has what and what happened when, read
// from one snapshot of the novel's ledger. Three views share it: 人物与事物, 时间线 and 待处理.

/** Changes reported by the Agent come in bursts (a sync is several tool calls); one reload follows the burst. */
const RELOAD_DELAY_MS = 400

const VIEW_ICONS = { entities: UsersRound, timeline: GitCommitVertical, pending: ListTodo } as const
const VIEW_LABELS = { entities: 'views.entities', timeline: 'views.timeline', pending: 'views.pending' } as const

export function RightPanelStoryState({
    novelId,
    onNavigateToChapter,
}: {
    novelId?: string
    /** Opens a chapter in the writing view: where a fact's source chip leads. */
    onNavigateToChapter?: (chapterId: string) => void
}) {
    const { t } = useStoryStateText()
    if (!novelId) return <PanelEmpty description={t('noNovel')} />
    // Everything the tab holds is about one novel: another one starts afresh.
    return <StoryStatePanel key={novelId} novelId={novelId} onNavigateToChapter={onNavigateToChapter} />
}

function setWith(set: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
    if (set.has(id) === present) return set
    const next = new Set(set)
    if (present) next.add(id)
    else next.delete(id)
    return next
}

function StoryStatePanel({ novelId, onNavigateToChapter }: { novelId: string; onNavigateToChapter?: (chapterId: string) => void }) {
    const { t } = useStoryStateText()
    const intervalText = useIntervalText()
    const categoryName = useCategoryName()
    const place = useStoryStatePlace(novelId)
    const snapshot = useStoryStatePanelStore((state) => state.snapshots[novelId] ?? null)
    const storeUpdatePlace = useStoryStatePanelStore((state) => state.updatePlace)
    const storeSetSnapshot = useStoryStatePanelStore((state) => state.setSnapshot)

    // Each load is an attempt; `settled` is the last one that came back, and whether it failed.
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ attempt: number; failed: boolean } | null>(null)
    const loading = settled?.attempt !== attempt
    const failed = settled?.failed === true

    const search = useSearchQuery('', 150)
    const searchInputRef = useRef<HTMLInputElement>(null)
    // The fact the delete dialog asks about; it stays while the dialog closes, so its words do not vanish first.
    const [deleteTarget, setDeleteTarget] = useState<{ id: string; text: string; open: boolean } | null>(null)
    const [deleting, setDeleting] = useState<ReadonlySet<string>>(() => new Set())
    const [deleteFailed, setDeleteFailed] = useState<ReadonlySet<string>>(() => new Set())
    const revealRef = useRef<string | null>(null)
    // Set while this tab announces its own change, so it does not reload for it a second time.
    const announcingRef = useRef(false)
    const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const reload = useCallback(() => setAttempt((value) => value + 1), [])

    useEffect(() => {
        let cancelled = false
        storyStateApi.snapshot(novelId).then(
            (loaded) => {
                if (cancelled) return
                storeSetSnapshot(novelId, loaded)
                setSettled({ attempt, failed: false })
            },
            (error: unknown) => {
                if (cancelled) return
                console.error('Failed to load Story State:', error)
                setSettled({ attempt, failed: true })
            }
        )
        return () => {
            cancelled = true
        }
    }, [novelId, attempt, storeSetSnapshot])

    // The middle view's edits, and anything the Agent writes, show here without a click on refresh.
    useEffect(() => {
        const scheduleReload = () => {
            if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
            reloadTimerRef.current = setTimeout(() => {
                reloadTimerRef.current = null
                reload()
            }, RELOAD_DELAY_MS)
        }
        const stopListening = onStoryStateChange(novelId, () => {
            if (!announcingRef.current) scheduleReload()
        })
        const onAgentWrite = (event: Event) => {
            if ((event as CustomEvent<NovelRefreshRequestedEventDetail>).detail?.novelId === novelId) scheduleReload()
        }
        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, onAgentWrite)
        return () => {
            stopListening()
            window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, onAgentWrite)
            if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
            reloadTimerRef.current = null
        }
    }, [novelId, reload])

    const index = useMemo(() => (snapshot ? indexStoryState(snapshot) : null), [snapshot])

    const updatePlace = useCallback(
        (patch: Partial<StoryStatePanelPlace>) => storeUpdatePlace(novelId, patch),
        [novelId, storeUpdatePlace]
    )

    /** Applies a change to the snapshot on screen; the reload that follows brings the server's version. */
    const patchSnapshot = useCallback((change: (current: StoryStateSnapshot) => StoryStateSnapshot) => {
        const current = useStoryStatePanelStore.getState().snapshots[novelId]
        if (current) storeSetSnapshot(novelId, change(current))
    }, [novelId, storeSetSnapshot])

    const announce = useCallback(() => {
        announcingRef.current = true
        try {
            announceStoryStateChange(novelId)
        } finally {
            announcingRef.current = false
        }
    }, [novelId])

    const confirmDelete = async () => {
        if (!deleteTarget?.open) return
        const factId = deleteTarget.id
        setDeleteTarget({ ...deleteTarget, open: false })
        setDeleting((set) => setWith(set, factId, true))
        setDeleteFailed((set) => setWith(set, factId, false))
        try {
            await storyStateApi.deleteFact(novelId, factId)
            patchSnapshot((current) => ({ ...current, facts: current.facts.filter((fact) => fact.id !== factId) }))
            if (useStoryStatePanelStore.getState().places[novelId]?.openFactId === factId) updatePlace({ openFactId: null })
            announce()
            reload()
        } catch (error) {
            console.error('Failed to delete the fact:', error)
            setDeleteFailed((set) => setWith(set, factId, true))
        } finally {
            setDeleting((set) => setWith(set, factId, false))
        }
    }

    const actions: StoryStatePanelActions | null = index && {
        novelId,
        index,
        query: place.view === 'pending' ? '' : normalizeStorySearch(search.query),
        place,
        updatePlace,
        toggleFact: (factId) => updatePlace({ openFactId: place.openFactId === factId ? null : factId }),
        openEntity: (entityId, atMomentId) => {
            revealRef.current = entityId
            search.setValue('')
            updatePlace({
                view: 'entities',
                openEntityId: entityId,
                openFactId: null,
                ...(atMomentId !== undefined ? { atMomentId } : {}),
            })
        },
        takeReveal: (entityId) => {
            if (revealRef.current !== entityId) return false
            revealRef.current = null
            return true
        },
        showPending: () => updatePlace({ view: 'pending' }),
        navigateToChapter: onNavigateToChapter ?? null,
        saveFactText: async (factId, factText) => {
            try {
                const { fact } = await storyStateApi.editFact(novelId, factId, { factText })
                patchSnapshot((current) => ({ ...current, facts: current.facts.map((item) => (item.id === fact.id ? fact : item)) }))
                announce()
                reload()
                return true
            } catch (error) {
                console.error('Failed to save the fact:', error)
                return false
            }
        },
        requestDelete: (factId) => {
            const entry = index.entryById.get(factId)
            if (entry) setDeleteTarget({ id: factId, text: entry.fact.factText, open: true })
        },
        deleting,
        deleteFailed,
        handToAgent: (factId) => {
            const entry = index.entryById.get(factId)
            if (!entry) return
            const intro = t('fact.quoteIntro', { subject: entry.subject?.name ?? '', id: factId })
            const when = t('fact.quoteWhen', {
                category: categoryName(entry.fact.category),
                interval: intervalText(storyFactInterval(entry)),
            })
            useInfoPanelStore.getState().insertIntoAgentComposer(novelId, buildMaterialQuote(intro, `${entry.fact.factText}\n${when}`))
        },
        askAgent: (skillName, request) => {
            // The author's skills are read at the moment of asking, so a skill installed a minute ago counts.
            skillApi.list().then(
                ({ skills }) => useInfoPanelStore.getState().insertIntoAgentComposer(novelId, storyAgentRequest(skills, skillName, request)),
                (error: unknown) => {
                    console.error('Failed to list skills:', error)
                    useInfoPanelStore.getState().insertIntoAgentComposer(novelId, storyAgentRequest(null, skillName, request))
                }
            )
        },
        reload,
    }

    const badge = snapshot ? storyPendingBadge(snapshot.pending) : 0
    const ledgerEmpty = Boolean(snapshot && snapshot.entities.length === 0 && snapshot.moments.length === 0 && snapshot.facts.length === 0)

    let content
    if (!actions) {
        content = failed && !loading ? (
            <PanelEmpty
                description={<span className="text-destructive">{t('loadError')}</span>}
                action={<Button type="button" variant="outline" size="sm" onClick={reload}>{t('retry')}</Button>}
            />
        ) : (
            <StoryStateSkeleton label={t('loading')} />
        )
    } else if (ledgerEmpty && place.view !== 'pending') {
        content = (
            <PanelEmpty
                icon={<Waypoints />}
                title={t('empty.title')}
                description={t('empty.description')}
                action={actions.index.snapshot.pending.chapters.withSummary > 0 ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1"
                        onClick={() => actions.askAgent(STORY_BACKFILL_SKILL, t('pending.requests.backfill'))}
                    >
                        <Bot className="size-3.5" />
                        {t('empty.backfill')}
                    </Button>
                ) : undefined}
            />
        )
    } else {
        content = (
            <div key={place.view} className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
                {place.view === 'entities' ? (
                    <StoryStateEntitiesView />
                ) : place.view === 'timeline' ? (
                    <StoryStateTimelineView />
                ) : (
                    <StoryStatePendingView />
                )}
            </div>
        )
    }

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-2">
                <div className="flex items-center gap-1">
                    <ViewSwitch view={place.view} badge={badge} onChange={(view) => updatePlace({ view })} />
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        onClick={reload}
                        disabled={loading}
                        title={t('refresh')}
                        aria-label={t('refresh')}
                    >
                        <RefreshCw className={cn('size-4', loading && snapshot && 'animate-spin motion-reduce:animate-none')} />
                    </Button>
                </div>
                {place.view !== 'pending' && (
                    <div className="relative mt-2">
                        <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            ref={searchInputRef}
                            {...search.inputProps}
                            placeholder={t('searchPlaceholder')}
                            aria-label={t('searchPlaceholder')}
                            className={cn('h-8 pl-8 text-sm', search.value && 'pr-8')}
                            onKeyDown={(event) => {
                                if (event.key === 'Escape' && search.value && !event.nativeEvent.isComposing) {
                                    event.preventDefault()
                                    search.setValue('')
                                }
                            }}
                        />
                        {search.value && (
                            <button
                                type="button"
                                className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                title={t('clearSearch')}
                                aria-label={t('clearSearch')}
                                onClick={() => {
                                    search.setValue('')
                                    searchInputRef.current?.focus()
                                }}
                            >
                                <X className="size-3.5" />
                            </button>
                        )}
                    </div>
                )}
            </div>

            {snapshot && failed && !loading && (
                <div role="alert" className="flex items-center gap-2 border-b bg-destructive/[0.06] px-3 py-1.5 text-xs text-destructive">
                    <span className="min-w-0 flex-1">{t('reloadError')}</span>
                    <button
                        type="button"
                        onClick={reload}
                        className="shrink-0 rounded-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                        {t('retry')}
                    </button>
                </div>
            )}

            <PanelScroll>
                {actions ? <StoryStatePanelProvider value={actions}>{content}</StoryStatePanelProvider> : content}
            </PanelScroll>

            <AlertDialog open={deleteTarget?.open === true} onOpenChange={(open) => !open && deleteTarget && setDeleteTarget({ ...deleteTarget, open: false })}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('fact.deleteTitle')}</AlertDialogTitle>
                        <AlertDialogDescription className="break-words">
                            {t('fact.deleteDescription', { text: deleteTarget?.text ?? '' })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('fact.deleteCancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => void confirmDelete()}
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                            {t('fact.deleteConfirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}

/**
 * Three views as one segmented control. The light behind the chosen one slides to it; 待处理 carries
 * the number of kinds of problem when there are any.
 */
function ViewSwitch({ view, badge, onChange }: { view: StoryStatePanelView; badge: number; onChange: (view: StoryStatePanelView) => void }) {
    const { t } = useStoryStateText()
    const position = STORY_STATE_PANEL_VIEWS.indexOf(view)
    return (
        <div className="@container min-w-0 flex-1">
            <div role="group" aria-label={t('viewsLabel')} className="relative grid grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5">
                <span
                    aria-hidden="true"
                    className="absolute inset-y-0.5 left-0.5 rounded-md bg-background shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none dark:bg-foreground/[0.14] dark:shadow-none"
                    style={{
                        width: 'calc((100% - 0.5rem) / 3)',
                        transform: `translateX(calc(${position} * (100% + 0.125rem)))`,
                    }}
                />
                {STORY_STATE_PANEL_VIEWS.map((item) => {
                    const Icon = VIEW_ICONS[item]
                    const active = item === view
                    return (
                        <button
                            key={item}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onChange(item)}
                            className={cn(
                                'relative flex h-7 min-w-0 items-center justify-center gap-1 rounded-md px-1 text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
                                active ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            <Icon className="hidden size-3.5 shrink-0 @[19rem]:block" />
                            <span className="truncate">{t(VIEW_LABELS[item])}</span>
                            {item === 'pending' && badge > 0 && (
                                <span
                                    aria-label={t('pendingBadge', { count: badge })}
                                    title={t('pendingBadge', { count: badge })}
                                    className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-amber-500/15 px-1 text-[10px] font-semibold tabular-nums leading-none text-amber-700 dark:text-amber-300"
                                >
                                    {badge}
                                </span>
                            )}
                        </button>
                    )
                })}
            </div>
        </div>
    )
}

const SKELETON_ROWS = [62, 44, 71, 38, 55]

/** The shape of the list of entities while the first snapshot loads. */
function StoryStateSkeleton({ label }: { label: string }) {
    const bar = 'animate-pulse rounded bg-foreground/[0.06] motion-reduce:animate-none'
    return (
        <div role="status" aria-label={label} className="space-y-4 px-2 py-1">
            <span className="sr-only">{label}</span>
            {[0, 1].map((group) => (
                <div key={group} className="space-y-3">
                    <div className={cn(bar, 'h-3 w-14')} />
                    {SKELETON_ROWS.slice(group * 2).map((width, row) => (
                        <div key={row} className="flex items-center gap-2">
                            <div className={cn(bar, 'size-6 rounded-full')} />
                            <div className={cn(bar, 'h-3')} style={{ width: `${width}%` }} />
                        </div>
                    ))}
                </div>
            ))}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground/70">
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
                {label}
            </div>
        </div>
    )
}
