'use client'

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode, SyntheticEvent, TouchEvent as ReactTouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import {
    closestCenter,
    defaultDropAnimationSideEffects,
    DndContext,
    DragOverlay,
    KeyboardSensor,
    MeasuringStrategy,
    MouseSensor,
    TouchSensor,
    useDroppable,
    useSensor,
    useSensors,
    type ClientRect,
    type CollisionDetection,
    type DragEndEvent,
    type DragOverEvent,
    type DragStartEvent,
    type DropAnimation,
    type DroppableContainer,
    type MouseSensorOptions,
    type TouchSensorOptions,
} from '@dnd-kit/core'
import {
    arrayMove,
    rectSortingStrategy,
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ChevronRight, Edit3, GripVertical, MoreVertical, Plus, Tag, Trash2, X } from 'lucide-react'
import { chapterApi, type Chapter, type NovelLabel } from '@/lib/api'
import type { ChapterPatch } from '@/components/editor/chapter-editor'
import { getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import {
    buildTermMentionMatcher,
    findMentionedTermIds,
    type TermMentionMatcher,
} from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { htmlToText } from '@/lib/html-to-text'
import { cn } from '@/lib/utils'
import { canDeleteActDirectly, canDeleteChapterDirectly } from '@/lib/manuscript-delete-rules'

export type WriteNavTarget =
    | { kind: 'act'; actNumber: number }
    | { kind: 'chapter'; chapterId: string }
    /** A continuation panel in a chapter's text. */
    | { kind: 'continuation'; chapterId: string; panelId: string }
    /** Agent edits of a chapter to look at: shown among the text around them, at the first of them still marked. */
    | { kind: 'edits'; chapterId: string; editIds: string[] }

interface PlanViewProps {
    novelId?: string
    chapters: Chapter[]
    actsFromDb: { number: number; title: string | null }[]
    labels: NovelLabel[]
    emptyActs: Set<number>
    onReorderActs: (activeActNumber: number, overActNumber: number) => Promise<boolean>
    onReorderChapters: (updates: { id: string; order: number; actNumber: number }[]) => Promise<void>
    onCreateChapter: (actNumber: number) => void
    onCreateAct: () => void
    onDeleteChapter: (chapter: Chapter) => void
    onDeleteAct: (actNumber: number) => void
    getActDisplayTitle: (actNumber: number) => string
    onChapterChange: (chapterId: string, patch: ChapterPatch) => void
    onManageLabels: () => void
    onNavigateToWrite: (target: WriteNavTarget) => void
}

// Chapter ids of each act, in the order they are shown.
type ActOrder = Record<number, string[]>

type DragData = { type: 'act' | 'grid' | 'chapter'; actNumber: number }

type DragState =
    | { kind: 'act'; actNumber: number }
    | { kind: 'chapter'; chapterId: string; order: ActOrder; overId: string | null }

const dragDataOf = (item: { data: { current?: unknown } } | null | undefined) =>
    item?.data.current as DragData | undefined

const findAct = (order: ActOrder, chapterId: string) => {
    for (const [actNumber, ids] of Object.entries(order)) {
        if (ids.includes(chapterId)) return Number(actNumber)
    }
    return null
}

const SORT_TRANSITION = { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

const DROP_ANIMATION: DropAnimation = {
    duration: 260,
    easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    sideEffects: defaultDropAnimationSideEffects({
        className: { active: 'onw-plan-settling', dragOverlay: 'onw-plan-settling' },
    }),
}

// Acts change height as chapters move between them, so their rects have to be read while dragging.
const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } }

const NO_DRAG_SELECTOR = 'button, a, input, textarea, select'

// A press starts a drag only on the handle itself: not on a control inside it, and not in a
// menu it opened (menus are portalled out of the handle but still bubble to it through React).
function pressIsOnHandle(event: SyntheticEvent) {
    const handle = event.currentTarget
    const target = event.nativeEvent.target
    if (!(target instanceof Element) || !handle.contains(target)) return false
    for (let el: Element | null = target; el && el !== handle; el = el.parentElement) {
        if (el.matches(NO_DRAG_SELECTOR)) return false
    }
    return true
}

class HandleMouseSensor extends MouseSensor {
    static activators = [
        {
            eventName: 'onMouseDown' as const,
            handler: (event: ReactMouseEvent, { onActivation }: MouseSensorOptions) => {
                if (event.button !== 0 || !pressIsOnHandle(event)) return false
                onActivation?.({ event: event.nativeEvent })
                return true
            },
        },
    ]
}

class HandleTouchSensor extends TouchSensor {
    static activators = [
        {
            eventName: 'onTouchStart' as const,
            handler: (event: ReactTouchEvent, { onActivation }: TouchSensorOptions) => {
                if (event.touches.length > 1 || !pressIsOnHandle(event)) return false
                onActivation?.({ event: event.nativeEvent })
                return true
            },
        },
    ]
}

