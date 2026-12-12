'use client'

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, ChevronUp, Loader2, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MaterialHitSnippet } from '@/components/editor/material-hit-snippet'
import { useSearchQuery } from '@/hooks/use-search-query'
import { ApiError, materialApi } from '@/lib/api'
import { MATERIAL_SEARCH_PAGE_SIZE, MATERIAL_SEARCH_QUERY_MAX_LENGTH, type MaterialPageInfo, type MaterialSearchHit } from '@/lib/materials'
import { cn } from '@/lib/utils'
import { hitAt, isAbortError, pageTitle, searchListParts, searchWindowStart, type SearchWindows } from './material-reader-utils'

/** The matches of one query, as far as they have been loaded. `id` tells one search request from the next. */
type SearchResults = {
    id: number
    query: string
    total: number
    fromIndex: number | null
    windows: SearchWindows
}

type Direction = 1 | -1

interface MaterialSearchOptions {
    materialId: string
    /** Open with this query and, once the matches are counted, count from this hit on its page. */
    initialTarget: { query: string; ordinalInPage: number } | null
    /** False until the material is loaded. */
    enabled: boolean
    /** Where the author is reading: the matches are counted from here. */
    from: number
    onGoToHit: (hit: MaterialSearchHit, query: string) => void
    onMissing: () => void
}

/**
 * The reader's search: the box, the matches the server found, and which one the author is on.
 * Typing only counts and lists matches; stepping (Enter, the arrows, a row) moves the page.
 */
export function useMaterialSearch({ materialId, initialTarget, enabled, from, onGoToHit, onMissing }: MaterialSearchOptions) {
    const [open, setOpen] = useState(initialTarget !== null)
    const box = useSearchQuery(initialTarget?.query ?? '')
    const query = box.query
    const [results, setResults] = useState<SearchResults | null>(null)
    const [failedQuery, setFailedQuery] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [active, setActive] = useState<{ resultId: number; index: number } | null>(null)
    const [folded, setFolded] = useState(false)
    // Counts the times the box was asked for, so the bar focuses it each time.
    const [focusRequest, setFocusRequest] = useState(0)
    const requestIdRef = useRef(0)
    const generationRef = useRef<{ id: number; controller: AbortController } | null>(null)
    const windowLoadsRef = useRef(new Map<string, Promise<MaterialSearchHit[] | null>>())
    // Enter pressed before the matches for what is typed have arrived: step once they do.
    const pendingStepRef = useRef<{ query: string; direction: Direction } | null>(null)
    const latestStepRef = useRef<{ resultId: number; index: number } | null>(null)
    const initialTargetRef = useRef(initialTarget)

    const current = open && query && results?.query === query ? results : null
    const failed = open && Boolean(query) && !current && failedQuery === query
    const loading = open && Boolean(query) && !current && !failed
    const activeIndex = current && active?.resultId === current.id ? active.index : null

    const loadWindow = (target: SearchResults, offset: number, limit = MATERIAL_SEARCH_PAGE_SIZE) => {
        const key = `${target.id}:${offset}`
        const pending = windowLoadsRef.current.get(key)
        if (pending) return pending
        const generation = generationRef.current
        if (generation?.id !== target.id) return Promise.resolve(null)
        const request = materialApi
            .search(materialId, target.query, { offset, limit, signal: generation.controller.signal })
            .then((result) => {
                setResults((shown) => shown?.id === target.id
                    ? { ...shown, total: result.total, windows: { ...shown.windows, [result.offset]: result.hits } }
                    : shown)
                return result.hits
            })
            .catch((error: unknown) => {
                if (!isAbortError(error)) console.error('Failed to load material search results:', error)
                return null
            })
            .finally(() => windowLoadsRef.current.delete(key))
        windowLoadsRef.current.set(key, request)
        return request
    }

    const goToIndex = (target: SearchResults, index: number) => {
        setActive({ resultId: target.id, index })
        latestStepRef.current = { resultId: target.id, index }
        const hit = hitAt(target.windows, index)
        if (hit) {
            onGoToHit(hit, target.query)
            return
        }
        const start = searchWindowStart(index)
        void loadWindow(target, start).then((hits) => {
            const latest = latestStepRef.current
            const loaded = hits?.[index - start]
            if (loaded && latest?.resultId === target.id && latest.index === index) onGoToHit(loaded, target.query)
        })
    }

    const stepIn = (target: SearchResults, currentIndex: number | null, direction: Direction) => {
        const { total } = target
        if (total === 0) return
        // The first step after a new query starts where the author is reading, not at the first match.
        const start = target.fromIndex ?? 0
        const index = currentIndex === null
            ? (direction === 1 ? start : start - 1 + total) % total
            : (currentIndex + direction + total) % total
        goToIndex(target, index)
    }

    const handleResults = useEffectEvent((next: SearchResults) => {
        setResults(next)
        setFailedQuery(null)
        // The reader opened at a hit: the first match from its page on is that page's first one.
        let opened: number | null = null
        const target = initialTargetRef.current
        if (target && target.query.trim() === next.query) {
            initialTargetRef.current = null
            if (next.fromIndex !== null && next.total > 0) {
                opened = Math.min(next.total - 1, next.fromIndex + target.ordinalInPage)
                setActive({ resultId: next.id, index: opened })
            }
        }
        const pending = pendingStepRef.current
        if (pending?.query === next.query) {
            pendingStepRef.current = null
            stepIn(next, opened, pending.direction)
        }
    })
    const readFrom = useEffectEvent(() => from)
    const handleMissing = useEffectEvent(() => onMissing())

    useEffect(() => {
        if (!enabled || !open || !query) return
        const id = ++requestIdRef.current
        const controller = new AbortController()
        generationRef.current = { id, controller }
        materialApi.search(materialId, query, { from: readFrom(), limit: MATERIAL_SEARCH_PAGE_SIZE, signal: controller.signal }).then(
            (result) => handleResults({ id, query, total: result.total, fromIndex: result.fromIndex, windows: { [result.offset]: result.hits } }),
            (error: unknown) => {
                if (controller.signal.aborted || isAbortError(error)) return
                if (error instanceof ApiError && error.status === 404) {
                    handleMissing()
                    return
                }
                console.error('Failed to search material:', error)
                setFailedQuery(query)
            }
        )
        return () => controller.abort()
    }, [enabled, open, query, materialId, attempt])

    const step = (direction: Direction) => {
        const typed = box.value.trim()
        if (!typed) return
        if (typed !== query || !current) {
            pendingStepRef.current = { query: typed, direction }
            // The box is ahead of the search: search for it now instead of after the pause.
            if (typed !== query) box.setValue(box.value)
            return
        }
        stepIn(current, activeIndex, direction)
    }

    return {
        open,
        box,
        focusRequest,
        query,
        current,
        loading,
        failed,
        activeIndex,
        folded,
        setFolded,
        openSearch: () => {
            setOpen(true)
            setFocusRequest((count) => count + 1)
        },
        close: () => {
            setOpen(false)
            setResults(null)
            setActive(null)
            setFailedQuery(null)
            pendingStepRef.current = null
            latestStepRef.current = null
        },
        retry: () => {
            setFailedQuery(null)
            setAttempt((count) => count + 1)
        },
        step,
        pick: (index: number) => {
            if (current) goToIndex(current, index)
        },
        loadResults: (offset: number, limit?: number) => {
            if (current) void loadWindow(current, offset, limit)
        },
    }
}

