'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowRight, Bot, Check, Copy, Loader2, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'

import { Collapse } from '@/components/editor/agent-motion'
import { storyFactCategoryColor } from '@/components/editor/story-fact-category'
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
    STORY_SHORT_VALUE_LENGTH,
    storyFactInterval,
    type StoryCardItem,
    type StoryFactEntry,
} from './right-panel-story-state-model'
import {
    CategoryMark,
    EntityLink,
    Highlight,
    SourceChip,
    StatusMark,
    useIntervalText,
    useStoryStatePanel,
    useStoryStateText,
} from './right-panel-story-state-parts'

// A fact wherever the tab shows one: as a chip or a line, and opened in place with its sentence, when
// it holds, where it was read and what can be done with it.

/** The name of a fact's category, never its code. */
export function useCategoryName() {
    const { ts } = useStoryStateText()
    return (category: string) => (ts.has(`categories.${category}`) ? ts(`categories.${category}`) : ts('categories.OTHER'))
}

/** A dot at the start of a fact that starts, ends or happens at the moment looked at. */
function ChangeDot({ phase }: { phase: StoryCardItem['phase'] }) {
    const { t } = useStoryStateText()
    if (phase !== 'starts' && phase !== 'ends' && phase !== 'happens') return null
    const label = t(phase === 'starts' ? 'card.startsHere' : phase === 'ends' ? 'card.endsHere' : 'card.happensHere')
    return (
        <span
            role="img"
            aria-label={label}
            title={label}
            className={cn(
                'size-1.5 shrink-0 rounded-full',
                phase === 'starts' ? 'bg-ss-starts' : phase === 'ends' ? 'bg-ss-ends' : 'bg-foreground/50'
            )}
        />
    )
}

function StaleDot() {
    const { ts } = useStoryStateText()
    return (
        <span
            role="img"
            aria-label={ts('marks.stale')}
            title={ts('marks.stale')}
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
        />
    )
}

/** A name or a short value, for rows that read as a set: 持有, 能力, 关系 … */
export function FactChip({ item, atMomentId }: { item: StoryCardItem; atMomentId: string | null }) {
    const { place, toggleFact } = useStoryStatePanel()
    const open = place.openFactId === item.entry.fact.id
    const label = item.label
    if (!label) return null
    return (
        <button
            type="button"
            aria-expanded={open}
            title={item.entry.fact.factText}
            onClick={() => toggleFact(item.entry.fact.id)}
            className={cn(
                'inline-flex h-6 max-w-full items-center gap-1 rounded-md px-2 text-[13px] outline-none ring-1 ring-inset transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none',
                open
                    ? 'bg-foreground/[0.1] ring-foreground/20'
                    : 'bg-foreground/[0.045] ring-foreground/[0.06] hover:bg-foreground/[0.08]',
                atMomentId !== null && item.phase === 'starts' && 'ring-ss-starts-border'
            )}
        >
            {atMomentId !== null && <ChangeDot phase={item.phase} />}
            {label.name && <span className="truncate"><Highlight text={label.name} /></span>}
            {label.name && label.value && <span aria-hidden="true" className="text-muted-foreground/60">·</span>}
            {label.value && (
                <span className={cn('truncate', label.name && 'text-muted-foreground')}>
                    <Highlight text={label.value} />
                </span>
            )}
            {item.entry.stale && <StaleDot />}
        </button>
    )
}

/**
 * A fact on a line of its own: its name or short value when it has one and the row reads that way,
 * its sentence otherwise. `lead` goes before the text (a category mark where the row does not say it).
 */
