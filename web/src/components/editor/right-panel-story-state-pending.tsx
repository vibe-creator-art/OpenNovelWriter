'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpenCheck, Bot, Check, ChevronRight, FileClock, Loader2, ScanSearch, Tags, Trash2, Unlink, UsersRound } from 'lucide-react'

import { Collapse } from '@/components/editor/agent-motion'
import { PanelRowAction } from '@/components/editor/panel-list'
import { Button } from '@/components/ui/button'
import { retrievalApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { FactLine } from './right-panel-story-state-fact'
import {
    STORY_BACKFILL_SKILL,
    STORY_REPAIR_SKILL,
    isCountedStoryPending,
    storyPendingItems,
    type StoryFactEntry,
    type StoryPendingItem,
} from './right-panel-story-state-model'
import {
    CategoryMark,
    ChapterChip,
    EntityLink,
    useFold,
    useStoryStatePanel,
    useStoryStateText,
} from './right-panel-story-state-parts'
import { useStoryStatePanelStore } from './right-panel-story-state-store'

// 待处理: what needs the author's attention, as a short to-do list. Each item says what is wrong in
// one sentence with its number, offers one clear action, and opens in place to show which chapters,
// facts or names it means.

const bold = (chunks: ReactNode) => <strong className="font-semibold tabular-nums">{chunks}</strong>

export function StoryStatePendingView() {
    const { t } = useStoryStateText()
    const { index, novelId } = useStoryStatePanel()
    const run = useStoryStatePanelStore((state) => state.embeddingRuns[novelId])
    const items = useMemo(() => storyPendingItems(index), [index])

    // A finished run's word is for this visit; a run still going keeps its place for the next one.
    useEffect(() => () => {
        const current = useStoryStatePanelStore.getState().embeddingRuns[novelId]
        if (current && current.status !== 'running') useStoryStatePanelStore.getState().setEmbeddingRun(novelId, undefined)
    }, [novelId])

    const problems = items.filter((item) => isCountedStoryPending(item.kind))
    const suggestions = items.filter((item) => !isCountedStoryPending(item.kind))

    return (
        <div className="space-y-2">
            {/* Once the update leaves nothing to embed, its item is gone: its word stays here. */}
            {run?.status === 'done' && !items.some((item) => item.kind === 'embedding') && (
                <p role="status" className="flex items-center gap-1.5 px-1 text-xs text-ss-starts-text">
                    <Check className="size-3.5 shrink-0" />
                    {t('pending.updated', { count: run.updated })}
                </p>
            )}
            {problems.length === 0 && (
                <div className={cn('flex flex-col items-center gap-2 px-4 text-center', suggestions.length > 0 ? 'py-6' : 'py-10')}>
                    <span className="flex size-10 items-center justify-center rounded-full bg-ss-starts-fill text-ss-starts-text">
                        <Check className="size-5" />
                    </span>
                    <p className="text-xs leading-5 text-muted-foreground">{t('pending.allClear')}</p>
                </div>
            )}
            {items.map((item) => <PendingItem key={item.kind} item={item} />)}
        </div>
    )
}

function PendingItem({ item }: { item: StoryPendingItem }) {
    const { t } = useStoryStateText()
    const { askAgent } = useStoryStatePanel()
    const fix = (request: string) => (
        <AgentButton label={t('pending.fix')} onClick={() => askAgent(STORY_REPAIR_SKILL, request)} />
    )

    switch (item.kind) {
        case 'outdated':
            return (
                <PendingCard
                    icon={<FileClock />}
                    tone="bg-amber-500/10 text-amber-600 dark:text-amber-300"
                    title={t.rich('pending.outdated', { count: item.count, b: bold })}
                    action={fix(t('pending.requests.outdated', { count: item.count }))}
                    details={
                        <div className="flex flex-wrap gap-1">
                            {item.sources.map((source) => source.chapter ? (
                                <ChapterChip
                                    key={source.sourceId}
                                    chapter={source.chapter}
                                    note={source.syncStatus === 'source_empty' ? t('pending.sourceEmpty') : undefined}
                                />
                            ) : (
                                <span key={source.sourceId} className="text-xs text-muted-foreground">{t('pending.unknownChapter')}</span>
                            ))}
                        </div>
                    }
                />
            )
        case 'unsourced':
            return (
                <PendingCard
                    icon={<Unlink />}
                    tone="bg-destructive/10 text-destructive"
                    title={t.rich('pending.unsourced', { count: item.count, b: bold })}
                    action={fix(t('pending.requests.unsourced', { count: item.count }))}
                    details={item.facts.length > 0 ? <UnsourcedFacts facts={item.facts} /> : undefined}
                />
            )
        case 'uncategorized':
            return (
                <PendingCard
                    icon={<Tags />}
                    tone="bg-slate-500/10 text-slate-600 dark:text-slate-300"
                    title={t.rich('pending.uncategorized', { count: item.count, b: bold })}
                    action={fix(t('pending.requests.uncategorized', { count: item.count }))}
                />
            )
        case 'duplicates':
            return (
                <PendingCard
                    icon={<UsersRound />}
                    tone="bg-violet-500/10 text-violet-600 dark:text-violet-300"
                    title={t.rich('pending.duplicates', { count: item.count, b: bold })}
                    action={fix(t('pending.requests.duplicates', { count: item.count }))}
                    details={
                        <div className="space-y-1.5">
                            {item.groups.map((group) => (
                                <div key={group.map((entity) => entity.id).join(':')} className="flex flex-wrap items-center gap-1">
                                    {group.map((entity) => <EntityLink key={entity.id} entity={entity} />)}
                                </div>
                            ))}
                        </div>
                    }
                />
            )
        case 'embedding':
            return <EmbeddingItem count={item.count} failed={item.failed} />
        case 'backfill':
            return (
                <PendingCard
                    quiet
                    icon={<BookOpenCheck />}
                    tone="bg-foreground/[0.06] text-muted-foreground"
                    title={t.rich('pending.backfill', { withSummary: item.withSummary, recorded: item.recorded, b: bold })}
                    action={
                        <AgentButton
                            label={t('pending.backfillAction')}
                            onClick={() => askAgent(STORY_BACKFILL_SKILL, t('pending.requests.backfill'))}
                        />
                    }
                />
            )
    }
}

function AgentButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs" onClick={onClick}>
            <Bot className="size-3.5" />
            {label}
        </Button>
    )
}

