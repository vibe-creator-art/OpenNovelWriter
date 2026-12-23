'use client'

import {
    useCallback,
    useDeferredValue,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, ChevronsDownUp, ChevronsUpDown, ChevronUp, Copy, Search, X } from 'lucide-react'

import { LIBRARY_MENU, LibraryNotice } from '@/components/editor/library/library-frame'
import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { formatPromptMessages, PROMPT_COPY_FORMATS, type PromptCopyFormat } from '@/components/editor/prompt-preview/prompt-copy-formats'
import { buildPromptPreview, isEmptyPromptMessage, sectionAtLine } from '@/components/editor/prompt-preview/prompt-preview-document'
import { PromptPreviewNav } from '@/components/editor/prompt-preview/prompt-preview-nav'
import {
    MESSAGE_HEADER_HEIGHT,
    PromptMessageView,
    useCopyFeedback,
    type MatchRange,
    type PreviewLabels,
} from '@/components/editor/prompt-preview/prompt-preview-text'
import { findPromptMatches, isSearchQuery, type PromptMatch } from '@/components/editor/prompt-preview/prompt-sections'
import { PromptTemplateIssueList } from '@/components/editor/prompts/prompt-template-issue-list'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** What the preview reads of a prompt's inputs editor. */
type PromptPreviewModel = Pick<
    InputsEditorModel,
    'renderedMessages' | 'renderedErrors' | 'renderedWarnings' | 'missingRequiredInputNames' | 'novelLanguage' | 't'
>

// How far under the message header a section lands when the navigation takes the reader there.
const LANDING_GAP = 12
// How far the spy waits after the last scroll of a jump before it follows the reader again.
const JUMP_SETTLE_MS = 160

/** The line the view keeps still while sections fold or unfold, and where it was on screen. */
type Place = { element: Element; top: number }

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * How far below the top of the container's content the element starts. Measured against the
 * container's own height, as the dialog is still scaled while it opens.
 */
function offsetWithin(container: HTMLElement, element: Element) {
    const box = container.getBoundingClientRect()
    const scale = container.offsetHeight > 0 && box.height > 0 ? box.height / container.offsetHeight : 1
    return (element.getBoundingClientRect().top - box.top) / scale + container.scrollTop
}

/**
 * What to hold still while every section folds or unfolds: the first line in view. When folding
 * would hide that line, its section's opening line instead, kept at the top of the view.
 */
function findPlace(container: HTMLElement, folding: boolean): Place | null {
    const viewTop = container.getBoundingClientRect().top + MESSAGE_HEADER_HEIGHT
    for (const line of container.querySelectorAll<HTMLElement>('[data-line]')) {
        const rect = line.getBoundingClientRect()
        if (rect.bottom <= viewTop) continue
        const body = line.parentElement?.closest<HTMLElement>('[data-section-body]') ?? null
        // A line hidden in a folded section lies under the fold, not where the reader is.
        if (body?.hasAttribute('data-folded') && rect.top >= body.getBoundingClientRect().bottom) continue
        const opening = body?.previousElementSibling
        if (folding && body?.hasAttribute('data-foldable') && opening) {
            return { element: opening, top: Math.max(opening.getBoundingClientRect().top, viewTop) }
        }
        return { element: line, top: rect.top }
    }
    return null
}