export type MaterialSearch = ReturnType<typeof useMaterialSearch>

interface MaterialSearchBarProps {
    search: MaterialSearch
    pages: readonly MaterialPageInfo[]
    onClose: () => void
}

/** The search box with its count and arrows, and the list of matches under it. */
export function MaterialSearchBar({ search, pages, onClose }: MaterialSearchBarProps) {
    const t = useTranslations('editor')
    const { current, activeIndex, focusRequest } = search
    const total = current?.total ?? 0
    const inputRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (focusRequest === 0) return
        inputRef.current?.focus()
        inputRef.current?.select()
    }, [focusRequest])

    return (
        <div className="shrink-0 border-b">
            <div className="flex items-center gap-1 px-2 py-1.5">
                <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        ref={inputRef}
                        {...search.box.inputProps}
                        maxLength={MATERIAL_SEARCH_QUERY_MAX_LENGTH}
                        onKeyDown={(event) => {
                            if (event.nativeEvent.isComposing || event.key !== 'Enter') return
                            event.preventDefault()
                            search.step(event.shiftKey ? -1 : 1)
                        }}
                        placeholder={t('infoPanel.materials.reader.searchPlaceholder')}
                        aria-label={t('infoPanel.materials.reader.searchPlaceholder')}
                        className="h-7 pl-7 text-sm"
                    />
                </div>
                {search.query && (
                    <span className="shrink-0 px-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
                        {search.loading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label={t('infoPanel.materials.reader.searching')} />
                        ) : search.failed ? (
                            <button type="button" className="text-destructive underline-offset-2 hover:underline" onClick={search.retry}>
                                {t('infoPanel.materials.reader.searchFailed')}
                            </button>
                        ) : total === 0 ? (
                            t('infoPanel.materials.reader.noMatch')
                        ) : activeIndex === null ? (
                            t('infoPanel.materials.reader.matchCount', { total })
                        ) : (
                            t('infoPanel.materials.reader.matchPosition', { current: activeIndex + 1, total })
                        )}
                    </span>
                )}
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    disabled={total === 0}
                    onClick={() => search.step(-1)}
                    title={t('infoPanel.materials.reader.prevMatch')}
                    aria-label={t('infoPanel.materials.reader.prevMatch')}
                >
                    <ChevronUp className="h-4 w-4" />
                </Button>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    disabled={total === 0}
                    onClick={() => search.step(1)}
                    title={t('infoPanel.materials.reader.nextMatch')}
                    aria-label={t('infoPanel.materials.reader.nextMatch')}
                >
                    <ChevronDown className="h-4 w-4" />
                </Button>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    disabled={total === 0}
                    aria-pressed={!search.folded}
                    onClick={() => search.setFolded(!search.folded)}
                    title={t(search.folded ? 'infoPanel.materials.reader.showResults' : 'infoPanel.materials.reader.hideResults')}
                    aria-label={t(search.folded ? 'infoPanel.materials.reader.showResults' : 'infoPanel.materials.reader.hideResults')}
                >
                    {search.folded ? <ChevronsUpDown className="h-4 w-4" /> : <ChevronsDownUp className="h-4 w-4" />}
                </Button>
                <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0"
                    onClick={onClose}
                    title={t('infoPanel.materials.reader.closeSearch')}
                    aria-label={t('infoPanel.materials.reader.closeSearch')}
                >
                    <X className="h-4 w-4" />
                </Button>
            </div>
            {current && total > 0 && !search.folded && (
                <MaterialSearchResults
                    windows={current.windows}
                    total={total}
                    activeIndex={activeIndex}
                    pages={pages}
                    onPick={search.pick}
                    onLoad={search.loadResults}
                />
            )}
        </div>
    )
}