function PendingCard({
    icon,
    tone,
    title,
    action,
    details,
    footnote,
    quiet,
}: {
    icon: ReactNode
    /** The icon's soft fill and colour. */
    tone: string
    title: ReactNode
    action: ReactNode
    details?: ReactNode
    footnote?: ReactNode
    /** A suggestion rather than a problem: drawn lighter. */
    quiet?: boolean
}) {
    const { t } = useStoryStateText()
    const [open, setOpen] = useState(false)
    return (
        <section
            className={cn(
                'rounded-lg border px-3 py-2.5 transition-colors',
                quiet ? 'border-dashed bg-transparent' : 'bg-background/70 dark:bg-foreground/[0.025]'
            )}
        >
            <div className="flex gap-2.5">
                <span className={cn('mt-px flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5', tone)}>
                    {icon}
                </span>
                <div className="min-w-0 flex-1">
                    {details ? (
                        <button
                            type="button"
                            aria-expanded={open}
                            title={t('pending.details')}
                            onClick={() => setOpen((value) => !value)}
                            className="-mx-1 flex w-[calc(100%+0.5rem)] items-start gap-1 rounded-md px-1 py-0.5 text-left text-[13px] leading-5 outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                            <span className="min-w-0 flex-1">{title}</span>
                            <ChevronRight
                                className={cn(
                                    'mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none',
                                    open && 'rotate-90'
                                )}
                            />
                        </button>
                    ) : (
                        <p className="py-0.5 text-[13px] leading-5">{title}</p>
                    )}
                    {footnote}
                    <div className="mt-2 flex flex-wrap items-center gap-2">{action}</div>
                    {details && (
                        <Collapse open={open}>
                            <div className="pt-2.5">{details}</div>
                        </Collapse>
                    )}
                </div>
            </div>
        </section>
    )
}

function UnsourcedFacts({ facts }: { facts: StoryFactEntry[] }) {
    const { t } = useStoryStateText()
    const { requestDelete, deleting } = useStoryStatePanel()
    const items = useMemo(() => facts.map((entry) => ({ entry, label: null, phase: 'holds' as const })), [facts])
    const { shown, more } = useFold(items, 6)
    return (
        <div>
            {shown.map((item) => (
                <div key={item.entry.fact.id} className="group/row flex items-start gap-0.5">
                    <div className="min-w-0 flex-1">
                        <FactLine
                            item={item}
                            atMomentId={null}
                            showChange={false}
                            lead={<CategoryMark category={item.entry.fact.category} size="sm" />}
                        />
                    </div>
                    <span className="opacity-0 transition-opacity duration-150 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100">
                        <PanelRowAction
                            danger
                            label={t('fact.delete')}
                            disabled={deleting.has(item.entry.fact.id)}
                            onClick={() => requestDelete(item.entry.fact.id)}
                        >
                            <Trash2 />
                        </PanelRowAction>
                    </span>
                </div>
            ))}
            {more && <div className="-ml-1.5">{more}</div>}
        </div>
    )
}

function EmbeddingItem({ count, failed }: { count: number; failed: number }) {
    const { t } = useStoryStateText()
    const { novelId, reload } = useStoryStatePanel()
    const run = useStoryStatePanelStore((state) => state.embeddingRuns[novelId])
    const setRun = useStoryStatePanelStore((state) => state.setEmbeddingRun)
    const running = run?.status === 'running'

    const start = async () => {
        setRun(novelId, { status: 'running' })
        try {
            const result = await retrievalApi.updateEmbeddings(novelId)
            setRun(novelId, { status: 'done', updated: result.updated })
            reload()
        } catch (error) {
            console.error('Failed to update embeddings:', error)
            setRun(novelId, { status: 'failed', detail: error instanceof Error ? error.message : '' })
        }
    }

    return (
        <PendingCard
            icon={<ScanSearch />}
            tone="bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
            title={t.rich('pending.embedding', { count, b: bold })}
            footnote={
                <>
                    {failed > 0 && !running && (
                        <p className="text-[11px] leading-4 text-muted-foreground">{t('pending.embeddingFailed', { count: failed })}</p>
                    )}
                    {run?.status === 'done' && (
                        <p role="status" className="text-[11px] leading-4 text-ss-starts-text">{t('pending.updated', { count: run.updated })}</p>
                    )}
                    {run?.status === 'failed' && (
                        <p role="alert" className="text-[11px] leading-4 text-destructive">
                            {t('pending.updateError')}
                            {run.detail && <span className="mt-0.5 block break-words text-muted-foreground">{run.detail}</span>}
                        </p>
                    )}
                </>
            }
            action={
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 px-2.5 text-xs" disabled={running} onClick={() => void start()}>
                    {running && <Loader2 className="size-3.5 animate-spin" />}
                    {running ? t('pending.updating') : t('pending.update')}
                </Button>
            }
        />
    )
}