// The dragged thing is always over something: the act its centre is in (or nearest to), and for
// a chapter the nearest card inside that act. Gaps between cards and acts are never a dead zone.
const collisionDetection: CollisionDetection = (args) => {
    const { active, collisionRect, droppableContainers, droppableRects } = args
    const centerY = collisionRect.top + collisionRect.height / 2
    const ofType = (type: DragData['type']) => droppableContainers.filter((c) => dragDataOf(c)?.type === type)
    const hit = (container: DroppableContainer) => [
        { id: container.id, data: { droppableContainer: container, value: 0 } },
    ]

    let act: DroppableContainer | null = null
    let nearest = Infinity
    for (const container of ofType('act')) {
        const rect = droppableRects.get(container.id)
        if (!rect) continue
        const distance = Math.max(rect.top - centerY, 0, centerY - rect.bottom)
        if (distance < nearest) {
            act = container
            nearest = distance
        }
    }
    if (!act) return []
    if (dragDataOf(active)?.type === 'act') return hit(act)

    const actNumber = dragDataOf(act)?.actNumber
    // A collapsed act has no grid: the act itself takes the chapter.
    const grid = ofType('grid').find((c) => dragDataOf(c)?.actNumber === actNumber)
    if (!grid) return hit(act)
    const cards = ofType('chapter').filter((c) => dragDataOf(c)?.actNumber === actNumber)
    return cards.length > 0 ? closestCenter({ ...args, droppableContainers: cards }) : hit(grid)
}

// Whether a card dragged onto `over` belongs after it rather than before it, in reading order.
const landsAfter = (dragged: ClientRect | null, over: ClientRect) => {
    if (!dragged) return false
    const x = dragged.left + dragged.width / 2
    const y = dragged.top + dragged.height / 2
    return y > over.bottom || (y >= over.top && x > over.left + over.width / 2)
}

// How many children of a clipped, wrapping row have wrapped out of sight.
function useClippedChildCount(contentKey: string) {
    const ref = useRef<HTMLDivElement>(null)
    const [clipped, setClipped] = useState(0)

    useLayoutEffect(() => {
        const node = ref.current
        if (!node) return
        // Also reports once on observe(), which covers the first render and every content change.
        const observer = new ResizeObserver(() => {
            let count = 0
            for (const child of node.children) {
                if ((child as HTMLElement).offsetTop >= node.clientHeight) count++
            }
            setClipped(count)
        })
        observer.observe(node)
        return () => observer.disconnect()
    }, [contentKey])

    return [ref, clipped] as const
}

// Controls that stay out of the way until the card or act is pointed at, focused or has a menu open.
const REVEAL =
    'opacity-0 transition-opacity duration-150 has-[:focus-visible]:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100'

const ICON_BUTTON =
    'flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

function Chip({
    text,
    marker,
    removeLabel,
    onRemove,
}: {
    text: string
    marker: ReactNode
    removeLabel: string
    onRemove?: () => void
}) {
    return (
        <span
            className="onw-plan-chip relative inline-flex h-5 max-w-full items-center gap-1.5 text-xs text-muted-foreground"
            title={text}
        >
            {marker}
            <span className="truncate">{text}</span>
            {onRemove && (
                <button
                    type="button"
                    className="onw-plan-chip-remove h-4 w-4 shrink-0 items-center justify-center rounded-full border border-border bg-card shadow-sm hover:text-foreground"
                    aria-label={removeLabel}
                    onClick={onRemove}
                >
                    <X className="h-2.5 w-2.5" />
                </button>
            )}
        </span>
    )
}

interface CardShared {
    labels: NovelLabel[]
    labelsById: Map<string, NovelLabel>
    termEntriesById: Map<string, TermEntry>
    termMatcher: TermMentionMatcher
    onDeleteChapter: (chapter: Chapter) => void
    onChapterChange: (chapterId: string, patch: ChapterPatch) => void
    onManageLabels: () => void
    onNavigateToWrite: (target: WriteNavTarget) => void
}

interface ChapterCardProps extends CardShared {
    chapter: Chapter
    number: number
    // The copy that follows the pointer while dragging: looks the same, does nothing.
    lifted?: boolean
}

