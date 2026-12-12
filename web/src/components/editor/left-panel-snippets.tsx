'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { snippetApi, type Snippet } from '@/lib/api'
import { countMarkdownWords, markdownToPlainText } from '@/lib/markdown/plain-text'
import { Button } from '@/components/ui/button'
import {
    PanelEmpty,
    PanelLoading,
    PanelRow,
    PanelRowAction,
    PanelScroll,
    PanelSearch,
    PanelSectionHeader,
    PanelToolbar,
    formatPanelDate,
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
    FloatingPanelTitleInput,
} from '@/components/editor/floating-panel'
import { NoteEditor } from '@/components/editor/note-editor/note-editor'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { buildTermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import type { AnchorRect } from '@/components/editor/terms/types'
import { getAnchorRect } from '@/components/editor/terms/utils'
import { SnippetHistoryDialog } from '@/components/editor/snippets/snippet-history-dialog'
import {
    NOVEL_REFRESH_REQUESTED_EVENT,
    type NovelRefreshRequestedEventDetail,
} from '@/lib/novel-refresh-events'
import { Copy, History, Loader2, Pin, PinOff, Plus, Trash2 } from 'lucide-react'

interface LeftPanelSnippetsProps {
    novelId?: string
    isCompact: boolean
    requestedOpenSnippetId?: string | null
    onRequestedOpenSnippetHandled?: () => void
}

function getSnippetDisplayTitle(snippet: Snippet, fallback: string) {
    const title = snippet.title?.trim()
    if (title) return title
    const content = markdownToPlainText(snippet.content)
    if (content) return content.split('\n')[0]?.trim() || fallback
    return fallback
}

const SNIPPET_PREVIEW_SOURCE_LENGTH = 600
const SNIPPET_PREVIEW_LENGTH = 80

/** The line under a snippet's title: its text from where the title leaves off. */
function getSnippetPreview(snippet: Snippet, title: string) {
    const text = markdownToPlainText(snippet.content.slice(0, SNIPPET_PREVIEW_SOURCE_LENGTH)).replace(/\s+/g, ' ').trim()
    const head = title.replace(/\s+/g, ' ').trim()
    const repeatsTitle = Boolean(head) && (text.startsWith(head) || head.startsWith(text))
    return (repeatsTitle ? text.slice(head.length).trim() : text).slice(0, SNIPPET_PREVIEW_LENGTH)
}

export function LeftPanelSnippets({
    novelId,
    isCompact,
    requestedOpenSnippetId,
    onRequestedOpenSnippetHandled,
}: LeftPanelSnippetsProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const locale = useLocale()

    const rootRef = useRef<HTMLDivElement | null>(null)
    const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null)

    const [snippets, setSnippets] = useState<Snippet[]>([])
    const [loading, setLoading] = useState(false)
    const [creating, setCreating] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const [searchQuery, setSearchQuery] = useState('')
    const normalizedQuery = searchQuery.trim().toLowerCase()

    const [openSnippetId, setOpenSnippetId] = useState<string | null>(null)
    const openSnippetIdRef = useRef<string | null>(null)
    openSnippetIdRef.current = openSnippetId

    const openSnippetFromList = useMemo(
        () => snippets.find((snippet) => snippet.id === openSnippetId) ?? null,
        [openSnippetId, snippets]
    )

    const [openSnippetDetails, setOpenSnippetDetails] = useState<Snippet | null>(null)
    const [detailsLoading, setDetailsLoading] = useState(false)

    const openSnippet = useMemo(() => {
        if (openSnippetDetails && openSnippetDetails.id === openSnippetId) return openSnippetDetails
        return openSnippetFromList
    }, [openSnippetDetails, openSnippetFromList, openSnippetId])

    const [draftTitle, setDraftTitle] = useState('')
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
    const pendingUpdatesRef = useRef<Partial<Pick<Snippet, 'title' | 'content'>> | null>(null)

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

    const reloadSnippets = useCallback(async () => {
        if (!novelId) return
        setLoading(true)
        setError(null)
        try {
            const items = await snippetApi.list(novelId)
            setSnippets(items)
        } catch (e) {
            console.error('Failed to load snippets:', e)
            setError(t('snippets.loadError'))
        } finally {
            setLoading(false)
        }
    }, [novelId, t])

    useEffect(() => {
        if (!novelId) return
        reloadSnippets()
    }, [novelId, reloadSnippets])

    useEffect(() => {
        if (!novelId) return
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<NovelRefreshRequestedEventDetail>).detail
            if (!detail || detail.novelId !== novelId) return
            void reloadSnippets()
        }

        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handler as EventListener)
        return () => window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, handler as EventListener)
    }, [novelId, reloadSnippets])

    useEffect(() => {
        if (!openSnippet) return
        setDraftTitle(openSnippet.title ?? '')
        setDraftContent(openSnippet.content ?? '')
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
    }, [openSnippet?.id]) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!openSnippetId) {
            setOpenSnippetDetails(null)
            setDetailsLoading(false)
            return
        }

        let canceled = false
        setDetailsLoading(true)
        snippetApi.get(openSnippetId)
            .then((detail) => {
                if (canceled) return
                setOpenSnippetDetails(detail)
            })
            .catch((e) => {
                console.error('Failed to load snippet details:', e)
                if (canceled) return
                setOpenSnippetDetails(null)
            })
            .finally(() => {
                if (canceled) return
                setDetailsLoading(false)
            })

        return () => {
            canceled = true
        }
    }, [openSnippetId])

    const flushPendingSave = useCallback(async () => {
        const snippetId = openSnippetIdRef.current
        const updates = pendingUpdatesRef.current
        pendingUpdatesRef.current = null
        if (!snippetId || !updates || Object.keys(updates).length === 0) return

        setIsSaving(true)
        try {
            const updated = await snippetApi.update(snippetId, updates)
            setSnippets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
            setOpenSnippetDetails((prev) => (prev?.id === updated.id ? updated : prev))
        } catch (e) {
            console.error('Failed to save snippet:', e)
        } finally {
            setIsSaving(false)
        }
    }, [])

    const scheduleSave = useCallback((updates: Partial<Pick<Snippet, 'title' | 'content'>>) => {
        if (!openSnippetIdRef.current) return
        pendingUpdatesRef.current = { ...(pendingUpdatesRef.current ?? {}), ...updates }
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null
            flushPendingSave()
        }, 900)
    }, [flushPendingSave])

    const filteredSnippets = useMemo(() => {
        const list = [...snippets].sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
            const aTime = new Date(a.updatedAt).getTime()
            const bTime = new Date(b.updatedAt).getTime()
            return bTime - aTime
        })

        if (!normalizedQuery) return list
        return list.filter((snippet) => {
            const title = (snippet.title ?? '').toLowerCase()
            if (title.includes(normalizedQuery)) return true
            const content = markdownToPlainText(snippet.content).toLowerCase()
            return content.includes(normalizedQuery)
        })
    }, [normalizedQuery, snippets])

    const pinnedSnippets = useMemo(() => filteredSnippets.filter((s) => s.pinned), [filteredSnippets])
    const unpinnedSnippets = useMemo(() => filteredSnippets.filter((s) => !s.pinned), [filteredSnippets])

    const untitledLabel = t('snippets.untitled')
    const snippetPreviews = useMemo(
        () => new Map(snippets.map((snippet) => [
            snippet.id,
            getSnippetPreview(snippet, getSnippetDisplayTitle(snippet, untitledLabel)),
        ] as const)),
        [snippets, untitledLabel]
    )

    const openSnippetDialog = useCallback((snippetId: string) => {
        const currentId = openSnippetIdRef.current
        if (currentId && currentId !== snippetId) {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current)
                saveTimerRef.current = null
            }
            flushPendingSave().finally(() => setOpenSnippetId(snippetId))
            return
        }
        setOpenSnippetId(snippetId)
    }, [flushPendingSave])

    useEffect(() => {
        if (!requestedOpenSnippetId) return
        openSnippetDialog(requestedOpenSnippetId)
        onRequestedOpenSnippetHandled?.()
    }, [onRequestedOpenSnippetHandled, openSnippetDialog, requestedOpenSnippetId])

    const closeSnippetDialog = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
        }

        // Close immediately, flush pending changes in the background.
        flushPendingSave()

        setOpenSnippetId(null)
        setOpenSnippetDetails(null)
        setHistoryOpen(false)
        setCopied(false)
        if (copyTimerRef.current) {
            clearTimeout(copyTimerRef.current)
            copyTimerRef.current = null
        }
    }, [flushPendingSave])

    useEffect(() => {
        if (!openSnippetId) return

        const onPointerDownCapture = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null
            if (!target) return
            if (target.closest('[data-slot="dialog-content"]')) return
            if (target.closest('[data-slot="dialog-overlay"]')) return
            if (target.closest('[data-slot="alert-dialog-content"]')) return
            if (target.closest('[data-slot="alert-dialog-overlay"]')) return
            if (target.closest('[data-snippet-floating-panel="true"]')) return
            if (target.closest('[data-note-editor-menu="true"], [data-editor-command-menu="true"]')) return
            if (target.closest('[data-snippet-entry-trigger="true"]')) return
            void closeSnippetDialog()
        }

        document.addEventListener('pointerdown', onPointerDownCapture, true)
        return () => document.removeEventListener('pointerdown', onPointerDownCapture, true)
    }, [closeSnippetDialog, openSnippetId])

    const handleCreateSnippet = useCallback(async () => {
        if (!novelId || creating) return
        setCreating(true)
        try {
            const created = await snippetApi.create(novelId, { title: '', content: '', pinned: false })
            setSnippets((prev) => [created, ...prev])
            openSnippetDialog(created.id)
        } catch (e) {
            console.error('Failed to create snippet:', e)
            setError(t('snippets.createError'))
        } finally {
            setCreating(false)
        }
    }, [creating, novelId, openSnippetDialog, t])

    const handleTogglePin = useCallback(async (snippet: Snippet) => {
        try {
            const updated = await snippetApi.update(snippet.id, { pinned: !snippet.pinned })
            setSnippets((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
            setOpenSnippetDetails((prev) => (prev?.id === updated.id ? updated : prev))
        } catch (e) {
            console.error('Failed to toggle pin:', e)
        }
    }, [])

    const handleDeleteSnippet = useCallback(async (snippetId: string) => {
        try {
            await snippetApi.delete(snippetId)
            setSnippets((prev) => prev.filter((s) => s.id !== snippetId))
            if (openSnippetIdRef.current === snippetId) {
                setOpenSnippetId(null)
                setOpenSnippetDetails(null)
                setHistoryOpen(false)
                setCopied(false)
            }
        } catch (e) {
            console.error('Failed to delete snippet:', e)
        }
    }, [])

    const renderSnippetItem = (snippet: Snippet) => {
        const title = getSnippetDisplayTitle(snippet, untitledLabel)
        // A snippet that is nothing but its title has no second line.
        const preview = snippet.content.trim() ? snippetPreviews.get(snippet.id) : t('snippets.emptyPreview')

        return (
            <PanelRow
                key={snippet.id}
                data-snippet-entry-trigger="true"
                data-snippet-entry-id={snippet.id}
                selected={openSnippetId === snippet.id}
                onSelect={() => openSnippetDialog(snippet.id)}
                title={title}
                titleClassName="font-medium"
                tooltip={title}
                meta={isCompact ? undefined : formatPanelDate(snippet.updatedAt, locale)}
                actions={
                    <PanelRowAction
                        label={snippet.pinned ? t('snippets.unpin') : t('snippets.pin')}
                        onClick={() => handleTogglePin(snippet)}
                    >
                        {snippet.pinned ? <PinOff /> : <Pin />}
                    </PanelRowAction>
                }
                secondary={isCompact || !preview ? undefined : preview}
            />
        )
    }

    const showEmpty = !loading && filteredSnippets.length === 0
    const draftMarkdown = draftContent.trim()
    const draftWordCount = useMemo(() => countMarkdownWords(draftContent), [draftContent])
    const historyItems = openSnippet?.history ?? []

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current)
                saveTimerRef.current = null
            }

            const snippetId = openSnippetIdRef.current
            const updates = pendingUpdatesRef.current
            pendingUpdatesRef.current = null
            if (snippetId && updates && Object.keys(updates).length > 0) {
                snippetApi.update(snippetId, updates).catch((error) => {
                    console.error('Failed to flush snippet before unmount:', error)
                })
            }

            if (copyTimerRef.current) {
                clearTimeout(copyTimerRef.current)
                copyTimerRef.current = null
            }
        }
    }, [])

    const handleCopy = useCallback(async () => {
        if (!draftMarkdown) return
        try {
            await navigator.clipboard.writeText(draftMarkdown)
            setCopied(true)
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
            copyTimerRef.current = setTimeout(() => {
                setCopied(false)
            }, 1200)
        } catch (e) {
            console.error('Failed to copy snippet:', e)
        }
    }, [draftMarkdown])

    const handleRestoreHistory = useCallback((content: string) => {
        setDraftContent(content)
        scheduleSave({ content })
    }, [scheduleSave])

    return (
        <div ref={rootRef} className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <PanelToolbar error={error}>
                <PanelSearch
                    placeholder={isCompact ? t('sidebar.searchCompact') : t('snippets.search')}
                    value={searchQuery}
                    onChange={setSearchQuery}
                />
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={handleCreateSnippet}
                    disabled={!novelId || creating}
                    title={t('snippets.new')}
                    aria-label={t('snippets.new')}
                >
                    {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                </Button>
            </PanelToolbar>

            <PanelScroll className="space-y-3">
                {loading && <PanelLoading label={tCommon('loading')} />}

                {pinnedSnippets.length > 0 && (
                    <section>
                        <PanelSectionHeader label={t('snippets.pinned')} count={pinnedSnippets.length} />
                        <div className="mt-0.5 space-y-px">{pinnedSnippets.map(renderSnippetItem)}</div>
                    </section>
                )}

                {unpinnedSnippets.length > 0 && (
                    <section>
                        <PanelSectionHeader
                            label={pinnedSnippets.length > 0 ? t('snippets.unpinned') : t('snippets.all')}
                            count={unpinnedSnippets.length}
                        />
                        <div className="mt-0.5 space-y-px">{unpinnedSnippets.map(renderSnippetItem)}</div>
                    </section>
                )}

                {showEmpty && <PanelEmpty description={t('snippets.empty')} />}
            </PanelScroll>

            {openSnippetId && anchorRect && (
                <FloatingPanel
                    anchorRect={anchorRect}
                    label={t('snippets.panel.title')}
                    backLabel={t('snippets.panel.backToList')}
                    onClose={closeSnippetDialog}
                    data-snippet-floating-panel="true"
                >
                    <FloatingPanelBody key={openSnippetId}>
                        <FloatingPanelBar
                            kicker={<span className={FLOATING_PANEL_KICKER}>{t('snippets.panel.title')}</span>}
                            actions={
                                <>
                                    <FloatingPanelBarButton
                                        label={openSnippet?.pinned ? t('snippets.unpin') : t('snippets.pin')}
                                        onClick={() => openSnippet && handleTogglePin(openSnippet)}
                                        disabled={!openSnippet}
                                    >
                                        {openSnippet?.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                                    </FloatingPanelBarButton>
                                    <FloatingPanelBarButton
                                        label={tCommon('delete')}
                                        className="hover:text-destructive"
                                        onClick={() => setDeleteDialogOpen(true)}
                                        disabled={!openSnippet}
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </FloatingPanelBarButton>
                                </>
                            }
                            onClose={closeSnippetDialog}
                            closeLabel={t('snippets.panel.close')}
                        />

                        <div className="shrink-0 px-5 pb-1 max-md:px-4">
                            <FloatingPanelTitleInput
                                value={draftTitle}
                                placeholder={t('snippets.titlePlaceholder')}
                                onChange={(event) => {
                                    const next = event.target.value
                                    setDraftTitle(next)
                                    scheduleSave({ title: next })
                                }}
                            />
                        </div>

                        {openSnippet ? (
                            <NoteEditor
                                bare
                                value={draftContent}
                                onChange={(next) => {
                                    setDraftContent(next)
                                    scheduleSave({ content: next })
                                }}
                                placeholder={t('snippets.contentPlaceholder')}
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
                                {t('snippets.panel.history')}
                            </FloatingPanelFooterButton>
                            <FloatingPanelFooterButton onClick={handleCopy} disabled={!draftMarkdown}>
                                <Copy className="h-3.5 w-3.5" />
                                {copied ? t('snippets.panel.copied') : t('snippets.panel.copy')}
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

            <SnippetHistoryDialog
                open={historyOpen}
                onOpenChange={setHistoryOpen}
                currentValue={draftContent}
                historyItems={historyItems}
                onRestore={handleRestoreHistory}
            />

            <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('snippets.deleteDialog.title')}</AlertDialogTitle>
                        <AlertDialogDescription>{t('snippets.deleteDialog.description')}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => {
                                const snippetId = openSnippetIdRef.current
                                if (snippetId) handleDeleteSnippet(snippetId)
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
