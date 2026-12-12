'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronRight, FileText, PenLine } from 'lucide-react'

import { StoryEntityKindIcon, storyEntityKindTint } from '@/components/editor/story-entity-kind'
import { StoryFactCategoryIcon, storyFactCategoryTint } from '@/components/editor/story-fact-category'
import type { StoryStateChapterRef, StoryStateEntity, StoryStateSource } from '@/lib/story-state-model'
import { cn } from '@/lib/utils'
import type { StoryStatePanelPlace } from './right-panel-story-state-store'
import {
    splitStoryHighlight,
    storyTextMatches,
    type StoryFactEntry,
    type StoryFactInterval,
    type StoryStateIndex,
} from './right-panel-story-state-model'

// The pieces the three views of the Story State tab share: what they can do, and the small marks
// they draw facts, entities and sources with.

export type StoryStatePanelActions = {
    novelId: string
    index: StoryStateIndex
    /** The search, as compared (see `normalizeStorySearch`); empty without one. */
    query: string
    place: StoryStatePanelPlace
    updatePlace: (patch: Partial<StoryStatePanelPlace>) => void
    toggleFact: (factId: string) => void
    /** Shows the entity's card in the list of entities, read at the moment given (or the one already chosen). */
    openEntity: (entityId: string, atMomentId?: string | null) => void
    /** True once for the entity `openEntity` last opened from elsewhere, so its row can scroll into view. */
    takeReveal: (entityId: string) => boolean
    showPending: () => void
    /** Null where the editor offers no way to open a chapter. */
    navigateToChapter: ((chapterId: string) => void) | null
    /** Resolves true once saved. */
    saveFactText: (factId: string, factText: string) => Promise<boolean>
    /** Asks before deleting. */
    requestDelete: (factId: string) => void
    deleting: ReadonlySet<string>
    deleteFailed: ReadonlySet<string>
    handToAgent: (factId: string) => void
    /** Puts a request into the Agent's message box, through the skill when the author has it. */
    askAgent: (skillName: string, request: string) => void
    reload: () => void
}

const StoryStatePanelContext = createContext<StoryStatePanelActions | null>(null)

export function StoryStatePanelProvider({ value, children }: { value: StoryStatePanelActions; children: ReactNode }) {
    return <StoryStatePanelContext.Provider value={value}>{children}</StoryStatePanelContext.Provider>
}

export function useStoryStatePanel(): StoryStatePanelActions {
    const value = useContext(StoryStatePanelContext)
    if (!value) throw new Error('useStoryStatePanel needs a StoryStatePanelProvider')
    return value
}

/** `t` reads this tab's own messages, `ts` the names Story State uses everywhere (kinds, categories …). */
export function useStoryStateText() {
    const t = useTranslations('editor.infoPanel.storyState')
    const ts = useTranslations('editor.storyState')
    return { t, ts }
}

export function useIntervalText() {
    const ts = useTranslations('editor.storyState')
    return (interval: StoryFactInterval) => {
        switch (interval.kind) {
            case 'since': return ts('interval.since', { from: interval.from })
            case 'between': return ts('interval.between', { from: interval.from, to: interval.to })
            case 'until': return ts('interval.until', { to: interval.to })
            case 'always': return ts('interval.always')
            case 'at': return ts('interval.at', { at: interval.at })
            case 'atUnknown': return ts('interval.atUnknown')
        }
    }
}

/** A category's small tinted square. Decorative where its name is written beside it. */
export function CategoryMark({ category, size = 'md', label }: { category: string; size?: 'sm' | 'md'; label?: string }) {
    return (
        <span
            role={label ? 'img' : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
            title={label}
            className={cn(
                'inline-flex shrink-0 items-center justify-center',
                size === 'sm' ? 'size-4 rounded-[5px] [&_svg]:size-2.5' : 'size-5 rounded-md [&_svg]:size-3',
                storyFactCategoryTint(category)
            )}
        >
            <StoryFactCategoryIcon category={category} />
        </span>
    )
}

/** An entity kind's small tinted circle, named for screen readers and on hover. */
export function KindMark({ kind, size = 'md' }: { kind: string; size?: 'sm' | 'md' }) {
    const { ts } = useStoryStateText()
    const label = ts.has(`kinds.${kind}`) ? ts(`kinds.${kind}`) : ts('kinds.OTHER')
    return (
        <span
            role="img"
            aria-label={label}
            title={label}
            className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-full',
                size === 'sm' ? 'size-4 [&_svg]:size-2.5' : 'size-6 [&_svg]:size-3.5',
                storyEntityKindTint(kind)
            )}
        >
            <StoryEntityKindIcon kind={kind} />
        </span>
    )
}

/** The text with the search's matches marked, as the materials search marks them. */
export function Highlight({ text }: { text: string }) {
    const { query } = useStoryStatePanel()
    if (!query) return <>{text}</>
    return (
        <>
            {splitStoryHighlight(text, query).map((part, index) =>
                part.match ? (
                    <mark key={index} className="rounded-sm bg-yellow-300/60 text-foreground dark:bg-yellow-500/40">{part.text}</mark>
                ) : (
                    <span key={index}>{part.text}</span>
                )
            )}
        </>
    )
}

