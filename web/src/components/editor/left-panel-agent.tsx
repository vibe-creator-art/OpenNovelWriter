'use client'

import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Bot, Check, CircleHelp, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
    toPreviewLine,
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
import { useEditorAgentStore } from '@/components/editor/editor-agent-store'
import { useManuscriptEditsStore } from '@/components/editor/manuscript-edits-store'
import { getAgentSessionPreviewText, getAgentSessionPreviewTitle } from '@/lib/agent-message-preview'
import type { AgentSession, AgentSessionCategory } from '@/lib/api'

type LeftPanelAgentProps = {
    novelId?: string
    isCompact: boolean
    onOpenAgent: () => void
}

const CATEGORY_ORDER: AgentSessionCategory[] = ['general', 'chapter_operation', 'chapter_continuation']
const EMPTY_SESSIONS: AgentSession[] = []

/**
 * One session in the list. A running session's text changes many times a second, and only that
 * session's object changes with it, so every other row keeps what it last drew.
 */
const AgentSessionRow = memo(function AgentSessionRow({
    session,
    selected,
    awaiting,
    isCompact,
    locale,
    onOpen,
    onRename,
    onDelete,
}: {
    session: AgentSession
    selected: boolean
    /** Running, and waiting on a question for the author. */
    awaiting: boolean
    isCompact: boolean
    locale: string
    onOpen: (sessionId: string) => void
    onRename: (session: AgentSession) => void
    onDelete: (sessionId: string) => void
}) {
    const t = useTranslations('editor')
    const title = getAgentSessionPreviewTitle(session, t('agent.untitled'))
    const preview = isCompact ? '' : toPreviewLine(getAgentSessionPreviewText(session, ''))
    return (
        <PanelRow
            selected={selected}
            onSelect={() => onOpen(session.id)}
            title={title}
            titleClassName="font-medium"
            badge={
                session.status === 'running' && awaiting ? (
                    <CircleHelp
                        role="status"
                        aria-label={t('agent.awaitingAnswer')}
                        className="h-3.5 w-3.5 shrink-0 text-ss-accent"
                    >
                        <title>{t('agent.awaitingAnswer')}</title>
                    </CircleHelp>
                ) : session.status === 'running' ? (
                    <Loader2
                        role="status"
                        aria-label={t('agent.running')}
                        className="h-3 w-3 shrink-0 animate-spin text-primary"
                    />
                ) : session.status === 'error' ? (
                    <span
                        role="status"
                        aria-label={t('agent.sessionFailed')}
                        title={t('agent.sessionFailed')}
                        className="h-2 w-2 shrink-0 rounded-full bg-destructive"
                    />
                ) : session.status === 'idle' && session.messageCount > 0 && session.unreadCompletionAt ? (
                    <span
                        role="status"
                        aria-label={t('agent.unreadCompletion')}
                        title={t('agent.unreadCompletion')}
                        className="h-2 w-2 shrink-0 rounded-full bg-blue-500"
                    />
                ) : undefined
            }
            meta={isCompact ? undefined : formatPanelDate(session.updatedAt, locale)}
            actions={
                <>
                    <PanelRowAction label={t('agent.renameSession')} onClick={() => onRename(session)}>
                        <Pencil />
                    </PanelRowAction>
                    <PanelRowAction label={t('agent.deleteSession')} onClick={() => onDelete(session.id)} danger>
                        <Trash2 />
                    </PanelRowAction>
                </>
            }
            secondary={isCompact ? undefined : preview || t('agent.noMessages')}
        />
    )
})

