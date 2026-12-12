'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronRight } from 'lucide-react'
import type { Chapter } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// A chapter whose top is at most this far below the top of the view is the one being read.
const READING_LINE_OFFSET = 96

// The chapter blocks and act headers rendered in the manuscript, in document order.
type ManuscriptBlock =
    | { kind: 'chapter'; el: HTMLElement; chapterId: string; actNumber: number }
    | { kind: 'act'; el: HTMLElement; actNumber: number }

function firstChapterId(blocks: ManuscriptBlock[]) {
    const first = blocks.find((block) => block.kind === 'chapter')
    return first?.kind === 'chapter' ? first.chapterId : null
}

function lastChapterId(blocks: ManuscriptBlock[]) {
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
        const block = blocks[index]
        if (block.kind === 'chapter') return block.chapterId
    }
    return null
}

/**
 * The chapter being read: the last one whose top is at or above the reading line, else the first one.
 * Returns undefined when it meets a block no longer in the document, so the blocks must be collected again.
 */
function findReadingChapterId(blocks: ManuscriptBlock[], readingLine: number): string | null | undefined {
    // The blocks come in document order, so their tops only grow: a binary search finds the last one
    // at or above the line in a few reads, however long the manuscript.
    let low = 0
    let high = blocks.length - 1
    let lastAbove = -1
    while (low <= high) {
        const mid = (low + high) >> 1
        const el = blocks[mid].el
        if (!el.isConnected) return undefined
        if (el.getBoundingClientRect().top <= readingLine) {
            lastAbove = mid
            low = mid + 1
        } else {
            high = mid - 1
        }
    }
    if (lastAbove < 0) return firstChapterId(blocks)

    const block = blocks[lastAbove]
    if (block.kind === 'chapter') return block.chapterId
    // The line is on an act's header, above its first chapter: that chapter is the one being read,
    // not the last chapter of the act before.
    const next = blocks[lastAbove + 1]
    if (next?.kind === 'chapter' && next.actNumber === block.actNumber) return next.chapterId
    // An act with no chapter rendered: the chapter above it.
    for (let index = lastAbove - 1; index >= 0; index -= 1) {
        const previous = blocks[index]
        if (previous.kind === 'chapter') return previous.chapterId
    }
    return firstChapterId(blocks)
}

interface WriteContextBarProps {
    scrollContainerRef: React.RefObject<HTMLElement | null>
    contentRef: React.RefObject<HTMLElement | null>
    chapters: Chapter[]
    actTitles: Record<number, string>
    // What the manuscript shows; when it changes, other chapters are rendered.
    viewFilter: 'everything' | 'act' | 'chapter'
    selectedActNumber: number | null
    selectedChapterId: string | null
    getActDisplayIndex: (actNumber: number) => number
    getGlobalChapterIndex: (chapterId: string) => number
    isDefaultChapterTitle: (title: string) => boolean
    /** Go into a chapter picked from the act's list. */
    onJumpToChapter: (chapterId: string) => void
    className?: string
}

/**
 * The slim bar above the manuscript: where the writer is, the chapter's length, and how far the
 * manuscript is scrolled. The act opens the list of its chapters; the chapter goes back to its head.
 */