function PromptPreviewView({ title, model, initialTarget }: {
    title: string
    model: PromptPreviewModel
    initialTarget: string | null
}) {
    const { t, renderedMessages, renderedErrors, renderedWarnings, missingRequiredInputNames, novelLanguage } = model
    const tCommon = useTranslations('common')
    const scrollRef = useRef<HTMLDivElement>(null)
    const navRef = useRef<HTMLElement>(null)
    const searchRef = useRef<HTMLInputElement>(null)

    const messages = useMemo(() => buildPromptPreview(renderedMessages, novelLanguage), [novelLanguage, renderedMessages])
    const messageLines = useMemo(() => messages.map((message) => (message.empty ? [] : message.parsed.lines)), [messages])
    const total = useMemo(() => messages.reduce((sum, message) => sum + message.count, 0), [messages])
    // What is sent: a message that renders to nothing is dropped.
    const sentMessages = useMemo(
        () => renderedMessages.filter((message) => !isEmptyPromptMessage(message.content)),
        [renderedMessages]
    )

    const labels = useMemo((): PreviewLabels => ({
        role: (role) => (role === 'system' ? t('badges.system') : role === 'assistant' ? t('roles.ai') : t('roles.user')),
        count: (count) => `${count.toLocaleString()} ${tCommon(count === 1 ? 'word' : 'words')}`,
        empty: t('advanced.preview.dialog.emptyMessage'),
        copyMessage: t('advanced.preview.dialog.copyMessage'),
        copySection: t('advanced.preview.dialog.copySection'),
        copied: t('actions.copied'),
        expandSection: (count) => t('advanced.preview.dialog.expandSection', { count }),
        collapseSection: t('advanced.preview.dialog.collapseSection'),
    }), [t, tCommon])

    // Folding. A section folds by its length until the reader says otherwise.
    const [foldOverrides, setFoldOverrides] = useState<Record<string, boolean>>({})
    const placeRef = useRef<Place | null>(null)
    const foldableKeys = useMemo(
        () => messages.flatMap((message) => message.sections.filter((section) => section.foldable).map((section) => section.key)),
        [messages]
    )
    const folded = useMemo(() => {
        const keys = new Set<string>()
        for (const message of messages) {
            for (const section of message.sections) {
                if (section.foldable && (foldOverrides[section.key] ?? section.startsFolded)) keys.add(section.key)
            }
        }
        return keys
    }, [foldOverrides, messages])
    const anyFolded = folded.size > 0

    const toggleSection = useCallback((key: string, fold: boolean) => {
        const opening = scrollRef.current?.querySelector(`[data-nav-target="${key}"]`)
        if (opening) placeRef.current = { element: opening, top: opening.getBoundingClientRect().top }
        setFoldOverrides((prev) => ({ ...prev, [key]: fold }))
    }, [])

    const toggleAll = () => {
        const fold = !anyFolded
        if (scrollRef.current) placeRef.current = findPlace(scrollRef.current, fold)
        setFoldOverrides(Object.fromEntries(foldableKeys.map((key) => [key, fold])))
    }

    // Search. The text is marked from a deferred query, so typing stays quick on a long prompt.
    const [query, setQuery] = useState('')
    const deferredQuery = useDeferredValue(query)
    const [cursor, setCursor] = useState({ query: '', index: 0, jump: 0 })
    const matches = useMemo(() => findPromptMatches(messageLines, deferredQuery), [deferredQuery, messageLines])
    const cursorCurrent = cursor.query === deferredQuery
    const currentIndex = matches.length === 0 ? -1 : cursorCurrent ? Math.min(cursor.index, matches.length - 1) : 0
    const currentMatch = currentIndex < 0 ? null : matches[currentIndex]
    const matchesByMessage = useMemo(() => {
        const byMessage = messages.map(() => new Map<number, MatchRange[]>())
        for (const match of matches) {
            const lines = byMessage[match.message]
            const ranges = lines.get(match.line)
            if (ranges) ranges.push([match.start, match.end])
            else lines.set(match.line, [[match.start, match.end]])
        }
        return byMessage
    }, [matches, messages])

    // A match in a folded section unfolds it, as find in a page opens what hides it.
    const reveal = useCallback((match: PromptMatch | undefined) => {
        if (!match) return
        const section = sectionAtLine(messages[match.message], match.line)
        if (!section?.foldable || match.line === section.open || match.line === section.close) return
        setFoldOverrides((prev) => ((prev[section.key] ?? section.startsFolded) ? { ...prev, [section.key]: false } : prev))
    }, [messages])

    const changeQuery = (value: string) => {
        setQuery(value)
        setCursor((prev) => ({ query: value, index: 0, jump: prev.jump }))
        reveal(findPromptMatches(messageLines, value)[0])
    }

    const step = (delta: number) => {
        const found = findPromptMatches(messageLines, query)
        if (found.length === 0) return
        const from = cursor.query === query ? Math.min(cursor.index, found.length - 1) : 0
        const index = (from + delta + found.length) % found.length
        setCursor({ query, index, jump: cursor.jump + 1 })
        reveal(found[index])
    }

    const scrollKey = currentMatch ? `${deferredQuery}\n${currentIndex}\n${cursorCurrent ? cursor.jump : 0}` : ''
    useLayoutEffect(() => {
        const container = scrollRef.current
        const mark = scrollKey ? container?.querySelector<HTMLElement>('mark[data-current]') : null
        if (!container || !mark) return
        const box = container.getBoundingClientRect()
        const rect = mark.getBoundingClientRect()
        const viewTop = box.top + MESSAGE_HEADER_HEIGHT
        if (rect.top >= viewTop && rect.bottom <= box.bottom) return
        container.scrollTop += rect.top + rect.height / 2 - (viewTop + box.bottom) / 2
    }, [scrollKey])

    const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
        } else if (event.key === 'Escape' && query) {
            // The dialog stays open for this one; see onEscapeKeyDown.
            changeQuery('')
        }
    }

    const handleKeyDown = (event: ReactKeyboardEvent) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'f') return
        event.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
    }

    // Navigation, and the spy that marks where the reader is.
    const [activeId, setActiveId] = useState<string | null>(initialTarget)
    const spyRef = useRef({ frame: 0, settle: 0, jumping: false })
    const effectiveActiveId = activeId ?? messages[0]?.key ?? null

    const updateActive = useCallback(() => {
        const container = scrollRef.current
        if (!container) return
        const reached = container.getBoundingClientRect().top + MESSAGE_HEADER_HEIGHT + LANDING_GAP + 4
        let active: string | null = null
        // In reading order; each marks the entry the reader is in once it passes under the header.
        for (const element of container.querySelectorAll<HTMLElement>('[data-spy]')) {
            if (element.getBoundingClientRect().top > reached) break
            active = element.dataset.spy ?? null
        }
        setActiveId(active)
    }, [])

    // Reads where the reader is on the next frame, unless a jump is under way.
    const followReader = useCallback(() => {
        const spy = spyRef.current
        if (spy.jumping || spy.frame) return
        spy.frame = window.requestAnimationFrame(() => {
            spy.frame = 0
            updateActive()
        })
    }, [updateActive])

    // The page does not move under the reader when a section folds or unfolds. What the navigation
    // marks is read again, as a fold can change which entry is at the top without any scroll.
    const appliedFoldsRef = useRef(foldOverrides)
    useLayoutEffect(() => {
        if (appliedFoldsRef.current === foldOverrides) return
        appliedFoldsRef.current = foldOverrides
        const place = placeRef.current
        const container = scrollRef.current
        placeRef.current = null
        if (place && container && place.element.isConnected) {
            container.scrollTop += place.element.getBoundingClientRect().top - place.top
        }
        followReader()
    }, [foldOverrides, followReader])

    const settleJump = useCallback(() => {
        const spy = spyRef.current
        window.clearTimeout(spy.settle)
        spy.settle = window.setTimeout(() => {
            spy.jumping = false
        }, JUMP_SETTLE_MS)
    }, [])

    const handleScroll = () => {
        if (spyRef.current.jumping) settleJump()
        else followReader()
    }

    useEffect(() => {
        const spy = spyRef.current
        return () => {
            window.cancelAnimationFrame(spy.frame)
            window.clearTimeout(spy.settle)
        }
    }, [])

    const scrollToEntry = useCallback((id: string, behavior: ScrollBehavior) => {
        const container = scrollRef.current
        const target = container?.querySelector<HTMLElement>(`[data-nav-target="${id}"]`)
        if (!container || !target) return
        // A message lands with its header at the top; a section, just under that header.
        const offset = target.tagName === 'SECTION' ? 0 : MESSAGE_HEADER_HEIGHT + LANDING_GAP
        const top = offsetWithin(container, target) - offset
        spyRef.current.jumping = true
        settleJump()
        container.scrollTo({ top: Math.max(0, top), behavior })
    }, [settleJump])

    const navigate = useCallback((id: string) => {
        setActiveId(id)
        scrollToEntry(id, prefersReducedMotion() ? 'auto' : 'smooth')
    }, [scrollToEntry])

    useLayoutEffect(() => {
        if (initialTarget) scrollToEntry(initialTarget, 'auto')
    }, [initialTarget, scrollToEntry])

    // The marked entry stays in view in a navigation longer than the dialog.
    useEffect(() => {
        const nav = navRef.current
        const item = effectiveActiveId ? nav?.querySelector<HTMLElement>(`[data-nav-item="${effectiveActiveId}"]`) : null
        if (!nav || !item) return
        const box = nav.getBoundingClientRect()
        const rect = item.getBoundingClientRect()
        if (rect.top < box.top) nav.scrollTop -= box.top - rect.top + 8
        else if (rect.bottom > box.bottom) nav.scrollTop += rect.bottom - box.bottom + 8
    }, [effectiveActiveId])

    // Copy.
    const [copiedAll, copyText] = useCopyFeedback()
    const copyAll = (format: PromptCopyFormat) => copyText(formatPromptMessages(sentMessages, format))

    const searching = isSearchQuery(query)
    const matchStatus = matches.length > 0 ? `${currentIndex + 1} / ${matches.length}` : t('advanced.preview.dialog.noMatch')
    const hasNotices = missingRequiredInputNames.length > 0 || renderedErrors.length > 0 || renderedWarnings.length > 0
    const copyLabel = t('actions.copyToClipboard')
    const foldAllLabel = anyFolded ? t('advanced.preview.dialog.expandAll') : t('advanced.preview.dialog.collapseAll')
    const closeLabel = t('advanced.preview.dialog.close')

    return (
        <div className="@container flex min-h-0 flex-1 flex-col" onKeyDown={handleKeyDown}>
            {/* One row; in a narrow dialog the title and close keep the first row and the tools take a second, or two while searching. */}
            <header className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-2 border-b py-2.5 pl-5 pr-3 @[30rem]:flex-nowrap @[46rem]:pl-6 max-md:gap-y-1 max-md:py-1.5 max-md:[&_[data-size]]:h-10 max-md:[&_[data-size^=icon]]:w-10">
                <div className="mr-2 flex min-w-0 flex-1 items-baseline gap-2.5">
                    <DialogTitle className="truncate text-base leading-7 font-semibold">{title}</DialogTitle>
                    <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{labels.count(total)}</span>
                </div>
                <DialogDescription className="sr-only">{t('advanced.preview.dialog.description')}</DialogDescription>

                <div className="order-last flex min-w-0 basis-full items-center gap-1.5 @max-[30rem]:flex-wrap @max-[30rem]:justify-end @[30rem]:order-none @[30rem]:basis-auto">
                    <div className={cn('relative min-w-24 flex-1 @[30rem]:w-40 @[30rem]:flex-none @[46rem]:w-56', searching && '@max-[30rem]:basis-full')}>
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            ref={searchRef}
                            data-prompt-preview-search=""
                            value={query}
                            placeholder={t('advanced.preview.dialog.searchPlaceholder')}
                            aria-label={t('advanced.preview.dialog.searchPlaceholder')}
                            className={cn('h-8 pl-8 max-md:h-10', query && 'pr-8 max-md:pr-10')}
                            onChange={(event) => changeQuery(event.target.value)}
                            onKeyDown={handleSearchKeyDown}
                        />
                        {query && (
                            <button
                                type="button"
                                title={t('advanced.preview.dialog.clearSearch')}
                                aria-label={t('advanced.preview.dialog.clearSearch')}
                                className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:right-0 max-md:size-10"
                                onClick={() => {
                                    changeQuery('')
                                    searchRef.current?.focus()
                                }}
                            >
                                <X className="size-3.5" />
                            </button>
                        )}
                    </div>
                    {searching && (
                        <>
                            <span role="status" className="shrink-0 whitespace-nowrap px-1 text-xs tabular-nums text-muted-foreground">
                                {matchStatus}
                            </span>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground"
                                disabled={matches.length === 0}
                                title={t('advanced.preview.dialog.previousMatch')}
                                aria-label={t('advanced.preview.dialog.previousMatch')}
                                onClick={() => step(-1)}
                            >
                                <ChevronUp />
                            </Button>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground"
                                disabled={matches.length === 0}
                                title={t('advanced.preview.dialog.nextMatch')}
                                aria-label={t('advanced.preview.dialog.nextMatch')}
                                onClick={() => step(1)}
                            >
                                <ChevronDown />
                            </Button>
                        </>
                    )}

                    {foldableKeys.length > 0 && (
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground"
                            title={foldAllLabel}
                            aria-label={foldAllLabel}
                            onClick={toggleAll}
                        >
                            {anyFolded ? <ChevronsUpDown /> : <ChevronsDownUp />}
                        </Button>
                    )}

                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 gap-1.5 px-2 text-muted-foreground [&_svg]:size-3.5"
                                disabled={sentMessages.length === 0}
                                title={copyLabel}
                                aria-label={copyLabel}
                            >
                                {copiedAll ? <Check /> : <Copy />}
                                <span className="hidden @[46rem]:inline">{t('actions.copy')}</span>
                                <ChevronDown />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className={LIBRARY_MENU}>
                            <DropdownMenuLabel>{copyLabel}</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {PROMPT_COPY_FORMATS.map(({ format, label }) => (
                                <DropdownMenuItem key={format} onSelect={() => copyAll(format)}>
                                    {label}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>

                <DialogClose asChild>
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground" title={closeLabel} aria-label={closeLabel}>
                        <X />
                    </Button>
                </DialogClose>
            </header>

            <div className="flex min-h-0 flex-1">
                {messages.length > 0 && (
                    <PromptPreviewNav
                        navRef={navRef}
                        messages={messages}
                        activeId={effectiveActiveId}
                        label={t('advanced.preview.dialog.navigation')}
                        roleLabel={labels.role}
                        emptyLabel={labels.empty}
                        onNavigate={navigate}
                    />
                )}

                <div
                    ref={scrollRef}
                    data-prompt-preview-scroll=""
                    tabIndex={-1}
                    className="onw-editor-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] [scrollbar-gutter:stable]"
                    onScroll={handleScroll}
                >
                    <div className="mx-auto w-full max-w-[50rem] px-5 pb-24 @[46rem]:px-8 @[64rem]:px-12">
                        {hasNotices && (
                            <div className="space-y-2 pt-5">
                                {missingRequiredInputNames.length > 0 && (
                                    <LibraryNotice tone="warning">
                                        <p className="text-xs leading-5 [overflow-wrap:anywhere]">
                                            {t('advanced.preview.missingRequiredBadge', { names: missingRequiredInputNames.join(', ') })}
                                        </p>
                                    </LibraryNotice>
                                )}
                                <PromptTemplateIssueList issues={{ errors: renderedErrors, warnings: renderedWarnings }} t={t} />
                                {renderedErrors.length > 0 && (
                                    <p className="pt-1 text-sm text-muted-foreground">{t('advanced.preview.dialog.blocked')}</p>
                                )}
                            </div>
                        )}

                        {messages.map((message, index) => (
                            <PromptMessageView
                                key={message.key}
                                message={message}
                                folded={folded}
                                matchesByLine={matchesByMessage[index]}
                                current={currentMatch?.message === index ? currentMatch : null}
                                labels={labels}
                                onToggleSection={toggleSection}
                            />
                        ))}

                        {messages.length === 0 && renderedErrors.length === 0 && (
                            <p className="py-20 text-center text-sm text-muted-foreground">{t('advanced.preview.dialog.noMessages')}</p>
                        )}
                    </div>
                </div>
            </div>
        </div>
    )
}

/**
 * The prompt exactly as it will be sent to the model, one message after another, to read, search
 * and copy. `model` is the inputs editor of the prompt; `initialTarget` opens it at a message.
 */
export function PromptPreviewDialog({ open, onOpenChange, title, model, initialTarget = null }: {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    model: PromptPreviewModel
    initialTarget?: string | null
}) {
    const contentRef = useRef<HTMLDivElement>(null)

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                ref={contentRef}
                showCloseButton={false}
                className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-none md:h-[min(88vh,56rem)] md:w-[min(96vw,72rem)] md:max-w-none md:overflow-hidden"
                onOpenAutoFocus={(event) => {
                    // The text takes the focus, so the keys scroll it; the search field would raise a phone's keyboard.
                    event.preventDefault()
                    contentRef.current?.querySelector<HTMLElement>('[data-prompt-preview-scroll]')?.focus({ preventScroll: true })
                }}
                onEscapeKeyDown={(event) => {
                    // Escape in a search field with text in it clears the search; the next one closes.
                    const target = event.target
                    const clearsSearch = target instanceof HTMLInputElement && target.hasAttribute('data-prompt-preview-search') && target.value !== ''
                    if (clearsSearch || event.isComposing) event.preventDefault()
                }}
            >
                <PromptPreviewView title={title} model={model} initialTarget={initialTarget} />
            </DialogContent>
        </Dialog>
    )
}
