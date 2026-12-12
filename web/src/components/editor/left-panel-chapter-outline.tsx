'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { outlineApi, type Chapter, type Outline, type OutlineCreatePayload, type OutlineSummary } from '@/lib/api'
import { countMarkdownWords } from '@/lib/markdown/plain-text'
import {
    PanelEmpty,
    PanelLoading,
    PanelRow,
    PanelRowNumber,
    PanelScroll,
    PanelSearch,
    PanelSectionHeader,
    PanelToolbar,
} from '@/components/editor/panel-list'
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
import {
    FLOATING_PANEL_KICKER,
    FloatingPanel,
    FloatingPanelBar,
    FloatingPanelBarButton,
    FloatingPanelBody,
    FloatingPanelFooter,
    FloatingPanelFooterButton,
    FloatingPanelTitle,
} from '@/components/editor/floating-panel'
import { NoteEditor } from '@/components/editor/note-editor/note-editor'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { buildTermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import type { AnchorRect } from '@/components/editor/terms/types'
import { getAnchorRect } from '@/components/editor/terms/utils'
import { RevisionHistoryDialog } from '@/components/editor/history/revision-history-dialog'
import {
    NOVEL_REFRESH_REQUESTED_EVENT,
    type NovelRefreshRequestedEventDetail,
} from '@/lib/novel-refresh-events'
import { Copy, History, Loader2, Trash2 } from 'lucide-react'

type OutlineTarget =
    | { kind: 'act'; actNumber: number }
    | { kind: 'chapter'; chapterId: string }

interface LeftPanelChapterOutlineProps {
    novelId?: string
    isCompact: boolean
    chapters: Chapter[]
    actNumbers: number[]
    expandedActs: Set<number>
    chaptersByAct: Record<number, Chapter[]>
    onToggleAct: (actNumber: number) => void
    getActDisplayTitle: (actNumber: number) => string
    getGlobalChapterIndex: (chapterId: string) => number
    requestedOpenOutlineTarget?: OutlineTarget | null
    onRequestedOpenOutlineHandled?: () => void
}

export function LeftPanelChapterOutline({
    novelId,
    isCompact,
    chapters,
    actNumbers,
    expandedActs,
    chaptersByAct,
    onToggleAct,
    getActDisplayTitle,
    getGlobalChapterIndex,
    requestedOpenOutlineTarget,
    onRequestedOpenOutlineHandled,
}: LeftPanelChapterOutlineProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const locale = useLocale()

    const rootRef = useRef<HTMLDivElement | null>(null)
    const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null)

    const [outlines, setOutlines] = useState<OutlineSummary[]>([])
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const [searchQuery, setSearchQuery] = useState('')
    const normalizedQuery = searchQuery.trim().toLowerCase()
    const isSearching = normalizedQuery.length > 0

    const [openOutlineId, setOpenOutlineId] = useState<string | null>(null)
    const openOutlineIdRef = useRef<string | null>(null)
    openOutlineIdRef.current = openOutlineId

    const openOutlineFromList = useMemo(
        () => outlines.find((outline) => outline.id === openOutlineId) ?? null,
        [openOutlineId, outlines]
    )

    const [openOutlineDetails, setOpenOutlineDetails] = useState<Outline | null>(null)
    const [detailsLoading, setDetailsLoading] = useState(false)

    const openOutlineSummary = useMemo(() => {
        if (openOutlineDetails && openOutlineDetails.id === openOutlineId) return openOutlineDetails
        return openOutlineFromList
    }, [openOutlineDetails, openOutlineFromList, openOutlineId])

    const [draftContent, setDraftContent] = useState('')
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [copied, setCopied] = useState(false)
    const copyTimerRef = useRef<NodeJS.Timeout | null>(null)

    const termEntries = useStoredTermEntries(novelId)
    const termMentionMatcher = useMemo(() => buildTermMentionMatcher(termEntries), [termEntries])
    const termEntriesById = useMemo(() => new Map(termEntries.map((entry) => [entry.id, entry] as const)), [termEntries])
    const [mentionPreview, setMentionPreview] = useState<{ termId: string; anchorEl: HTMLElement } | null>(null)
    const handleTermMentionClick = useCallback((termId: string, anchorEl: HTMLElement) => {
        setMentionPreview((prev) => {
            if (prev?.termId === termId && prev.anchorEl === anchorEl) return null
            return { termId, anchorEl }
        })
    }, [])
    const mentionPreviewEntry = useMemo(() => {
        if (!mentionPreview) return null
        return termEntriesById.get(mentionPreview.termId) ?? null
    }, [mentionPreview, termEntriesById])

    const saveTimerRef = useRef<NodeJS.Timeout | null>(null)
    const pendingUpdatesRef = useRef<Partial<Pick<Outline, 'content'>> | null>(null)

    const historyItems = openOutlineDetails?.history ?? []
    const draftMarkdown = draftContent.trim()
    const draftWordCount = useMemo(() => countMarkdownWords(draftContent), [draftContent])

    const titleForOutline = useMemo(() => {
        if (!openOutlineSummary) return ''
        if (openOutlineSummary.type === 'ACT') {
            const actNumber = openOutlineSummary.actNumber ?? 1
            return getActDisplayTitle(actNumber)
        }
        const chapterId = openOutlineSummary.chapterId
        const chapter = chapterId ? chapters.find((c) => c.id === chapterId) : null
        return chapter?.title ?? ''
    }, [chapters, getActDisplayTitle, openOutlineSummary])

    const dateFormatter = useMemo(() => {
        try {
            return new Intl.DateTimeFormat(locale ? [locale, 'zh-Hans', 'zh', 'en'] : undefined, {
                year: 'numeric',
                month: 'short',
                day: '2-digit',
            })
        } catch {
            return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: '2-digit' })
        }
    }, [locale])

    useLayoutEffect(() => {
        const root = rootRef.current
        const aside = root?.closest('aside') as HTMLElement | null
        if (!aside) return

        const update = () => setAnchorRect(getAnchorRect(aside))
        update()

        const ro = new ResizeObserver(update)
        ro.observe(aside)
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)

        return () => {
            ro.disconnect()
            window.removeEventListener('resize', update)
            window.removeEventListener('scroll', update, true)
        }
    }, [])

    const reloadOutlines = useCallback(async () => {
        if (!novelId) return
        setLoading(true)
        setError(null)
        try {
            const items = await outlineApi.list(novelId)
            setOutlines(items)
        } catch (e) {
            console.error('Failed to load outlines:', e)
            setError(tCommon('operationFailed'))
        } finally {
            setLoading(false)
        }
    }, [novelId, tCommon])

    useEffect(() => {
        if (!novelId) return
        reloadOutlines()
    }, [novelId, reloadOutlines])

    useEffect(() => {
        if (!novelId) return
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<NovelRefreshRequestedEventDetail>).detail
            if (!detail || detail.novelId !== novelId) return
            void reloadOutlines()
        }

        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handler as EventListener)
        return () => window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handler as EventListener)
    }, [novelId, reloadOutlines])

    useEffect(() => {
        if (!openOutlineId) {
            setOpenOutlineDetails(null)
            setDetailsLoading(false)
            return
        }

        let canceled = false
        setDetailsLoading(true)
        outlineApi.get(openOutlineId)
            .then((detail) => {
                if (canceled) return
                setOpenOutlineDetails(detail)
            })
            .catch((e) => {
                console.error('Failed to load outline details:', e)
                if (canceled) return
                setOpenOutlineDetails(null)
            })
            .finally(() => {
                if (canceled) return
                setDetailsLoading(false)
            })

        return () => {
            canceled = true
        }
    }, [openOutlineId])

    useEffect(() => {
        if (!openOutlineDetails || openOutlineDetails.id !== openOutlineId) return
        setDraftContent(openOutlineDetails.content ?? '')
        setHistoryOpen(false)
        setCopied(false)
        setMentionPreview(null)
        if (copyTimerRef.current) {
            clearTimeout(copyTimerRef.current)
            copyTimerRef.current = null
        }
        pendingUpdatesRef.current = null
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
                saveTimerRef.current = null
            }
    }, [openOutlineDetails?.id, openOutlineId]) // eslint-disable-line react-hooks/exhaustive-deps

    const flushPendingSave = useCallback(async () => {
        const outlineId = openOutlineIdRef.current
        const updates = pendingUpdatesRef.current
        pendingUpdatesRef.current = null
        if (!outlineId || !updates || Object.keys(updates).length === 0) return

        setIsSaving(true)
        try {
            const updated = await outlineApi.update(outlineId, updates)
            setOutlines((prev) => prev.map((o) => (o.id === updated.id ? updated : o)))
            setOpenOutlineDetails((prev) => (prev?.id === updated.id ? updated : prev))
        } catch (e) {
            console.error('Failed to save outline:', e)
        } finally {
            setIsSaving(false)
        }
    }, [])

    const scheduleSave = useCallback((updates: Partial<Pick<Outline, 'content'>>) => {
        if (!openOutlineIdRef.current) return
        pendingUpdatesRef.current = { ...(pendingUpdatesRef.current ?? {}), ...updates }
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null
            flushPendingSave()
        }, 900)
    }, [flushPendingSave])

    const actOutlineByNumber = useMemo(() => {
        const map = new Map<number, OutlineSummary>()
        outlines.forEach((outline) => {
            if (outline.type !== 'ACT') return
            if (typeof outline.actNumber !== 'number') return
            map.set(outline.actNumber, outline)
        })
        return map
    }, [outlines])

    const chapterOutlineByChapterId = useMemo(() => {
        const map = new Map<string, OutlineSummary>()
        outlines.forEach((outline) => {
            if (outline.type !== 'CHAPTER') return
            if (!outline.chapterId) return
            map.set(outline.chapterId, outline)
        })
        return map
    }, [outlines])

    const actsToRender = useMemo(() => {
        const effectiveActs: number[] = []

        actNumbers.forEach((actNumber) => {
            const actTitle = getActDisplayTitle(actNumber).toLowerCase()
            const actTitleMatches = normalizedQuery ? actTitle.includes(normalizedQuery) : true

            const actOutline = actOutlineByNumber.get(actNumber) ?? null
            const chaptersWithOutlines = (chaptersByAct[actNumber] || []).filter((chapter) =>
                chapterOutlineByChapterId.has(chapter.id)
            )

            if (!actOutline && chaptersWithOutlines.length === 0) return

            if (!normalizedQuery) {
                effectiveActs.push(actNumber)
                return
            }

            const chapterMatches = chaptersWithOutlines.some((chapter) =>
                chapter.title.toLowerCase().includes(normalizedQuery)
            )

            if (actTitleMatches || chapterMatches) {
                effectiveActs.push(actNumber)
            }
        })

        return effectiveActs
    }, [actNumbers, actOutlineByNumber, chaptersByAct, chapterOutlineByChapterId, getActDisplayTitle, normalizedQuery])

    const openOutlineDialog = useCallback((outlineId: string) => {
        const currentId = openOutlineIdRef.current
        if (currentId && currentId !== outlineId) {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current)
                saveTimerRef.current = null
            }
            flushPendingSave().finally(() => setOpenOutlineId(outlineId))
            return
        }
        setOpenOutlineId(outlineId)
    }, [flushPendingSave])

    const closeOutlineDialog = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
        }

        flushPendingSave()

        setOpenOutlineId(null)
        setOpenOutlineDetails(null)
        setHistoryOpen(false)
        setCopied(false)
        if (copyTimerRef.current) {
            clearTimeout(copyTimerRef.current)
            copyTimerRef.current = null
        }
    }, [flushPendingSave])

    useEffect(() => {
        if (!openOutlineId) return

        const onPointerDownCapture = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null
            if (!target) return
            if (target.closest('[data-slot="dialog-content"]')) return
            if (target.closest('[data-slot="dialog-overlay"]')) return
            if (target.closest('[data-slot="alert-dialog-content"]')) return
            if (target.closest('[data-slot="alert-dialog-overlay"]')) return
            if (target.closest('[data-outline-floating-panel="true"]')) return
            if (target.closest('[data-note-editor-menu="true"], [data-editor-command-menu="true"]')) return
            if (target.closest('[data-outline-entry-trigger="true"]')) return
            void closeOutlineDialog()
        }

        document.addEventListener('pointerdown', onPointerDownCapture, true)
        return () => document.removeEventListener('pointerdown', onPointerDownCapture, true)
    }, [closeOutlineDialog, openOutlineId])

    useEffect(() => {
        if (!requestedOpenOutlineTarget || !novelId) return

        let canceled = false
        const run = async () => {
            const payload: OutlineCreatePayload =
                requestedOpenOutlineTarget.kind === 'act'
                    ? { type: 'ACT', actNumber: requestedOpenOutlineTarget.actNumber }
                    : { type: 'CHAPTER', chapterId: requestedOpenOutlineTarget.chapterId }

            try {
                const created = await outlineApi.create(novelId, payload)
                if (canceled) return
                setOutlines((prev) => {
                    if (prev.some((o) => o.id === created.id)) {
                        return prev.map((o) => (o.id === created.id ? created : o))
                    }
                    return [created, ...prev]
                })
                openOutlineDialog(created.id)
            } catch (e) {
                console.error('Failed to create outline:', e)
            } finally {
                onRequestedOpenOutlineHandled?.()
                void reloadOutlines()
            }
        }

        void run()
        return () => {
            canceled = true
        }
    }, [novelId, onRequestedOpenOutlineHandled, openOutlineDialog, reloadOutlines, requestedOpenOutlineTarget])

    const handleCopy = useCallback(async () => {
        if (!draftMarkdown) return
        try {
            await navigator.clipboard.writeText(draftMarkdown)
            setCopied(true)
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
            copyTimerRef.current = setTimeout(() => {
                copyTimerRef.current = null
                setCopied(false)
            }, 1400)
        } catch (e) {
            console.error('Failed to copy outline:', e)
        }
    }, [draftMarkdown])

    const handleDeleteOutline = useCallback(async (outlineId: string) => {
        try {
            await outlineApi.delete(outlineId)
            setOutlines((prev) => prev.filter((o) => o.id !== outlineId))
            if (openOutlineIdRef.current === outlineId) {
                closeOutlineDialog()
            }
        } catch (e) {
            console.error('Failed to delete outline:', e)
        } finally {
            void reloadOutlines()
        }
    }, [closeOutlineDialog, reloadOutlines])

    const restoreFromHistory = useCallback((value: string) => {
        setDraftContent(value)
        scheduleSave({ content: value })
    }, [scheduleSave])

    const showEmpty = !loading && actsToRender.length === 0
    const chapterNumberDigits = String(chapters.length).length

    return (
        <div ref={rootRef} className="flex flex-col min-h-0 flex-1">
            <PanelToolbar error={error}>
                <PanelSearch
                    placeholder={isCompact ? t('sidebar.searchCompact') : t('outlines.search')}
                    value={searchQuery}
                    onChange={setSearchQuery}
                />
            </PanelToolbar>

            <PanelScroll className="space-y-2">
                {loading && <PanelLoading label={tCommon('loading')} />}

                {actsToRender.map((actNum) => {
                    const actOutline = actOutlineByNumber.get(actNum) ?? null
                    const actTitle = getActDisplayTitle(actNum)

                    const rawChapters = chaptersByAct[actNum] || []
                    const chaptersWithOutlines = rawChapters
                        .filter((chapter) => chapterOutlineByChapterId.has(chapter.id))
                        .filter((chapter) => {
                            if (!normalizedQuery) return true
                            const actTitleMatches = actTitle.toLowerCase().includes(normalizedQuery)
                            if (actTitleMatches) return true
                            return chapter.title.toLowerCase().includes(normalizedQuery)
                        })

                    const isActExpanded = isSearching || expandedActs.has(actNum)
                    const outlineCount = (actOutline ? 1 : 0) + chaptersWithOutlines.length

                    return (
                        <section key={actNum}>
                            <PanelSectionHeader
                                label={actTitle}
                                title={actTitle}
                                count={outlineCount}
                                expanded={isActExpanded}
                                onToggle={() => {
                                    if (!isSearching) onToggleAct(actNum)
                                }}
                                // An act with an outline of its own opens it from its title.
                                onLabelClick={actOutline ? () => openOutlineDialog(actOutline.id) : undefined}
                                toggleLabel={isActExpanded ? t('sidebar.collapse') : t('sidebar.expand')}
                                selected={Boolean(actOutline) && actOutline?.id === openOutlineId}
                                data-outline-entry-trigger="true"
                            />

                            {isActExpanded && (
                                <div className="mt-0.5 space-y-px">
                                    {chaptersWithOutlines.map((chapter) => {
                                        const outline = chapterOutlineByChapterId.get(chapter.id) ?? null
                                        if (!outline) return null
                                        return (
                                            <PanelRow
                                                key={chapter.id}
                                                data-outline-entry-trigger="true"
                                                selected={outline.id === openOutlineId}
                                                leading={
                                                    <PanelRowNumber
                                                        value={getGlobalChapterIndex(chapter.id)}
                                                        digits={chapterNumberDigits}
                                                    />
                                                }
                                                title={chapter.title}
                                                tooltip={chapter.title}
                                                meta={outline.wordCount ? outline.wordCount.toLocaleString() : '—'}
                                                onSelect={() => openOutlineDialog(outline.id)}
                                            />
                                        )
                                    })}
                                </div>
                            )}
                        </section>
                    )
                })}

                {showEmpty && <PanelEmpty description={t('outlines.empty')} />}
            </PanelScroll>

            {openOutlineId && anchorRect && (
                <FloatingPanel
                    anchorRect={anchorRect}
                    label={t('outlines.panel.title')}
                    backLabel={t('outlines.panel.backToList')}
                    onClose={closeOutlineDialog}
                    data-outline-floating-panel="true"
                >
                    <FloatingPanelBody key={openOutlineId}>
                        <FloatingPanelBar
                            kicker={<span className={FLOATING_PANEL_KICKER}>{t('outlines.panel.title')}</span>}
                            meta={openOutlineSummary ? dateFormatter.format(new Date(openOutlineSummary.updatedAt)) : undefined}
                            actions={
                                <FloatingPanelBarButton
                                    label={tCommon('delete')}
                                    className="hover:text-destructive"
                                    onClick={() => setDeleteDialogOpen(true)}
                                    disabled={!openOutlineSummary}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </FloatingPanelBarButton>
                            }
                            onClose={closeOutlineDialog}
                            closeLabel={t('outlines.panel.close')}
                        />

                        <div className="shrink-0 px-5 pb-1 max-md:px-4">
                            <FloatingPanelTitle>{titleForOutline}</FloatingPanelTitle>
                        </div>

                        {openOutlineDetails && openOutlineDetails.id === openOutlineId ? (
                            <NoteEditor
                                bare
                                value={draftContent}
                                onChange={(next) => {
                                    setDraftContent(next)
                                    scheduleSave({ content: next })
                                }}
                                placeholder={t('outlines.contentPlaceholder')}
                                className="min-h-0 flex-1 overflow-hidden"
                                contentClassName="min-h-0 flex-1 overflow-auto"
                                termMentionMatcher={termMentionMatcher}
                                onTermMentionClick={handleTermMentionClick}
                            />
                        ) : (
                            <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                {tCommon('loading')}
                            </div>
                        )}

                        <FloatingPanelFooter
                            info={
                                <>
                                    <span>{draftWordCount.toLocaleString()} {tCommon(draftWordCount === 1 ? 'word' : 'words')}</span>
                                    <span className="text-muted-foreground/50">·</span>
                                    <span>{isSaving || Boolean(saveTimerRef.current) ? tCommon('saving') : tCommon('saved')}</span>
                                </>
                            }
                        >
                            <FloatingPanelFooterButton onClick={() => setHistoryOpen(true)} disabled={detailsLoading}>
                                <History className="h-3.5 w-3.5" />
                                {t('outlines.panel.history')}
                            </FloatingPanelFooterButton>
                            <FloatingPanelFooterButton onClick={handleCopy} disabled={!draftMarkdown}>
                                <Copy className="h-3.5 w-3.5" />
                                {copied ? t('outlines.panel.copied') : t('outlines.panel.copy')}
                            </FloatingPanelFooterButton>
                        </FloatingPanelFooter>
                    </FloatingPanelBody>
                </FloatingPanel>
            )}

            <TermMentionPreviewPopover
                novelId={novelId}
                open={Boolean(mentionPreview && mentionPreviewEntry)}
                anchorEl={mentionPreview?.anchorEl ?? null}
                entry={mentionPreviewEntry}
                onClose={() => setMentionPreview(null)}
            />

            <RevisionHistoryDialog
                open={historyOpen}
                onOpenChange={setHistoryOpen}
                currentValue={draftContent}
                historyItems={historyItems}
                onRestore={restoreFromHistory}
                title={t('outlines.history.title')}
                restoreLabel={t('outlines.history.restore')}
                closeLabel={t('outlines.history.close')}
                emptyLabel={t('outlines.history.empty')}
                editedByLabel={t('outlines.history.editedByYou')}
                markdown
            />

            <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('outlines.deleteDialog.title')}</AlertDialogTitle>
                        <AlertDialogDescription>{t('outlines.deleteDialog.description')}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => {
                                const outlineId = openOutlineIdRef.current
                                if (outlineId) void handleDeleteOutline(outlineId)
                                setDeleteDialogOpen(false)
                            }}
                        >
                            {tCommon('delete')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