const ChapterCard = memo(function ChapterCard({
    chapter,
    number,
    lifted = false,
    labels,
    labelsById,
    termEntriesById,
    termMatcher,
    onDeleteChapter,
    onChapterChange,
    onManageLabels,
    onNavigateToWrite,
}: ChapterCardProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const tLabels = useTranslations('editor.labels')
    const canDeleteDirectly = canDeleteChapterDirectly(chapter)
    const summary = chapter.summary?.trim() ?? ''
    const manualTermIds = chapter.termIds
    const manualTermSet = new Set(manualTermIds)
    const chapterLabelIds = chapter.labelIds
    const [termPickerOpen, setTermPickerOpen] = useState(false)
    const [termQuery, setTermQuery] = useState('')

    const detectedTermIds = useMemo(() => {
        const text = htmlToText(chapter.content ?? '', { paragraphSeparator: '\n' })
        return findMentionedTermIds(`${text}\n${chapter.summary?.trim() ?? ''}`, termMatcher)
    }, [chapter.content, chapter.summary, termMatcher])

    const chapterTerms = [...new Set([...manualTermIds, ...detectedTermIds])]
        .map((termId) => termEntriesById.get(termId))
        .filter((entry): entry is TermEntry => Boolean(entry))
    const chapterLabels = chapterLabelIds
        .map((labelId) => labelsById.get(labelId))
        .filter((label): label is NovelLabel => Boolean(label))
    const chipCount = chapterTerms.length + chapterLabels.length
    const [chipsRef, clippedChips] = useClippedChildCount(
        [...chapterTerms.map((entry) => entry.title), ...chapterLabels.map((label) => label.name)].join('\n')
    )

    // Term picker results (non-archived, filtered by query) — mirrors the writing page.
    const normalizedTermQuery = termQuery.trim().toLocaleLowerCase()
    const termPickerResults = termPickerOpen
        ? [...termEntriesById.values()]
            .filter((entry) => !entry.archived)
            .filter((entry) => !normalizedTermQuery || entry.title.toLocaleLowerCase().includes(normalizedTermQuery))
        : []

    const saveTerms = async (termIds: string[]) => {
        try {
            const updated = await chapterApi.update(chapter.id, { termIds })
            onChapterChange(chapter.id, { termIds: updated.termIds })
        } catch (error) {
            console.error('Failed to save terms:', error)
        }
    }

    const saveLabels = async (labelIds: string[]) => {
        try {
            const updated = await chapterApi.update(chapter.id, { labelIds })
            onChapterChange(chapter.id, { labelIds: updated.labelIds })
        } catch (error) {
            console.error('Failed to save labels:', error)
        }
    }

    const chips = (
        <>
            {chapterTerms.map((entry) => {
                const colorId = getTermEntryColorId(entry.color)
                // Only manually-added terms can be removed; detected ones come from the text.
                const canRemove = manualTermSet.has(entry.id) && !detectedTermIds.has(entry.id)
                return (
                    <Chip
                        key={entry.id}
                        text={entry.title}
                        marker={
                            <span
                                className={cn(
                                    'h-1.5 w-1.5 shrink-0 rounded-full',
                                    colorId === 'black' ? 'bg-muted-foreground/50' : getTermEntryColorClasses(colorId).dot
                                )}
                            />
                        }
                        removeLabel={tCommon('delete')}
                        onRemove={
                            canRemove
                                ? () => void saveTerms(manualTermIds.filter((id) => id !== entry.id))
                                : undefined
                        }
                    />
                )
            })}
            {chapterLabels.map((label) => (
                <Chip
                    key={label.id}
                    text={label.name}
                    marker={<Tag className="h-3 w-3 shrink-0" style={{ color: label.color ?? undefined }} />}
                    removeLabel={tCommon('delete')}
                    onRemove={() => void saveLabels(chapterLabelIds.filter((id) => id !== label.id))}
                />
            ))}
        </>
    )

    const reveal = lifted ? 'invisible' : cn(REVEAL, 'group-hover/card:opacity-100')

    return (
        <div
            className={cn(
                'onw-plan-card group/card flex h-full flex-col rounded-xl border border-border/80 bg-card px-3.5 pb-2.5 pt-3 shadow-[0_1px_2px_rgb(0_0_0/0.05)] transition-[box-shadow,border-color] duration-200',
                lifted ? 'onw-plan-lifted' : 'hover:border-border hover:shadow-[0_8px_20px_-10px_rgb(0_0_0/0.22)]'
            )}
        >
            <div className="flex items-center gap-2">
                <span
                    className="shrink-0 text-xs tabular-nums text-muted-foreground"
                    title={`${t('chapter.label')} ${number}`}
                >
                    {String(number).padStart(2, '0')}
                </span>
                <h3
                    className="onw-plan-title min-w-0 flex-1 truncate text-[15px] font-semibold leading-6 text-foreground"
                    title={chapter.title}
                >
                    {chapter.title}
                </h3>
                <div className={cn('-mr-1.5 flex shrink-0 items-center', reveal)}>
                    <button
                        type="button"
                        className={ICON_BUTTON}
                        title={t('chapter.label')}
                        onClick={() => onNavigateToWrite({ kind: 'chapter', chapterId: chapter.id })}
                    >
                        <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button type="button" className={ICON_BUTTON}>
                                <MoreVertical className="h-3.5 w-3.5" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem
                                variant={canDeleteDirectly ? 'destructive' : 'default'}
                                className={canDeleteDirectly ? 'text-destructive' : 'text-muted-foreground'}
                                disabled={!canDeleteDirectly}
                                onClick={() => {
                                    if (canDeleteDirectly) {
                                        onDeleteChapter(chapter)
                                    }
                                }}
                            >
                                <Trash2 className="h-4 w-4 text-current" />
                                {tCommon('delete')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>

            <div className="mt-1 flex h-6 items-center text-xs tabular-nums text-muted-foreground">
                {(chapter.wordCount || 0).toLocaleString()} {tCommon('words')}
            </div>

            <p
                className={cn(
                    'mt-2 line-clamp-6 h-[126px] text-[13px] leading-[21px]',
                    summary ? 'text-foreground/75' : 'text-muted-foreground/70'
                )}
                title={summary || undefined}
            >
                {summary || t('chapter.addSummary')}
            </p>

            {/* Terms and labels: two rows at most, the rest behind the +N in the footer */}
            {chipCount > 0 && (
                <div
                    ref={chipsRef}
                    className="relative mt-2 flex max-h-11 flex-wrap content-start gap-x-3 gap-y-1 overflow-hidden"
                >
                    {chips}
                </div>
            )}

            <div className="mt-auto flex h-7 items-end gap-3 text-xs text-muted-foreground/80">
                <div className="flex items-center gap-3">
                    {/* Add term */}
                    <DropdownMenu
                        open={termPickerOpen}
                        onOpenChange={(open) => {
                            setTermPickerOpen(open)
                            if (open) setTermQuery('')
                        }}
                    >
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className="flex items-center gap-1 transition-colors hover:text-foreground"
                            >
                                <Plus className="h-3 w-3" />
                                <span>{t('actions.term')}</span>
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-[16rem] p-0">
                            <div className="p-2">
                                <Input
                                    value={termQuery}
                                    onChange={(e) => setTermQuery(e.target.value)}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    placeholder={t('terms.search')}
                                    className="h-8 text-sm"
                                />
                            </div>
                            <DropdownMenuSeparator />
                            {termPickerResults.length === 0 ? (
                                <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                                    {t('terms.emptyAll')}
                                </DropdownMenuItem>
                            ) : (
                                termPickerResults.map((entry) => {
                                    const alreadyAdded = manualTermSet.has(entry.id)
                                    const detected = detectedTermIds.has(entry.id)
                                    const colorId = getTermEntryColorId(entry.color)
                                    const colorClasses = getTermEntryColorClasses(colorId)
                                    const hasCustomColor = colorId !== 'black'
                                    return (
                                        <DropdownMenuItem
                                            key={entry.id}
                                            disabled={alreadyAdded || detected}
                                            onSelect={(e) => {
                                                e.preventDefault()
                                                if (alreadyAdded || detected) return
                                                void saveTerms([...manualTermIds, entry.id])
                                            }}
                                        >
                                            <span className="flex min-w-0 items-center gap-2">
                                                <span className={cn('h-2 w-2 rounded-full', colorClasses.dot)} aria-hidden="true" />
                                                <span className={cn('truncate', hasCustomColor && colorClasses.text)}>{entry.title}</span>
                                            </span>
                                        </DropdownMenuItem>
                                    )
                                })
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>

                    {/* Add label */}
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className="flex items-center gap-1 transition-colors hover:text-foreground"
                            >
                                <Tag className="h-3 w-3" />
                                <span>{t('actions.labelBtn')}</span>
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-[14rem]">
                            <DropdownMenuItem onClick={onManageLabels}>{tLabels('manage')}</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {labels.length === 0 ? (
                                <DropdownMenuItem disabled>{tLabels('empty')}</DropdownMenuItem>
                            ) : (
                                labels
                                    .slice()
                                    .sort((a, b) => a.sortOrder - b.sortOrder)
                                    .map((label) => (
                                        <DropdownMenuCheckboxItem
                                            key={label.id}
                                            checked={chapterLabelIds.includes(label.id)}
                                            onCheckedChange={(checked) => {
                                                const next = checked === true
                                                    ? [...chapterLabelIds, label.id]
                                                    : chapterLabelIds.filter((id) => id !== label.id)
                                                void saveLabels(next)
                                            }}
                                            onSelect={(e) => e.preventDefault()}
                                        >
                                            <span className="flex items-center gap-2">
                                                <span
                                                    className="inline-block h-3 w-3 rounded-sm border"
                                                    style={{
                                                        backgroundColor: label.color ?? '#000000',
                                                        borderColor: label.color ?? '#000000',
                                                    }}
                                                />
                                                {label.name}
                                            </span>
                                        </DropdownMenuCheckboxItem>
                                    ))
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>

                {chipCount > 0 && clippedChips > 0 && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className="ml-auto rounded-full bg-muted px-1.5 tabular-nums leading-5 transition-colors hover:text-foreground"
                            >
                                +{clippedChips}
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-64 p-3">
                            <div className="flex flex-wrap gap-x-3 gap-y-1">{chips}</div>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        </div>
    )
})

function SortableChapter({ actNumber, ...card }: ChapterCardProps & { actNumber: number }) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: card.chapter.id,
        data: { type: 'chapter', actNumber } satisfies DragData,
        transition: SORT_TRANSITION,
    })

    // While it is being dragged the card stays mounted as its own empty outline, so the gap is
    // exactly its size and nothing inside it is reset.
    return (
        <div
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            data-dragging={isDragging || undefined}
            className="onw-plan-slot cursor-grab touch-manipulation select-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing"
            {...attributes}
            {...listeners}
        >
            <ChapterCard {...card} />
        </div>
    )
}

interface ActSectionProps {
    actNumber: number
    actKey: string
    title: string
    // Straight from the order, never rebuilt: dnd-kit drops its transitions for a render
    // whenever a sortable list is a new array.
    chapterIds: string[]
    chapters: Chapter[]
    expanded: boolean
    // A chapter from another act is being held over this one.
    receiving: boolean
    chapterNumbers: Map<string, number>
    card: CardShared
    onToggle: (actNumber: number) => void
    onCreateChapter: (actNumber: number) => void
    onDeleteAct: (actNumber: number) => void
}

function ActSection({
    actNumber,
    actKey,
    title,
    chapterIds,
    chapters,
    expanded,
    receiving,
    chapterNumbers,
    card,
    onToggle,
    onCreateChapter,
    onDeleteAct,
}: ActSectionProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver, active } = useSortable({
        id: `act:${actKey}`,
        data: { type: 'act', actNumber } satisfies DragData,
        transition: SORT_TRANSITION,
    })
    const { setNodeRef: setGridRef } = useDroppable({
        id: `grid:${actKey}`,
        data: { type: 'grid', actNumber } satisfies DragData,
        disabled: !expanded,
    })

    const totalWords = chapters.reduce((sum, chapter) => sum + (chapter.wordCount || 0), 0)
    const canDeleteDirectly = canDeleteActDirectly(chapters)
    // Only a collapsed act is itself the target of a chapter; an open one hands it to its cards.
    const takesChapter = isOver && dragDataOf(active)?.type === 'chapter'

    return (
        <section
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            data-dragging={isDragging || undefined}
            className="onw-plan-act group/act mb-5"
        >
            <header
                className={cn(
                    'sticky top-0 z-10 -mx-2 flex items-center gap-1 rounded-xl bg-background/85 px-2 py-2 backdrop-blur-sm transition-shadow',
                    takesChapter && 'ring-2 ring-primary/30'
                )}
            >
                <button
                    type="button"
                    className="flex h-7 w-5 shrink-0 cursor-grab touch-manipulation items-center justify-center rounded text-muted-foreground opacity-40 transition-opacity hover:opacity-100 active:cursor-grabbing"
                    {...attributes}
                    {...listeners}
                >
                    <GripVertical className="h-4 w-4" />
                </button>

                <button
                    type="button"
                    aria-expanded={expanded}
                    className="flex min-w-0 items-center gap-1.5 rounded-md py-0.5 pl-0.5 pr-2 text-left transition-colors hover:bg-muted/70"
                    onClick={() => onToggle(actNumber)}
                >
                    <ChevronRight
                        className={cn(
                            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200',
                            expanded && 'rotate-90'
                        )}
                    />
                    <span className="onw-plan-title truncate text-xl font-semibold leading-7 text-foreground">
                        {title}
                    </span>
                </button>

                <span className="ml-1 shrink-0 text-xs tabular-nums text-muted-foreground">
                    {chapters.length} {chapters.length === 1 ? t('view.chapter') : t('view.chapters')} · {totalWords.toLocaleString()} {tCommon('words')}
                </span>

                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    <div className={cn('flex items-center gap-0.5', REVEAL, 'group-hover/act:opacity-100')}>
                        <button
                            type="button"
                            className={cn(ICON_BUTTON, 'h-7 w-7')}
                            title={title}
                            onClick={() => card.onNavigateToWrite({ kind: 'act', actNumber })}
                        >
                            <Edit3 className="h-4 w-4" />
                        </button>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <button type="button" className={cn(ICON_BUTTON, 'h-7 w-7')}>
                                    <MoreVertical className="h-4 w-4" />
                                </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem>{t('act.insertActBefore')}</DropdownMenuItem>
                                <DropdownMenuItem>{t('act.insertActAfter')}</DropdownMenuItem>
                                <DropdownMenuItem
                                    variant={canDeleteDirectly ? 'destructive' : 'default'}
                                    className={canDeleteDirectly ? 'text-destructive' : 'text-muted-foreground'}
                                    disabled={!canDeleteDirectly}
                                    onClick={() => {
                                        if (canDeleteDirectly) {
                                            onDeleteAct(actNumber)
                                        }
                                    }}
                                >
                                    <Trash2 className="h-4 w-4 text-current" />
                                    {t('act.deleteAct')}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => onCreateChapter(actNumber)}
                    >
                        <Plus className="h-3.5 w-3.5" />
                        {t('chapter.newChapter')}
                    </Button>
                </div>
            </header>

            {expanded && (
                <div
                    ref={setGridRef}
                    data-act-grid
                    className={cn(
                        'mt-1 grid gap-3 rounded-2xl bg-muted/60 p-3 transition-shadow duration-200 animate-in fade-in-0 dark:bg-black/25',
                        receiving && 'ring-2 ring-primary/25'
                    )}
                    style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
                >
                    <SortableContext items={chapterIds} strategy={rectSortingStrategy}>
                        {chapters.map((chapter) => (
                            <SortableChapter
                                key={chapter.id}
                                actNumber={actNumber}
                                chapter={chapter}
                                number={chapterNumbers.get(chapter.id) ?? 0}
                                {...card}
                            />
                        ))}
                    </SortableContext>
                    {chapters.length === 0 && (
                        <div className="col-span-full flex min-h-24 items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
                            {t('chapter.noChaptersYet')}
                        </div>
                    )}
                </div>
            )}
        </section>
    )
}

export function PlanView({
    novelId,
    chapters,
    actsFromDb,
    labels,
    emptyActs,
    onReorderActs,
    onReorderChapters,
    onCreateChapter,
    onCreateAct,
    onDeleteChapter,
    onDeleteAct,
    getActDisplayTitle,
    onChapterChange,
    onManageLabels,
    onNavigateToWrite,
}: PlanViewProps) {
    const t = useTranslations('editor')
    const termEntries = useStoredTermEntries(novelId)
    const boardRef = useRef<HTMLDivElement>(null)
    const [collapsedActs, setCollapsedActs] = useState<Set<number>>(() => new Set())
    // Acts are known by number, and reordering renumbers them. These keys travel with the act
    // instead, so the one that was dragged is still the same element after the drop.
    const [carriedActKeys, setCarriedActKeys] = useState<Record<number, string>>({})
    const [drag, setDrag] = useState<DragState | null>(null)

    const sensors = useSensors(
        useSensor(HandleMouseSensor, { activationConstraint: { distance: 6 } }),
        useSensor(HandleTouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    )

    const labelsById = useMemo(() => new Map(labels.map((label) => [label.id, label] as const)), [labels])
    const termEntriesById = useMemo(() => new Map(termEntries.map((entry) => [entry.id, entry] as const)), [termEntries])
    const termMatcher = useMemo(() => buildTermMentionMatcher(termEntries), [termEntries])
    const chaptersById = useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter] as const)), [chapters])

    // All act numbers, including acts with no chapters
    const actNumbers = useMemo(() => {
        const nums = new Set<number>()
        chapters.forEach(c => nums.add(c.actNumber))
        emptyActs.forEach(a => nums.add(a))
        actsFromDb.forEach(a => nums.add(a.number))
        return Array.from(nums).sort((a, b) => a - b)
    }, [chapters, emptyActs, actsFromDb])

    const actKeys = useMemo(() => {
        const keys = new Map<number, string>()
        const taken = new Set<string>()
        for (const actNumber of actNumbers) {
            const carried = carriedActKeys[actNumber]
            if (carried === undefined || taken.has(carried)) continue
            keys.set(actNumber, carried)
            taken.add(carried)
        }
        for (const actNumber of actNumbers) {
            if (keys.has(actNumber)) continue
            let key = String(actNumber)
            while (taken.has(key)) key += '+'
            keys.set(actNumber, key)
            taken.add(key)
        }
        return keys
    }, [actNumbers, carriedActKeys])

    const savedOrder = useMemo(() => {
        const order: ActOrder = {}
        for (const actNumber of actNumbers) order[actNumber] = []
        for (const chapter of [...chapters].sort((a, b) => a.order - b.order)) {
            order[chapter.actNumber].push(chapter.id)
        }
        return order
    }, [actNumbers, chapters])

    // While a chapter is dragged, the order on screen is the drag's own: the card has already
    // been moved into the act it is held over.
    const order = drag?.kind === 'chapter' ? drag.order : savedOrder

    // Chapter numbers as they would be if the card were let go now.
    const chapterNumbers = useMemo(() => {
        let numbered = order
        if (drag?.kind === 'chapter' && drag.overId) {
            const actNumber = findAct(order, drag.chapterId)
            const ids = actNumber === null ? [] : order[actNumber]
            const from = ids.indexOf(drag.chapterId)
            const to = ids.indexOf(drag.overId)
            if (actNumber !== null && from !== -1 && to !== -1 && from !== to) {
                numbered = { ...order, [actNumber]: arrayMove(ids, from, to) }
            }
        }
        const numbers = new Map<string, number>()
        let next = 1
        for (const actNumber of actNumbers) {
            for (const id of numbered[actNumber] ?? []) numbers.set(id, next++)
        }
        return numbers
    }, [actNumbers, order, drag])

    const chaptersByAct = useMemo(() => {
        const byAct: Record<number, Chapter[]> = {}
        for (const actNumber of actNumbers) {
            byAct[actNumber] = (order[actNumber] ?? [])
                .map((id) => chaptersById.get(id))
                .filter((chapter): chapter is Chapter => Boolean(chapter))
        }
        return byAct
    }, [actNumbers, order, chaptersById])

    const card = useMemo<CardShared>(
        () => ({
            labels,
            labelsById,
            termEntriesById,
            termMatcher,
            onDeleteChapter,
            onChapterChange,
            onManageLabels,
            onNavigateToWrite,
        }),
        [labels, labelsById, termEntriesById, termMatcher, onDeleteChapter, onChapterChange, onManageLabels, onNavigateToWrite]
    )

    const toggleAct = useCallback((actNumber: number) => {
        setCollapsedActs((prev) => {
            const next = new Set(prev)
            if (!next.delete(actNumber)) next.add(actNumber)
            return next
        })
    }, [])

    // While a chapter is dragged no act may get shorter. An act that shrank when the card left
    // it would pull everything below up under the pointer, and the card would jump on into the
    // next act. Called again on every move between acts, so an act that grew keeps its new height.
    const holdActHeights = () => {
        boardRef.current?.querySelectorAll<HTMLElement>('[data-act-grid]').forEach((grid) => {
            grid.style.minHeight = `${grid.offsetHeight}px`
        })
    }
    const releaseActHeights = () => {
        boardRef.current?.querySelectorAll<HTMLElement>('[data-act-grid]').forEach((grid) => {
            grid.style.minHeight = ''
        })
    }

    const handleDragStart = ({ active }: DragStartEvent) => {
        const data = dragDataOf(active)
        if (data?.type === 'act') {
            setDrag({ kind: 'act', actNumber: data.actNumber })
        } else if (data?.type === 'chapter') {
            holdActHeights()
            setDrag({ kind: 'chapter', chapterId: String(active.id), order: savedOrder, overId: null })
        }
    }

    const handleDragOver = ({ active, over }: DragOverEvent) => {
        if (drag?.kind !== 'chapter') return
        const overData = dragDataOf(over)
        if (!over || !overData) {
            if (drag.overId !== null) setDrag({ ...drag, overId: null })
            return
        }

        let nextOrder = drag.order
        const fromAct = findAct(drag.order, drag.chapterId)
        // Held over another open act: move the card into it now, so its cards make room.
        if (fromAct !== null && overData.type !== 'act' && overData.actNumber !== fromAct) {
            const toAct = overData.actNumber
            const target = drag.order[toAct] ?? []
            const overIndex = overData.type === 'chapter' ? target.indexOf(String(over.id)) : -1
            const index = overIndex === -1
                ? target.length
                : overIndex + (landsAfter(active.rect.current.translated, over.rect) ? 1 : 0)
            holdActHeights()
            nextOrder = {
                ...drag.order,
                [fromAct]: drag.order[fromAct].filter((id) => id !== drag.chapterId),
                [toAct]: [...target.slice(0, index), drag.chapterId, ...target.slice(index)],
            }
        }

        const overId = String(over.id)
        if (nextOrder !== drag.order || overId !== drag.overId) {
            setDrag({ ...drag, order: nextOrder, overId })
        }
    }

    const dropChapter = (dragged: Extract<DragState, { kind: 'chapter' }>, over: DragEndEvent['over']) => {
        let nextOrder = dragged.order
        const overData = dragDataOf(over)
        const fromAct = findAct(nextOrder, dragged.chapterId)
        if (fromAct === null) return

        if (over && overData?.type === 'act' && overData.actNumber !== fromAct) {
            // Let go on a collapsed act: it goes to the end of that act.
            nextOrder = {
                ...nextOrder,
                [fromAct]: nextOrder[fromAct].filter((id) => id !== dragged.chapterId),
                [overData.actNumber]: [...(nextOrder[overData.actNumber] ?? []), dragged.chapterId],
            }
        } else if (over && overData?.type === 'chapter') {
            const ids = nextOrder[fromAct]
            const from = ids.indexOf(dragged.chapterId)
            const to = ids.indexOf(String(over.id))
            if (from !== -1 && to !== -1 && from !== to) {
                nextOrder = { ...nextOrder, [fromAct]: arrayMove(ids, from, to) }
            }
        }

        const updates = actNumbers
            .filter((actNumber) => {
                const ids = nextOrder[actNumber] ?? []
                const saved = savedOrder[actNumber] ?? []
                return ids.length !== saved.length || ids.some((id, index) => id !== saved[index])
            })
            .flatMap((actNumber) => nextOrder[actNumber].map((id, index) => ({ id, order: index, actNumber })))
        if (updates.length > 0) void onReorderChapters(updates)
    }

    const dropAct = (actNumber: number, over: DragEndEvent['over']) => {
        const overData = dragDataOf(over)
        if (overData?.type !== 'act' || overData.actNumber === actNumber) return
        const from = actNumbers.indexOf(actNumber)
        const to = actNumbers.indexOf(overData.actNumber)
        if (from === -1 || to === -1) return

        // Acts are renumbered 1..n in their new order; what is kept per act here follows them.
        const newNumbers = new Map(arrayMove(actNumbers, from, to).map((oldNumber, index) => [oldNumber, index + 1]))
        const previous = { collapsedActs, carriedActKeys }
        setCollapsedActs(new Set([...collapsedActs].map((n) => newNumbers.get(n) ?? n)))
        const carried: Record<number, string> = {}
        for (const [oldNumber, newNumber] of newNumbers) {
            const key = actKeys.get(oldNumber)
            if (key !== undefined) carried[newNumber] = key
        }
        setCarriedActKeys(carried)
        void onReorderActs(actNumber, overData.actNumber).then((saved) => {
            if (saved) return
            setCollapsedActs(previous.collapsedActs)
            setCarriedActKeys(previous.carriedActKeys)
        })
    }

    const handleDragEnd = ({ over }: DragEndEvent) => {
        releaseActHeights()
        setDrag(null)
        if (drag?.kind === 'chapter') dropChapter(drag, over)
        else if (drag?.kind === 'act') dropAct(drag.actNumber, over)
    }

    const handleDragCancel = () => {
        releaseActHeights()
        setDrag(null)
    }

    const actIds = useMemo(() => actNumbers.map((n) => `act:${actKeys.get(n)}`), [actNumbers, actKeys])

    const draggedChapter = drag?.kind === 'chapter' ? chaptersById.get(drag.chapterId) : undefined
    const receivingAct = draggedChapter ? findAct(order, draggedChapter.id) : null

    // dnd-kit measures the overlay's first child to know where to fly it on drop, so that child
    // is a plain box and the tilt goes on what is inside it.
    let lifted: ReactNode = null
    if (draggedChapter) {
        lifted = (
            <div className="h-full">
                <ChapterCard
                    lifted
                    chapter={draggedChapter}
                    number={chapterNumbers.get(draggedChapter.id) ?? 0}
                    {...card}
                />
            </div>
        )
    } else if (drag?.kind === 'act') {
        const count = order[drag.actNumber]?.length ?? 0
        lifted = (
            <div className="w-fit max-w-md">
                <div className="onw-plan-lifted flex items-center gap-2 rounded-xl border border-border bg-card py-2 pl-2 pr-4">
                    <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="onw-plan-title truncate text-xl font-semibold leading-7 text-foreground">
                        {getActDisplayTitle(drag.actNumber)}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {count} {count === 1 ? t('view.chapter') : t('view.chapters')}
                    </span>
                </div>
            </div>
        )
    }

    return (
        <div ref={boardRef} className="px-6 pb-8 pt-2">
            <DndContext
                sensors={sensors}
                collisionDetection={collisionDetection}
                measuring={MEASURING}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
            >
                <SortableContext items={actIds} strategy={verticalListSortingStrategy}>
                    {actNumbers.map((actNumber) => (
                        <ActSection
                            key={actKeys.get(actNumber)}
                            actNumber={actNumber}
                            actKey={actKeys.get(actNumber) ?? String(actNumber)}
                            title={getActDisplayTitle(actNumber)}
                            chapterIds={order[actNumber]}
                            chapters={chaptersByAct[actNumber]}
                            expanded={!collapsedActs.has(actNumber)}
                            receiving={receivingAct === actNumber && draggedChapter?.actNumber !== actNumber}
                            chapterNumbers={chapterNumbers}
                            card={card}
                            onToggle={toggleAct}
                            onCreateChapter={onCreateChapter}
                            onDeleteAct={onDeleteAct}
                        />
                    ))}
                </SortableContext>

                {/* What follows the pointer, and flies into place when let go */}
                {typeof document !== 'undefined' && createPortal(
                    <DragOverlay dropAnimation={DROP_ANIMATION} zIndex={1000}>
                        {lifted}
                    </DragOverlay>,
                    document.body
                )}
            </DndContext>

            <button
                type="button"
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border py-3 text-sm text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/40 hover:text-foreground"
                onClick={onCreateAct}
            >
                <Plus className="h-4 w-4" />
                {t('act.newAct')}
            </button>
        </div>
    )
}