/** A label that folds what follows it: 经历, 已结束的状态, a group of the timeline. */
export function FoldButton({
    open,
    onToggle,
    icon,
    children,
    className,
}: {
    open: boolean
    onToggle: () => void
    icon?: ReactNode
    children: ReactNode
    className?: string
}) {
    return (
        <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className={cn(
                'group/fold flex h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50',
                className
            )}
        >
            <ChevronRight
                className={cn(
                    'size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none',
                    open && 'rotate-90'
                )}
            />
            {icon}
            <span className="min-w-0 flex-1 truncate">{children}</span>
        </button>
    )
}

/** A quiet link under a list that shows the rest of it, or folds it back. */
export function ShowMoreButton({ hidden, open, onToggle }: { hidden: number; open: boolean; onToggle: () => void }) {
    const { t } = useStoryStateText()
    return (
        <button
            type="button"
            onClick={onToggle}
            className="rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
            {open ? t('card.showLess') : t('card.showMore', { count: hidden })}
        </button>
    )
}

/**
 * Shows the first `limit` items and the rest behind "还有 N 条" (never for a single one). The rest opens
 * by itself while it holds the open fact or a search match.
 */
export function useFold<T extends { entry: StoryFactEntry }>(items: T[], limit: number) {
    const { place, query } = useStoryStatePanel()
    const [expanded, setExpanded] = useState(false)
    const hidden = items.length > limit + 1 ? items.slice(limit) : []
    const forced = hidden.some((item) => item.entry.fact.id === place.openFactId || storyTextMatches(item.entry.fact.factText, query))
    return {
        shown: expanded || forced || hidden.length === 0 ? items : items.slice(0, limit),
        more: hidden.length > 0 && !forced
            ? <ShowMoreButton hidden={hidden.length} open={expanded} onToggle={() => setExpanded((value) => !value)} />
            : null,
    }
}

/** A small status pill: amber for something to check, red for something lost. */
export function StatusMark({ tone, children }: { tone: 'warning' | 'danger'; children: ReactNode }) {
    return (
        <span
            className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] leading-[18px]',
                tone === 'warning'
                    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                    : 'bg-destructive/10 text-destructive'
            )}
        >
            <span aria-hidden="true" className={cn('size-1.5 rounded-full', tone === 'warning' ? 'bg-amber-500' : 'bg-destructive')} />
            {children}
        </span>
    )
}

const CHIP_LINK =
    'inline-flex h-6 max-w-full items-center gap-1 rounded-md bg-foreground/[0.05] px-1.5 text-xs text-foreground/90 outline-none ring-1 ring-inset ring-foreground/[0.06] transition-colors focus-visible:ring-2 focus-visible:ring-ring/50'

/** A chapter, 「第 12 章 · 标题」, which opens it. `note` follows in a quieter tone: 摘要已清空. */
export function ChapterChip({ chapter, stale, note }: { chapter: StoryStateChapterRef; stale?: boolean; note?: string }) {
    const { ts, t } = useStoryStateText()
    const { navigateToChapter } = useStoryStatePanel()
    const label = ts('source.chapter', { number: chapter.number, title: chapter.title })
    const body = (
        <>
            <FileText className="size-3 shrink-0 text-muted-foreground" />
            <span className="truncate">{label}</span>
            {note && <span className="shrink-0 text-amber-700 dark:text-amber-300">· {note}</span>}
            {stale && !note && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
        </>
    )
    if (!navigateToChapter) return <span className={cn(CHIP_LINK, 'cursor-default')} title={label}>{body}</span>
    return (
        <button
            type="button"
            className={cn(CHIP_LINK, 'hover:bg-foreground/[0.09]')}
            title={t('fact.openChapter', { number: chapter.number })}
            onClick={() => navigateToChapter(chapter.id)}
        >
            {body}
        </button>
    )
}

/** Where a fact was read: a chapter, or the author's word, whose text shows on hover. */
export function SourceChip({ source }: { source: StoryStateSource }) {
    const { ts } = useStoryStateText()
    if (source.chapter) return <ChapterChip chapter={source.chapter} stale={source.syncStatus !== 'fresh'} />
    return (
        <span className={cn(CHIP_LINK, 'cursor-default')} title={source.content}>
            <PenLine className="size-3 shrink-0 text-muted-foreground" />
            <span className="truncate">{ts('source.manual')}</span>
        </span>
    )
}

/** An entity's name that opens its card. */
export function EntityLink({ entity, atMomentId }: { entity: StoryStateEntity; atMomentId?: string | null }) {
    const { t } = useStoryStateText()
    const { openEntity } = useStoryStatePanel()
    return (
        <button
            type="button"
            className={cn(CHIP_LINK, 'hover:bg-foreground/[0.09]')}
            title={t('fact.openEntity', { name: entity.name })}
            onClick={() => openEntity(entity.id, atMomentId)}
        >
            <KindMark kind={entity.kind} size="sm" />
            <span className="truncate">{entity.name}</span>
        </button>
    )
}