export function FactLine({
    item,
    atMomentId,
    lead,
    note,
    emphasis,
    showChange = true,
}: {
    item: Pick<StoryCardItem, 'entry' | 'label' | 'phase'>
    /** The moment the line is read at, null for now; entity links in its detail keep it. */
    atMomentId: string | null
    lead?: ReactNode
    /** A quieter line under the text: since when, the moment it happened. */
    note?: ReactNode
    /** For a name that answers the row's question by itself (在哪). */
    emphasis?: boolean
    /** Marks a fact that starts, ends or happens at the moment read at. Off where the list marks that itself. */
    showChange?: boolean
}) {
    const { place, toggleFact } = useStoryStatePanel()
    const { entry, label } = item
    const open = place.openFactId === entry.fact.id
    const marksChange = showChange && atMomentId !== null && (item.phase === 'starts' || item.phase === 'ends' || item.phase === 'happens')
    return (
        <div>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleFact(entry.fact.id)}
                className={cn(
                    '-mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-1.5 rounded-md px-1.5 py-0.5 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none',
                    open ? 'bg-foreground/[0.07]' : 'hover:bg-foreground/[0.045]'
                )}
            >
                {(lead || marksChange) && (
                    <span className="flex h-5 shrink-0 items-center gap-1.5">
                        {marksChange && <ChangeDot phase={item.phase} />}
                        {lead}
                    </span>
                )}
                <span className="min-w-0 flex-1">
                    {label ? (
                        <span className={cn('block break-words text-[13px] leading-5', emphasis && 'font-medium')}>
                            {label.name && <Highlight text={label.name} />}
                            {label.name && label.value && <span className="text-muted-foreground"> · </span>}
                            {label.value && <span className={cn(label.name && 'font-normal text-muted-foreground')}><Highlight text={label.value} /></span>}
                        </span>
                    ) : (
                        <span className={cn('block break-words text-[13px] leading-5', !open && 'line-clamp-2')}>
                            <Highlight text={entry.fact.factText} />
                        </span>
                    )}
                    {note && <span className="mt-px block truncate text-[11px] leading-4 text-muted-foreground">{note}</span>}
                </span>
                {entry.stale && <span className="flex h-5 shrink-0 items-center"><StaleDot /></span>}
            </button>
            <FactDetailSlot entry={entry} atMomentId={atMomentId} />
        </div>
    )
}

/** The open detail of a fact, when it is the one open; opens and closes by height. */
export function FactDetailSlot({ entry, atMomentId }: { entry: StoryFactEntry; atMomentId: string | null }) {
    const { place } = useStoryStatePanel()
    return (
        <Collapse open={place.openFactId === entry.fact.id}>
            <FactDetail entry={entry} atMomentId={atMomentId} />
        </Collapse>
    )
}

function DetailAction({
    icon,
    label,
    onClick,
    danger,
    disabled,
}: {
    icon: ReactNode
    label: string
    onClick: () => void
    danger?: boolean
    disabled?: boolean
}) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5',
                danger ? 'hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-foreground/[0.07] hover:text-foreground'
            )}
        >
            {icon}
            <span className="hidden @[16rem]/fact:inline">{label}</span>
        </button>
    )
}