interface MaterialSearchResultsProps {
    windows: SearchWindows
    total: number
    activeIndex: number | null
    pages: readonly MaterialPageInfo[]
    onPick: (index: number) => void
    onLoad: (offset: number, limit?: number) => void
}

function MaterialSearchResults({ windows, total, activeIndex, pages, onPick, onLoad }: MaterialSearchResultsProps) {
    const t = useTranslations('editor')
    const listRef = useRef<HTMLDivElement>(null)
    const parts = useMemo(() => searchListParts(windows, total), [windows, total])
    const loadAfter = useEffectEvent((offset: number) => onLoad(offset))

    // The list loads on as its end, or a stretch not loaded yet, scrolls into view.
    useEffect(() => {
        const list = listRef.current
        if (!list) return
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) loadAfter(Number((entry.target as HTMLElement).dataset.loadFrom))
            }
        }, { root: list, rootMargin: '0px 0px 160px 0px' })
        list.querySelectorAll('[data-load-from]').forEach((element) => observer.observe(element))
        return () => observer.disconnect()
    }, [parts])

    // The row of the hit the author is on stays in view.
    useLayoutEffect(() => {
        const list = listRef.current
        if (!list || activeIndex === null) return
        const row = list.querySelector<HTMLElement>(`[data-hit-index="${activeIndex}"]`)
        if (!row) return
        const top = row.offsetTop
        const bottom = top + row.offsetHeight
        if (top < list.scrollTop) list.scrollTop = top
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
    }, [activeIndex, parts])

    return (
        <div ref={listRef} className="relative max-h-[min(14rem,35dvh)] overflow-y-auto border-t py-1">
            {parts.map((part) => {
                if (part.kind === 'gap') {
                    // Matches before the first loaded ones: loaded when asked, so the rows in view do not jump.
                    if (part.from === 0) {
                        const offset = Math.max(0, part.to - MATERIAL_SEARCH_PAGE_SIZE)
                        return (
                            <button
                                key={`gap-${part.from}`}
                                type="button"
                                className="block w-full px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                                onClick={() => onLoad(offset, part.to - offset)}
                            >
                                {t('infoPanel.materials.reader.earlierResults', { count: part.to })}
                            </button>
                        )
                    }
                    return (
                        <div key={`gap-${part.from}`} data-load-from={part.from} className="flex justify-center py-1.5 text-muted-foreground">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        </div>
                    )
                }
                return part.hits.map((hit, offset) => {
                    const index = part.start + offset
                    const info = pages[hit.pageIndex]
                    const title = (info ? pageTitle(info) : hit.pageTitle) || t('infoPanel.materials.reader.pageNumber', { page: hit.pageIndex + 1 })
                    return (
                        <button
                            key={index}
                            type="button"
                            data-hit-index={index}
                            aria-current={index === activeIndex ? 'true' : undefined}
                            className={cn(
                                'block w-full px-3 py-1.5 text-left [contain-intrinsic-size:auto_3rem] [content-visibility:auto] hover:bg-accent/60',
                                index === activeIndex && 'bg-accent hover:bg-accent'
                            )}
                            onClick={() => onPick(index)}
                        >
                            <div className="truncate text-xs text-muted-foreground">{title}</div>
                            <div className="line-clamp-2 text-xs leading-5 text-foreground">
                                <MaterialHitSnippet hit={hit} />
                            </div>
                        </button>
                    )
                })
            })}
        </div>
    )
}