export function WriteContextBar({
    scrollContainerRef,
    contentRef,
    chapters,
    actTitles,
    viewFilter,
    selectedActNumber,
    selectedChapterId,
    getActDisplayIndex,
    getGlobalChapterIndex,
    isDefaultChapterTitle,
    onJumpToChapter,
    className,
}: WriteContextBarProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const [currentChapterId, setCurrentChapterId] = useState<string | null>(null)

    const chapterById = useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter])), [chapters])

    // Read by the scroll handler, which outlives renders.
    const chapterByIdRef = useRef(chapterById)
    const currentChapterIdRef = useRef<string | null>(null)
    // Null until collected, and again whenever the rendered blocks may have changed.
    const blocksRef = useRef<ManuscriptBlock[] | null>(null)
    const progressRef = useRef(0)
    const fillRef = useRef<HTMLDivElement | null>(null)
    const measureRef = useRef<() => void>(() => {})
    // The chapter picked from the list, until the list is gone.
    const pickedChapterIdRef = useRef<string | null>(null)
    const [listOpen, setListOpen] = useState(false)
    const listRef = useRef<HTMLDivElement | null>(null)

    // The list opens on the chapter being read, in the middle when the list scrolls. Once for each
    // opening: after that the list is the reader's to scroll.
    useEffect(() => {
        if (!listOpen) return
        // The list takes its height a frame after it opens.
        const frame = requestAnimationFrame(() => {
            const list = listRef.current
            const item = list?.querySelector<HTMLElement>('[aria-current="location"]')
            if (list && item) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2
        })
        return () => cancelAnimationFrame(frame)
    }, [listOpen])

    // The fill is drawn outside React, so scrolling renders nothing; a fill that mounts picks up the last value.
    const setFillElement = useCallback((el: HTMLDivElement | null) => {
        fillRef.current = el
        if (el) el.style.transform = `scaleX(${progressRef.current})`
    }, [])

    // Other chapters are rendered: look again, before the paint, so a removed chapter is never shown.
    // Declared first, so on mount the effect below does the first look on its own.
    useLayoutEffect(() => {
        chapterByIdRef.current = chapterById
        measureRef.current()
    }, [chapterById, viewFilter, selectedActNumber, selectedChapterId])

    // Not a layout effect: the scroll area comes after the bar in the page, and when both mount
    // together its ref is not attached yet while the bar's layout effects run.
    useEffect(() => {
        const root = scrollContainerRef.current
        const content = contentRef.current
        if (!root || !content) return

        let rafId: number | null = null

        const collectBlocks = () => {
            const byId = chapterByIdRef.current
            const blocks: ManuscriptBlock[] = []
            for (const el of Array.from(content.querySelectorAll<HTMLElement>('[id^="chapter-"], [id^="act-"]'))) {
                if (el.id.startsWith('chapter-')) {
                    // Also matches ids such as chapter-summary-…, which name no chapter.
                    const chapter = byId.get(el.id.slice('chapter-'.length))
                    if (chapter) blocks.push({ kind: 'chapter', el, chapterId: chapter.id, actNumber: chapter.actNumber })
                    continue
                }
                const actMatch = /^act-(\d+)$/.exec(el.id)
                if (actMatch) blocks.push({ kind: 'act', el, actNumber: Number(actMatch[1]) })
            }
            return blocks
        }

        // The chapter the caret or the focus is in, while some of it is on screen: with two short
        // chapters in view, the one being written is the current one, not the one at the top.
        const findFocusedChapterId = (rootRect: DOMRect) => {
            const byId = chapterByIdRef.current
            for (let el = document.activeElement; el && el !== content; el = el.parentElement) {
                if (!el.id.startsWith('chapter-')) continue
                const chapter = byId.get(el.id.slice('chapter-'.length))
                if (!chapter) continue
                const rect = el.getBoundingClientRect()
                return rect.bottom > rootRect.top && rect.top < rootRect.bottom ? chapter.id : null
            }
            return null
        }

        const measure = () => {
            // Every read before the write, so the reads share one layout.
            const scrollRange = root.scrollHeight - root.clientHeight
            const progress = scrollRange > 0 ? Math.min(1, Math.max(0, root.scrollTop / scrollRange)) : 0
            const rootRect = root.getBoundingClientRect()
            const readingLine = rootRect.top + READING_LINE_OFFSET

            blocksRef.current ??= collectBlocks()
            let current = findReadingChapterId(blocksRef.current, readingLine)
            if (current === undefined) {
                blocksRef.current = collectBlocks()
                current = findReadingChapterId(blocksRef.current, readingLine) ?? null
            }
            // At the very end a short last chapter never reaches the reading line.
            if (scrollRange > 0 && root.scrollTop >= scrollRange - 1) {
                current = lastChapterId(blocksRef.current) ?? current
            }
            current = findFocusedChapterId(rootRect) ?? current

            progressRef.current = progress
            if (fillRef.current) fillRef.current.style.transform = `scaleX(${progress})`

            if (current !== currentChapterIdRef.current) {
                currentChapterIdRef.current = current
                setCurrentChapterId(current)
            }
        }

        const scheduleMeasure = () => {
            if (rafId !== null) return
            rafId = requestAnimationFrame(() => {
                rafId = null
                measure()
            })
        }

        const handleResize = () => {
            blocksRef.current = null
            scheduleMeasure()
        }

        measureRef.current = () => {
            blocksRef.current = null
            measure()
        }
        measure()

        root.addEventListener('scroll', scheduleMeasure, { passive: true })
        // The focus moving into another chapter changes the current one without a scroll.
        content.addEventListener('focusin', scheduleMeasure)
        const ro = new ResizeObserver(handleResize)
        ro.observe(root)
        ro.observe(content)

        return () => {
            root.removeEventListener('scroll', scheduleMeasure)
            content.removeEventListener('focusin', scheduleMeasure)
            ro.disconnect()
            if (rafId !== null) cancelAnimationFrame(rafId)
            measureRef.current = () => {}
            blocksRef.current = null
        }
    }, [scrollContainerRef, contentRef])

    // Brings a block of the manuscript to the top of the view; nothing when it is not rendered
    // (a view of one chapter has no act header).
    const scrollToElement = (elementId: string) => {
        const root = scrollContainerRef.current
        const el = contentRef.current?.querySelector<HTMLElement>(`#${CSS.escape(elementId)}`)
        if (!root || !el) return
        const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
        root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }

    const chapter = currentChapterId ? chapterById.get(currentChapterId) : undefined
    // With no chapter on the page (an act that has none yet) the bar stays, with the act alone or
    // just its line: the manuscript below does not jump as the bar comes and goes.
    const actNumber = chapter?.actNumber ?? (viewFilter === 'act' ? selectedActNumber : null)
    // Only an act's own title is in actTitles.
    const actTitle = actNumber === null ? undefined : actTitles[actNumber]
    const actText = actNumber === null ? '' : `${t('act.defaultTitle', { number: getActDisplayIndex(actNumber) })}${actTitle ? ` · ${actTitle}` : ''}`
    // A chapter's number, then its title when it has one of its own.
    const chapterLine = (item: Chapter) => {
        const title = item.title.trim()
        const number = t('chapter.defaultTitle', { number: getGlobalChapterIndex(item.id) })
        return title !== '' && !isDefaultChapterTitle(title) ? `${number} ${title}` : number
    }
    const chapterText = chapter ? chapterLine(chapter) : ''
    const actChapters = actNumber === null
        ? []
        : chapters.filter((item) => item.actNumber === actNumber).sort((a, b) => a.order - b.order)
    const partClassName = 'min-w-0 truncate rounded-sm text-left outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50'

    return (
        <nav
            aria-label={t('contextBar.label')}
            className={cn('relative h-8 shrink-0 bg-background text-xs text-muted-foreground', className)}
        >
            <div className="flex h-full items-center gap-3 pl-7 pr-4">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {actNumber !== null && (actChapters.length === 0 ? (
                        <span className="max-w-[45%] shrink-0 truncate" title={actText}>{actText}</span>
                    ) : (
                        <DropdownMenu open={listOpen} onOpenChange={setListOpen}>
                            <DropdownMenuTrigger asChild>
                                <button
                                    type="button"
                                    // A long chapter title gives way first: the act keeps its name.
                                    className={cn(partClassName, 'max-w-[45%] shrink-0 data-[state=open]:text-foreground')}
                                    title={actText}
                                >
                                    {actText}
                                </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                                ref={listRef}
                                align="start"
                                // Below the bar's line, not over it.
                                sideOffset={10}
                                className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] min-w-[15rem] max-w-[24rem]"
                                // The jump waits for the list to be gone: while it closes, it still takes
                                // the focus back whenever the pointer leaves one of its items. The focus
                                // then goes into the chapter's text, not back to the bar.
                                onCloseAutoFocus={(event) => {
                                    const picked = pickedChapterIdRef.current
                                    if (picked === null) return
                                    pickedChapterIdRef.current = null
                                    event.preventDefault()
                                    onJumpToChapter(picked)
                                }}
                            >
                                {actChapters.map((item) => {
                                    const isCurrent = item.id === chapter?.id
                                    return (
                                        <DropdownMenuItem
                                            key={item.id}
                                            aria-current={isCurrent ? 'location' : undefined}
                                            className="gap-2 text-xs"
                                            onSelect={() => {
                                                pickedChapterIdRef.current = item.id
                                            }}
                                        >
                                            <span
                                                className={cn('h-1.5 w-1.5 shrink-0 rounded-full', isCurrent && 'bg-vermilion')}
                                                aria-hidden="true"
                                            />
                                            <span className={cn('min-w-0 flex-1 truncate', isCurrent && 'font-medium')}>
                                                {chapterLine(item)}
                                            </span>
                                            <span className="shrink-0 pl-3 tabular-nums text-muted-foreground">
                                                {item.wordCount.toLocaleString()}
                                            </span>
                                        </DropdownMenuItem>
                                    )
                                })}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    ))}
                    {chapter && (
                        <>
                            <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <button
                                type="button"
                                className={cn(partClassName, 'text-foreground/80')}
                                title={chapterText}
                                onClick={() => scrollToElement(`chapter-${chapter.id}`)}
                            >
                                {chapterText}
                            </button>
                        </>
                    )}
                </div>
                {chapter && (
                    <span className="shrink-0 tabular-nums">
                        {chapter.wordCount.toLocaleString()} {tCommon(chapter.wordCount === 1 ? 'word' : 'words')}
                    </span>
                )}
            </div>
            <div className="absolute inset-x-0 bottom-0 h-0.5 bg-border" aria-hidden="true">
                <div ref={setFillElement} className="h-full origin-left bg-vermilion" />
            </div>
        </nav>
    )
}
