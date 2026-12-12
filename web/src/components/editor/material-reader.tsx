'use client'

import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ArrowLeft, ChevronLeft, ChevronRight, Loader2, Search, TableOfContents } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ImageViewerBoundary } from '@/components/image/image-viewer-dialog'
import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { ApiError, materialApi } from '@/lib/api'
import type { MaterialDocument, MaterialPage, MaterialSearchHit } from '@/lib/materials'
import { renderMarkdown } from '@/lib/markdown/render'
import { cn } from '@/lib/utils'
import { MaterialContents } from './material-reader-contents'
import { clearMatchHighlights, findMatchRanges, MATERIAL_HIGHLIGHT_CSS, rangeForOrdinal, showMatchHighlights } from './material-reader-highlight'
import { MaterialSearchBar, useMaterialSearch } from './material-reader-search'
import { MaterialSelectionToolbar } from './material-reader-selection'
import {
    buildMaterialQuote,
    headingIndexAt,
    isAbortError,
    lineIndexAt,
    lineStarts,
    MaterialPageCache,
    offsetInPage,
    pageIndexAt,
    pageTitle,
    ratioInPage,
} from './material-reader-utils'

/** Where to open a material: a search hit, with the query that found it. */
export interface MaterialReaderTarget {
    query: string
    pageIndex: number
    ordinalInPage: number
}

export interface MaterialReaderProps {
    materialId: string
    novelId: string
    /**
     * Open at this search hit, with the search box holding its query. Without it the reader opens
     * where the author left off.
     */
    initialTarget?: MaterialReaderTarget | null
    onBack: () => void
    /** The material no longer exists: the list should close the reader and reload. */
    onMissing: () => void
    /** The reading place was saved: the list shows how far the author has read. */
    onReadOffsetChange: (readOffset: number) => void
}

/** Where a page scrolls to once it is shown. */
type PageScroll =
    | { kind: 'top' }
    | { kind: 'ratio'; ratio: number }
    | { kind: 'heading'; heading: number }
    | { kind: 'hit'; ordinal: number; offsetInPage?: number }

/** The page on show: which one, its text once loaded, and where to scroll it. `seq` counts the moves. */
type PageView = { index: number; page: MaterialPage | null; failed: boolean; scroll: PageScroll; seq: number }

/** The search hit the author went to, by its number among the matches on its page. */
type CurrentMark = { query: string; pageIndex: number; ordinal: number }

const SAVE_DELAY_MS = 600

export function MaterialReader(props: MaterialReaderProps) {
    // Everything the reader holds is about one material: another one starts afresh.
    return <MaterialReaderView key={props.materialId} {...props} />
}