export function LeftPanelAgent({ novelId, isCompact, onOpenAgent }: LeftPanelAgentProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const locale = useLocale()
    const novelKey = novelId?.trim() || '__default__'
    const sessions = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.sessions ?? EMPTY_SESSIONS)
    const selectedSessionId = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.selectedSessionId ?? null)
    const loading = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.loading ?? false)
    const loadSessions = useEditorAgentStore((state) => state.loadSessions)
    const createSession = useEditorAgentStore((state) => state.createSession)
    const selectSession = useEditorAgentStore((state) => state.selectSession)
    const renameSession = useEditorAgentStore((state) => state.renameSession)
    const deleteSession = useEditorAgentStore((state) => state.deleteSession)
    const userInputRequestsBySession = useEditorAgentStore((state) => state.userInputRequestsBySession)
    const refreshUserInputRequests = useEditorAgentStore((state) => state.refreshUserInputRequests)
    const pendingManuscriptEdits = useManuscriptEditsStore((state) => state.edits)
    const refreshManuscriptEdits = useManuscriptEditsStore((state) => state.refresh)
    const [expandedCategories, setExpandedCategories] = useState<Set<AgentSessionCategory>>(
        () => new Set(CATEGORY_ORDER)
    )
    const [deleteSessionId, setDeleteSessionId] = useState<string | null>(null)
    const [renaming, setRenaming] = useState<{ sessionId: string; value: string } | null>(null)
    const [searchQuery, setSearchQuery] = useState('')
    const normalizedQuery = searchQuery.trim().toLowerCase()
    const isSearching = normalizedQuery.length > 0

    useEffect(() => {
        void loadSessions(novelId)
    }, [loadSessions, novelId])

    const deletingSession = sessions.find((session) => session.id === deleteSessionId) ?? null
    // Deleting a session undoes its unreviewed manuscript changes, so say how many there are, and
    // how many of them the author has rewritten since: those cannot be undone and stay for review.
    const deletingEdits = deleteSessionId ? pendingManuscriptEdits.filter((edit) => edit.sessionId === deleteSessionId) : []
    const deletingPendingEdits = deletingEdits.length
    const deletingKeptEdits = deletingEdits.filter((edit) => !edit.revertible).length

    // A running session may be waiting on a question. Only a session with a live stream in this
    // page hears about that by itself, so ask for the running ones here: the list can then tell
    // waiting from working.
    const runningIds = sessions.filter((session) => session.status === 'running').map((session) => session.id).join(',')
    useEffect(() => {
        if (!runningIds) return
        const ids = runningIds.split(',')
        const refresh = () => ids.forEach((id) => void refreshUserInputRequests(id).catch(() => {}))
        refresh()
        const timer = setInterval(refresh, 5000)
        return () => clearInterval(timer)
    }, [runningIds, refreshUserInputRequests])

    const untitledLabel = t('agent.untitled')
    const rowsByCategory = useMemo(() => {
        const map: Record<AgentSessionCategory, AgentSession[]> = {
            general: [],
            chapter_operation: [],
            chapter_continuation: [],
        }
        sessions.forEach((session) => {
            // Titles and previews are only worked out here while a search needs them.
            if (normalizedQuery) {
                const title = getAgentSessionPreviewTitle(session, untitledLabel)
                const preview = toPreviewLine(getAgentSessionPreviewText(session, ''))
                if (!title.toLowerCase().includes(normalizedQuery) && !preview.toLowerCase().includes(normalizedQuery)) return
            }
            map[session.category]?.push(session)
        })
        return map
    }, [normalizedQuery, sessions, untitledLabel])
    const visibleCount = CATEGORY_ORDER.reduce((total, category) => total + rowsByCategory[category].length, 0)

    const toggleCategory = (category: AgentSessionCategory) => {
        setExpandedCategories((prev) => {
            const next = new Set(prev)
            if (next.has(category)) {
                next.delete(category)
            } else {
                next.add(category)
            }
            return next
        })
    }

    const openSession = useCallback((sessionId: string) => {
        selectSession(novelId, sessionId)
        onOpenAgent()
    }, [novelId, onOpenAgent, selectSession])

    const startRenaming = useCallback((session: AgentSession) => {
        setRenaming({ sessionId: session.id, value: getAgentSessionPreviewTitle(session, '') })
    }, [])

    const submitRenaming = () => {
        if (!renaming) return
        const title = renaming.value.trim()
        if (!title) return
        void renameSession(novelId, renaming.sessionId, title).catch((error) => {
            console.error('Failed to rename Agent session:', error)
        })
        setRenaming(null)
    }

    const requestDelete = useCallback((sessionId: string) => {
        setDeleteSessionId(sessionId)
        if (novelId) void refreshManuscriptEdits(novelId)
    }, [novelId, refreshManuscriptEdits])

    const startSession = () => {
        void (async () => {
            const sessionId = await createSession(novelId)
            if (sessionId) openSession(sessionId)
        })()
    }

    return (
        <>
            <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                <PanelToolbar>
                    <PanelSearch
                        placeholder={isCompact ? t('sidebar.searchCompact') : t('agent.searchSessions')}
                        value={searchQuery}
                        onChange={setSearchQuery}
                    />
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        onClick={startSession}
                        title={t('agent.newSession')}
                        aria-label={t('agent.newSession')}
                    >
                        <Plus className="h-4 w-4" />
                    </Button>
                </PanelToolbar>

                <PanelScroll className="space-y-2">
                    {loading && sessions.length === 0 && <PanelLoading label={tCommon('loading')} />}

                    {sessions.length > 0 && CATEGORY_ORDER.map((category) => {
                        const rows = rowsByCategory[category]
                        const label = t(`agent.categories.${category}`)

                        if (rows.length === 0) {
                            // While searching, a category with no match is left out; otherwise an
                            // empty one keeps its line and says on hover how it gets its sessions.
                            if (isSearching) return null
                            return (
                                <PanelSectionHeader
                                    key={category}
                                    label={label}
                                    count={0}
                                    dimmed
                                    inset
                                    title={category === 'general' ? t('agent.generalEmpty') : t('agent.boundCategoryEmpty')}
                                />
                            )
                        }

                        const expanded = isSearching || expandedCategories.has(category)
                        return (
                            <section key={category}>
                                <PanelSectionHeader
                                    label={label}
                                    count={rows.length}
                                    expanded={expanded}
                                    onToggle={() => {
                                        if (!isSearching) toggleCategory(category)
                                    }}
                                />

                                {expanded && (
                                    <div className="mt-0.5 space-y-px">
                                        {rows.map((session) => renaming?.sessionId === session.id ? (
                                            <div key={session.id} className="flex items-center gap-1 rounded-md py-0.5">
                                                <Input
                                                    value={renaming.value}
                                                    onChange={(event) => setRenaming({ sessionId: session.id, value: event.target.value })}
                                                    autoFocus
                                                    onFocus={(event) => event.target.select()}
                                                    aria-label={t('agent.renameSession')}
                                                    className="h-8 min-w-0 flex-1 bg-background text-sm"
                                                    maxLength={120}
                                                    onKeyDown={(event) => {
                                                        if (event.nativeEvent.isComposing) return
                                                        if (event.key === 'Enter') {
                                                            event.preventDefault()
                                                            submitRenaming()
                                                        } else if (event.key === 'Escape') {
                                                            event.preventDefault()
                                                            setRenaming(null)
                                                        }
                                                    }}
                                                />
                                                <PanelRowAction label={tCommon('save')} onClick={submitRenaming} disabled={!renaming.value.trim()}>
                                                    <Check />
                                                </PanelRowAction>
                                                <PanelRowAction label={tCommon('cancel')} onClick={() => setRenaming(null)}>
                                                    <X />
                                                </PanelRowAction>
                                            </div>
                                        ) : (
                                            <AgentSessionRow
                                                key={session.id}
                                                session={session}
                                                selected={session.id === selectedSessionId}
                                                awaiting={Boolean(userInputRequestsBySession[session.id]?.length)}
                                                isCompact={isCompact}
                                                locale={locale}
                                                onOpen={openSession}
                                                onRename={startRenaming}
                                                onDelete={requestDelete}
                                            />
                                        ))}
                                    </div>
                                )}
                            </section>
                        )
                    })}

                    {!loading && sessions.length === 0 ? (
                        <PanelEmpty
                            icon={<Bot />}
                            title={isCompact ? undefined : t('agent.emptyTitle')}
                            description={isCompact ? undefined : t('agent.emptyDescription')}
                            action={
                                isCompact ? undefined : (
                                    <Button type="button" size="sm" className="gap-1.5" onClick={startSession}>
                                        <Plus className="h-4 w-4" />
                                        {t('agent.newSession')}
                                    </Button>
                                )
                            }
                        />
                    ) : (
                        sessions.length > 0 && visibleCount === 0 && <PanelEmpty description={t('sidebar.noMatches')} />
                    )}
                </PanelScroll>
            </div>

            <AlertDialog open={!!deletingSession} onOpenChange={(open) => !open && setDeleteSessionId(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('agent.deleteConfirmTitle')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('agent.deleteConfirmDescription', {
                                title: deletingSession
                                    ? getAgentSessionPreviewTitle(deletingSession, t('agent.untitled'))
                                    : t('agent.untitled'),
                            })}
                        </AlertDialogDescription>
                        {deletingPendingEdits > 0 && (
                            <p className="text-sm font-medium text-destructive">
                                {t('agent.deleteConfirmPending', { count: deletingPendingEdits })}
                            </p>
                        )}
                        {deletingKeptEdits > 0 && (
                            <p className="text-sm text-muted-foreground">
                                {t('agent.deleteConfirmPendingKept', { count: deletingKeptEdits })}
                            </p>
                        )}
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-white hover:bg-destructive/90"
                            onClick={() => {
                                if (!deleteSessionId) return
                                void deleteSession(novelId, deleteSessionId).catch((error) => {
                                    console.error('Failed to delete Agent session:', error)
                                })
                                setDeleteSessionId(null)
                            }}
                        >
                            {t('agent.deleteSession')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}