export function FactDetail({ entry, atMomentId }: { entry: StoryFactEntry; atMomentId: string | null }) {
    const { t, ts } = useStoryStateText()
    const intervalText = useIntervalText()
    const categoryName = useCategoryName()
    const panel = useStoryStatePanel()
    const fact = entry.fact

    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState(fact.factText)
    const [saving, setSaving] = useState(false)
    const [saveFailed, setSaveFailed] = useState(false)
    const [copied, setCopied] = useState(false)
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    const deleting = panel.deleting.has(fact.id)
    const deleteFailed = panel.deleteFailed.has(fact.id)
    const busy = saving || deleting

    useEffect(() => {
        if (!copied) return
        const timer = window.setTimeout(() => setCopied(false), 1500)
        return () => window.clearTimeout(timer)
    }, [copied])

    useEffect(() => {
        if (!editing) return
        const textarea = textareaRef.current
        if (!textarea) return
        textarea.focus()
        textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    }, [editing])

    const startEditing = () => {
        setDraft(fact.factText)
        setSaveFailed(false)
        setEditing(true)
    }

    const save = async () => {
        const text = draft.trim()
        if (!text || saving) return
        if (text === fact.factText) {
            setEditing(false)
            return
        }
        setSaving(true)
        setSaveFailed(false)
        const saved = await panel.saveFactText(fact.id, text)
        setSaving(false)
        if (saved) setEditing(false)
        else setSaveFailed(true)
    }

    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            void save()
        } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            if (!saving) setEditing(false)
        }
    }

    const value = fact.objectValue?.trim() ?? ''

    return (
        <div
            className={cn(
                '@container/fact relative mb-1.5 mt-1 rounded-md bg-foreground/[0.035] py-2 pl-3 pr-2 text-left transition-opacity duration-200',
                deleting && 'opacity-60'
            )}
            aria-busy={busy}
        >
            <span
                aria-hidden="true"
                className="absolute inset-y-2 left-0 w-[3px] rounded-full opacity-70"
                style={{ backgroundColor: storyFactCategoryColor(fact.category) }}
            />

            {editing ? (
                <div>
                    <AutoResizeTextarea
                        ref={textareaRef}
                        value={draft}
                        disabled={saving}
                        aria-label={t('fact.editLabel')}
                        aria-invalid={saveFailed || undefined}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={handleKeyDown}
                        rows={1}
                        className="min-h-0 bg-background px-2 py-1.5 text-[13px] leading-relaxed md:text-[13px] dark:bg-background"
                    />
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Button
                            type="button"
                            size="sm"
                            className="h-7 gap-1 px-2.5 text-xs"
                            disabled={saving || !draft.trim()}
                            onClick={() => void save()}
                        >
                            {saving && <Loader2 className="size-3.5 animate-spin" />}
                            {saving ? t('fact.saving') : t('fact.save')}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2.5 text-xs"
                            disabled={saving}
                            onClick={() => setEditing(false)}
                        >
                            {t('fact.cancel')}
                        </Button>
                        <span className="hidden text-[11px] text-muted-foreground/80 @[16rem]/fact:inline [@media(pointer:coarse)]:hidden">
                            {t('fact.editHint')}
                        </span>
                    </div>
                    {saveFailed && <p role="alert" className="mt-1.5 text-xs leading-5 text-destructive">{t('fact.saveError')}</p>}
                </div>
            ) : (
                <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
                    <Highlight text={fact.factText} />
                </p>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
                <CategoryMark category={fact.category} size="sm" />
                <span>{categoryName(fact.category)}</span>
                <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                <span>{intervalText(storyFactInterval(entry))}</span>
            </div>

            {entry.subject && (
                <div className="mt-2 flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-[11px] text-muted-foreground">{t('fact.about')}</span>
                    <EntityLink entity={entry.subject} atMomentId={atMomentId} />
                    {entry.object && (
                        <>
                            <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground/70" />
                            <EntityLink entity={entry.object} atMomentId={atMomentId} />
                        </>
                    )}
                    {value && value.length <= STORY_SHORT_VALUE_LENGTH && (
                        <span className="min-w-0 truncate text-xs text-muted-foreground" title={value}>{value}</span>
                    )}
                </div>
            )}

            <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span className="mr-0.5 text-[11px] text-muted-foreground">{t('fact.sources')}</span>
                {entry.sources.map((source) => <SourceChip key={source.id} source={source} />)}
                {!entry.sourced && <StatusMark tone="danger">{ts('marks.unsourced')}</StatusMark>}
                {entry.stale && <StatusMark tone="warning">{ts('marks.stale')}</StatusMark>}
            </div>

            {!editing && (
                <div className="-ml-1.5 mt-2 flex items-center gap-0.5">
                    <DetailAction icon={<Pencil />} label={t('fact.edit')} onClick={startEditing} disabled={busy} />
                    <DetailAction icon={<Trash2 />} label={t('fact.delete')} onClick={() => panel.requestDelete(fact.id)} danger disabled={busy} />
                    <DetailAction icon={<Bot />} label={t('fact.toAgent')} onClick={() => panel.handToAgent(fact.id)} disabled={deleting} />
                    <span className="min-w-0 flex-1" />
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                title={copied ? t('fact.copied') : t('fact.more')}
                                aria-label={copied ? t('fact.copied') : t('fact.more')}
                                className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-foreground/[0.07] data-[state=open]:text-foreground"
                            >
                                {copied ? <Check className="size-3.5 text-ss-starts-text" /> : <MoreHorizontal className="size-3.5" />}
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" collisionPadding={8}>
                            <DropdownMenuItem
                                onSelect={() => {
                                    void navigator.clipboard.writeText(fact.id).then(() => setCopied(true)).catch(() => undefined)
                                }}
                            >
                                <Copy />
                                {t('fact.copyId')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            )}

            {deleting && (
                <div role="status" className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    {t('fact.deleting')}
                </div>
            )}
            {deleteFailed && !deleting && <p role="alert" className="mt-1 text-xs leading-5 text-destructive">{t('fact.deleteError')}</p>}
        </div>
    )
}