function MaterialReaderView({ materialId, novelId, initialTarget, onBack, onMissing, onReadOffsetChange }: MaterialReaderProps) {
    const t = useTranslations('editor')
    // Read once: the target says where to open, it does not move an open reader.
    const [target] = useState(() => initialTarget ?? null)
    const [doc, setDoc] = useState<MaterialDocument | null>(null)
    const [docFailed, setDocFailed] = useState(false)
    const [docAttempt, setDocAttempt] = useState(0)
    const [view, setView] = useState<PageView | null>(null)
    const [contents, setContents] = useState<{ current: number } | null>(null)
    const [currentMark, setCurrentMark] = useState<CurrentMark | null>(null)
    const [cache] = useState(() => new MaterialPageCache<MaterialPage>((index, signal) => materialApi.page(materialId, index, signal)))

    const areaRef = useRef<HTMLDivElement>(null)
    const scrollerRef = useRef<HTMLDivElement>(null)
    const contentRef = useRef<HTMLDivElement>(null)
    const contentsBoxRef = useRef<HTMLDivElement>(null)
    const seqRef = useRef(0)
    const appliedSeqRef = useRef(-1)
    const rangesRef = useRef<Range[]>([])
    // The reading position as a character offset, kept up to date as the author reads; saved after
    // a pause in scrolling, on moving to another page and on leaving.
    const positionRef = useRef(0)
    const savedPositionRef = useRef<number | null>(null)
    const dirtyRef = useRef(false)
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    // The scroll top just set from code, so the scroll event it fires is not taken for reading.
    const codeScrollRef = useRef<number | null>(null)

    const page = view?.page ?? null
    const pageInfo = doc && view ? doc.pages[view.index] ?? null : null

    const showPage = (index: number, scroll: PageScroll) => {
        cache.keepLoading([index, index + 1])
        const seq = ++seqRef.current
        const cached = cache.get(index)
        setView((shown) => ({ index, page: cached ?? (shown?.page?.index === index ? shown.page : null), failed: false, scroll, seq }))
    }

    const goToHit = (hit: MaterialSearchHit, query: string) => {
        setContents(null)
        setCurrentMark({ query, pageIndex: hit.pageIndex, ordinal: hit.ordinalInPage })
        showPage(hit.pageIndex, { kind: 'hit', ordinal: hit.ordinalInPage, offsetInPage: hit.offsetInPage })
    }

    const search = useMaterialSearch({
        materialId,
        initialTarget: target,
        enabled: Boolean(doc && doc.pages.length > 0),
        from: pageInfo?.start ?? 0,
        onGoToHit: goToHit,
        onMissing,
    })
    const markQuery = search.open ? search.query : ''
    const currentOrdinal = currentMark && page && currentMark.query === markQuery && currentMark.pageIndex === page.index
        ? currentMark.ordinal
        : null

    const openDoc = useEffectEvent((loaded: MaterialDocument) => {
        setDoc(loaded)
        positionRef.current = loaded.readOffset
        savedPositionRef.current = loaded.readOffset
        if (loaded.pages.length === 0) return
        if (target && target.pageIndex >= 0 && target.pageIndex < loaded.pages.length) {
            setCurrentMark({ query: target.query.trim(), pageIndex: target.pageIndex, ordinal: target.ordinalInPage })
            showPage(target.pageIndex, { kind: 'hit', ordinal: target.ordinalInPage })
            return
        }
        const index = pageIndexAt(loaded.pages, loaded.readOffset)
        showPage(index, { kind: 'ratio', ratio: ratioInPage(loaded.pages[index], loaded.readOffset) })
    })
    const missing = useEffectEvent(() => onMissing())

    useEffect(() => {
        let cancelled = false
        materialApi.get(materialId).then(
            (loaded) => {
                if (!cancelled) openDoc(loaded)
            },
            (error: unknown) => {
                if (cancelled) return
                if (error instanceof ApiError && error.status === 404) {
                    missing()
                    return
                }
                console.error('Failed to load material:', error)
                setDocFailed(true)
            }
        )
        return () => {
            cancelled = true
        }
    }, [materialId, docAttempt])

    useEffect(() => {
        if (!view || view.page || view.failed) return
        const { index, seq } = view
        let cancelled = false
        cache.fetch(index).then(
            (loaded) => {
                if (!cancelled) setView((shown) => (shown?.seq === seq ? { ...shown, page: loaded } : shown))
            },
            (error: unknown) => {
                if (cancelled || isAbortError(error)) return
                if (error instanceof ApiError && error.status === 404) {
                    missing()
                    return
                }
                console.error('Failed to load material page:', error)
                setView((shown) => (shown?.seq === seq ? { ...shown, failed: true } : shown))
            }
        )
        return () => {
            cancelled = true
        }
    }, [view, cache])

    // The next page is fetched while this one is read.
    const shownIndex = page?.index ?? null
    useEffect(() => {
        if (!doc || shownIndex === null || shownIndex + 1 >= doc.pages.length) return
        cache.fetch(shownIndex + 1).catch(() => undefined)
    }, [doc, shownIndex, cache])

    useEffect(() => () => cache.clear(), [cache])

    // The save also runs from a timer and as the reader closes, so it reaches the list through a ref.
    const reportReadOffsetRef = useRef(onReadOffsetChange)
    useEffect(() => {
        reportReadOffsetRef.current = onReadOffsetChange
    }, [onReadOffsetChange])
    const flushPosition = useCallback(() => {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        if (!dirtyRef.current) return
        dirtyRef.current = false
        const offset = positionRef.current
        if (offset === savedPositionRef.current) return
        savedPositionRef.current = offset
        reportReadOffsetRef.current(offset)
        materialApi.update(materialId, { readOffset: offset }).catch((error: unknown) => {
            console.error('Failed to save the reading position:', error)
        })
    }, [materialId])

    useEffect(() => () => flushPosition(), [flushPosition])

    const handleScroll = () => {
        const scroller = scrollerRef.current
        if (!scroller || !page) return
        const fromCode = codeScrollRef.current
        codeScrollRef.current = null
        if (fromCode !== null && Math.abs(scroller.scrollTop - fromCode) < 1) return
        positionRef.current = offsetInPage(page, scrollRatio(scroller))
        dirtyRef.current = true
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(flushPosition, SAVE_DELAY_MS)
    }

    // Marks every match of the query on the page, and the hit the author went to.
    useLayoutEffect(() => {
        const content = contentRef.current
        if (!content || !page || !markQuery) {
            rangesRef.current = []
            return
        }
        const ranges = findMatchRanges(content, markQuery)
        rangesRef.current = ranges
        showMatchHighlights(ranges, currentOrdinal === null ? null : rangeForOrdinal(ranges, currentOrdinal))
        return clearMatchHighlights
    }, [page, markQuery, currentOrdinal])

    // Scrolls a page that has just been shown to where the move asked for. Runs after the marks,
    // which a move to a search hit scrolls to.
    useLayoutEffect(() => {
        const scroller = scrollerRef.current
        const content = contentRef.current
        if (!view?.page || !doc || !scroller || !content || appliedSeqRef.current === view.seq) return
        appliedSeqRef.current = view.seq
        const shown = view.page
        const scroll = view.scroll
        const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
        let top = 0
        if (scroll.kind === 'ratio') {
            top = scroll.ratio * max
        } else if (scroll.kind === 'heading') {
            const element = headingElement(content, doc, shown, scroll.heading)
            if (element) top = topWithin(scroller, element) - 12
        } else if (scroll.kind === 'hit') {
            const range = rangeForOrdinal(rangesRef.current, scroll.ordinal)
            if (range) {
                const rect = range.getBoundingClientRect()
                top = scroller.scrollTop + rect.top - scroller.getBoundingClientRect().top - (scroller.clientHeight - rect.height) / 2
            } else if (scroll.offsetInPage !== undefined) {
                top = ratioInPage({ start: 0, end: shown.end - shown.start }, scroll.offsetInPage) * max
            }
        }
        scroller.scrollTop = Math.max(0, Math.min(max, top))
        codeScrollRef.current = scroller.scrollTop
        if (scroll.kind === 'ratio') return
        // A move to another page, a heading or a hit is where the author now reads.
        positionRef.current = offsetInPage(shown, scrollRatio(scroller))
        dirtyRef.current = true
        flushPosition()
    }, [view, doc, flushPosition])

    const headingLines = useMemo(() => {
        const lines = new Map<number, number>()
        if (!doc || doc.format !== 'text' || !page) return lines
        const starts = lineStarts(page.text)
        for (const heading of doc.headings) {
            if (heading.pageIndex === page.index) lines.set(lineIndexAt(starts, heading.start - page.start), heading.level)
        }
        return lines
    }, [doc, page])

    const focusPage = () => scrollerRef.current?.focus({ preventScroll: true })

    const goToPage = (index: number) => {
        setContents(null)
        showPage(index, { kind: 'top' })
    }

    const toggleContents = () => {
        if (contents) {
            setContents(null)
            return
        }
        if (doc) setContents({ current: headingIndexAt(doc.headings, positionRef.current) })
    }

    const pickHeading = (index: number) => {
        const heading = doc?.headings[index]
        if (!heading) return
        setContents(null)
        showPage(heading.pageIndex, { kind: 'heading', heading: index })
        focusPage()
    }

    const closeSearch = () => {
        search.close()
        setCurrentMark(null)
        focusPage()
    }

    const quote = (text: string) => {
        if (!doc) return
        const name = doc.name || t('infoPanel.materials.reader.untitled')
        const title = pageInfo?.title ?? ''
        const intro = title
            ? t('infoPanel.materials.reader.quoteIntroWithTitle', { name, title })
            : t('infoPanel.materials.reader.quoteIntro', { name })
        window.getSelection()?.removeAllRanges()
        useInfoPanelStore.getState().insertIntoAgentComposer(novelId, buildMaterialQuote(intro, text))
    }

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.nativeEvent.isComposing) return
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
            if (!doc || doc.pages.length === 0) return
            event.preventDefault()
            event.stopPropagation()
            search.openSearch()
            return
        }
        if (event.key !== 'Escape') return
        if (contents && (contentsBoxRef.current?.contains(event.target as Node) || !search.open)) {
            setContents(null)
            focusPage()
        } else if (search.open) {
            closeSearch()
        } else {
            return
        }
        event.preventDefault()
        event.stopPropagation()
    }

    const name = doc ? doc.name || t('infoPanel.materials.reader.untitled') : ''
    const hasPages = Boolean(doc && doc.pages.length > 0)
    const hasHeadings = Boolean(doc && doc.headings.length > 0)
    const shownTitle = pageInfo ? pageTitle(pageInfo) : ''
    const percent = doc && pageInfo ? (doc.charCount > 0 ? Math.round((pageInfo.end / doc.charCount) * 100) : 100) : 0

    let body: ReactNode
    if (!doc) {
        body = docFailed ? (
            <ReaderNotice
                text={t('infoPanel.materials.reader.loadError')}
                actionLabel={t('infoPanel.materials.reader.retry')}
                onAction={() => {
                    setDocFailed(false)
                    setDocAttempt((count) => count + 1)
                }}
            />
        ) : (
            <ReaderSpinner label={t('infoPanel.materials.reader.loading')} />
        )
    } else if (!hasPages) {
        body = <ReaderNotice text={t('infoPanel.materials.reader.empty')} />
    } else if (view?.failed) {
        body = (
            <ReaderNotice
                text={t('infoPanel.materials.reader.pageLoadError')}
                actionLabel={t('infoPanel.materials.reader.retry')}
                onAction={() => setView((shown) => (shown ? { ...shown, failed: false } : shown))}
            />
        )
    } else if (!page) {
        body = <ReaderSpinner label={t('infoPanel.materials.reader.loading')} />
    } else {
        body = (
            <div className="px-4 py-3">
                {pageInfo && pageInfo.partCount > 1 && shownTitle && (
                    <div className="mb-2 select-none truncate text-xs text-muted-foreground">{shownTitle}</div>
                )}
                <div ref={contentRef}>
                    {page.text && (doc.format === 'markdown'
                        ? <MaterialMarkdownPage text={page.text} />
                        : <MaterialTextPage text={page.text} headingLines={headingLines} />)}
                </div>
                {!page.text && <div className="text-sm text-muted-foreground">{t('infoPanel.materials.reader.empty')}</div>}
            </div>
        )
    }

    return (
        <div className="flex h-full min-h-0 flex-col" onKeyDown={handleKeyDown}>
            <style href="onw-material-highlight" precedence="default">{MATERIAL_HIGHLIGHT_CSS}</style>
            <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1.5">
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    onClick={onBack}
                    title={t('infoPanel.materials.reader.back')}
                    aria-label={t('infoPanel.materials.reader.back')}
                >
                    <ArrowLeft className="h-4 w-4" />
                </Button>
                <div className="min-w-0 flex-1 truncate px-1 text-sm font-medium" title={name}>
                    {name}
                </div>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className={cn('h-7 w-7 shrink-0', contents && 'bg-accent text-accent-foreground')}
                    disabled={!hasHeadings}
                    aria-pressed={contents !== null}
                    onClick={toggleContents}
                    title={t(doc && !hasHeadings ? 'infoPanel.materials.reader.noHeadings' : 'infoPanel.materials.reader.contents')}
                    aria-label={t('infoPanel.materials.reader.contents')}
                >
                    <TableOfContents className="h-4 w-4" />
                </Button>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className={cn('h-7 w-7 shrink-0', search.open && 'bg-accent text-accent-foreground')}
                    disabled={!hasPages}
                    aria-pressed={search.open}
                    onClick={() => (search.open ? closeSearch() : search.openSearch())}
                    title={t('infoPanel.materials.reader.search')}
                    aria-label={t('infoPanel.materials.reader.search')}
                >
                    <Search className="h-4 w-4" />
                </Button>
            </div>

            {search.open && doc && <MaterialSearchBar search={search} pages={doc.pages} onClose={closeSearch} />}

            <div ref={areaRef} className="relative min-h-0 flex-1">
                <div ref={scrollerRef} tabIndex={-1} onScroll={handleScroll} className="absolute inset-0 overflow-y-auto outline-none">
                    {body}
                </div>
                {contents && doc && (
                    <div ref={contentsBoxRef} className="absolute inset-0 z-10">
                        <MaterialContents headings={doc.headings} current={contents.current} onPick={pickHeading} />
                    </div>
                )}
                {page && view && !contents && (
                    <MaterialSelectionToolbar key={view.seq} contentRef={contentRef} scrollerRef={scrollerRef} areaRef={areaRef} onQuote={quote} />
                )}
            </div>

            {doc && hasPages && view && (
                <div className="flex shrink-0 items-center gap-1 border-t px-2 py-1">
                    <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 gap-0.5 pl-1 pr-2 text-xs"
                        disabled={view.index === 0}
                        onClick={() => goToPage(view.index - 1)}
                    >
                        <ChevronLeft className="h-4 w-4" />
                        {t('infoPanel.materials.reader.prevPage')}
                    </Button>
                    <div className="min-w-0 flex-1 truncate text-center text-xs tabular-nums text-muted-foreground" title={shownTitle || undefined}>
                        {t('infoPanel.materials.reader.pageLabel', { page: view.index + 1, count: doc.pages.length, percent })}
                    </div>
                    <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 shrink-0 gap-0.5 pl-2 pr-1 text-xs"
                        disabled={view.index >= doc.pages.length - 1}
                        onClick={() => goToPage(view.index + 1)}
                    >
                        {t('infoPanel.materials.reader.nextPage')}
                        <ChevronRight className="h-4 w-4" />
                    </Button>
                </div>
            )}
        </div>
    )
}

function scrollRatio(scroller: HTMLElement): number {
    const max = scroller.scrollHeight - scroller.clientHeight
    return max > 0 ? scroller.scrollTop / max : 0
}

function topWithin(scroller: HTMLElement, element: HTMLElement): number {
    return scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

function normalizeText(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
}

/**
 * The element of a heading on the shown page. Plain text knows its line; rendered Markdown is
 * searched by order, preferring the heading whose text agrees nearest to that order.
 */
function headingElement(content: HTMLElement, doc: MaterialDocument, page: MaterialPage, headingIndex: number): HTMLElement | null {
    const heading = doc.headings[headingIndex]
    if (!heading || heading.pageIndex !== page.index) return null
    if (doc.format === 'text') {
        const line = lineIndexAt(lineStarts(page.text), heading.start - page.start)
        return content.querySelector<HTMLElement>(`[data-line="${line}"]`)
    }
    const order = doc.headings.filter((item) => item.pageIndex === page.index).indexOf(heading)
    const elements = Array.from(content.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
    const wanted = normalizeText(heading.title)
    let best: HTMLElement | null = null
    let bestDistance = Infinity
    for (let index = 0; index < elements.length; index += 1) {
        if (normalizeText(elements[index].textContent ?? '') !== wanted) continue
        const distance = Math.abs(index - order)
        if (distance < bestDistance) {
            best = elements[index]
            bestDistance = distance
        }
    }
    return best ?? elements[order] ?? null
}

/** Plain text as written, a block per line so matches are found line by line as the server counts them. */
const MaterialTextPage = memo(function MaterialTextPage({ text, headingLines }: { text: string; headingLines: ReadonlyMap<number, number> }) {
    const lines = useMemo(() => text.split('\n'), [text])
    return (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
            {lines.map((line, index) => {
                const level = headingLines.get(index)
                return (
                    <div
                        key={index}
                        data-line={index}
                        className={level === undefined ? undefined : cn('font-semibold', level <= 1 && 'text-base', index === 0 ? 'mb-3' : 'mb-1 mt-4')}
                    >
                        {line || <br />}
                    </div>
                )
            })}
        </div>
    )
})

const MaterialMarkdownPage = memo(function MaterialMarkdownPage({ text }: { text: string }) {
    const blocks = useMemo(() => renderMarkdown(text), [text])
    return <ImageViewerBoundary className="onw-md text-sm leading-relaxed">{blocks}</ImageViewerBoundary>
})

function ReaderSpinner({ label }: { label: string }) {
    return (
        <div className="flex items-center justify-center py-10 text-muted-foreground" role="status" aria-label={label}>
            <Loader2 className="h-4 w-4 animate-spin" />
        </div>
    )
}

function ReaderNotice({ text, actionLabel, onAction }: { text: string; actionLabel?: string; onAction?: () => void }) {
    return (
        <div className="p-4">
            <div className="flex flex-col items-center gap-2 rounded-md border bg-muted/20 p-4 text-center text-sm text-muted-foreground">
                <span>{text}</span>
                {actionLabel && onAction && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onAction}>
                        {actionLabel}
                    </Button>
                )}
            </div>
        </div>
    )
}
