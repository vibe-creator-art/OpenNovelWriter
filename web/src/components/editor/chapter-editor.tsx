'use client'

import { memo, useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { NodeSelection } from 'prosemirror-state'
import type { Editor } from '@tiptap/core'
import { useShallow } from 'zustand/react/shallow'
import {
    ApiError,
    chapterApi,
    promptApi,
    type Chapter,
    type NovelLabel,
    type Prompt,
    type RetrievalStatusResponse,
    type Skill,
} from '@/lib/api'
import { TipTapEditor } from './tiptap-editor'
import { createChapterUnsavedText } from './chapter-unsaved-text'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { htmlToText } from '@/lib/html-to-text'
import { AlertCircle, CheckCircle2, ClipboardList, Clock3, Database, Loader2, MoreVertical, PenLine, Tag, Trash2, X } from 'lucide-react'
import type { TermEntry } from '@/components/editor/terms/types'
import type { TermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { dispatchNovelOutlineDataChanged } from '@/lib/novel-outline-events'
import { TermMentionsHighlightTextarea } from '@/components/editor/terms/term-mentions-highlight-textarea'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import { ChapterOperationSkillMenu } from '@/components/editor/chapter-operation-skill-menu'
import { useEditorAgentStore } from '@/components/editor/editor-agent-store'
import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { ContinuationContextProvider, type ContinuationContextValue } from '@/components/editor/continuation-context'
import { ContinuationNode, createContinuationPanelId } from '@/components/editor/continuation-node'
import { useManuscriptEditsStore } from '@/components/editor/manuscript-edits-store'
import { emitManuscriptEditsChanged } from '@/components/editor/manuscript-edit-events'
import { ChapterReviewBar } from '@/components/editor/manuscript-review'
import {
    undoManuscriptRevisions,
    type ManuscriptRevisionLabels,
    type ManuscriptRevisionsHandlers,
} from '@/components/editor/manuscript-revisions/manuscript-revisions-extension'
import { countManuscriptWords } from '@/lib/word-count'
import type { EditorCommandMenuItem } from '@/components/editor/editor-command-menu'
import { ONW_WRITE_JUMP_EVENT, type OnwWriteJumpEventDetail } from '@/components/editor/write-jump-events'
import { getRememberedCursorPosForChapter, setChapterCursorMemory } from '@/components/editor/write-cursor-memory'
import { useWriteFormatStore } from '@/components/editor/write-format-store'
import { PROMPTS_CHANGED_EVENT } from '@/lib/prompt-events'
import { hasBodyText } from '@/lib/manuscript-delete-rules'
import {
    MANUSCRIPT_FLUSH_REQUESTED_EVENT,
    type ManuscriptFlushRequestedDetail,
} from '@/lib/manuscript-flush-events'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/** What a chapter editor changes in the chapter it shows, for the page to keep. */
export type ChapterPatch = Partial<Pick<Chapter, 'content' | 'wordCount' | 'summary' | 'labelIds' | 'termIds'>>

interface ChapterEditorProps {
    novelId?: string
    chapter: Chapter
    /** The chapter's place in the book, counted from 1. */
    chapterNumber: number
    onChapterChange: (chapterId: string, patch: ChapterPatch) => void
    termMentionMatcher?: TermMentionMatcher | null
    termEntries: TermEntry[]
    labels: NovelLabel[]
    onManageLabels: () => void
    onOpenRightSidebar?: () => void
    embeddingEnabled: boolean
    embeddingStatus: RetrievalStatusResponse['statuses'][number] | null
    /** This chapter's embedding is being updated. */
    embeddingUpdating: boolean
    /** Some chapter's embedding is being updated: one runs at a time. */
    embeddingBusy: boolean
    onContentIndexed: (chapterId: string) => void
    onUpdateEmbedding: (chapterId: string) => Promise<void>
    onOpenOutline: (chapterId: string) => void
    onInsertChapter: (chapter: Chapter, position: 'before' | 'after') => void
    /** Resolves to whether the chapter was deleted. */
    onDeleteChapter: (chapter: Chapter) => Promise<boolean>
    onCopyTitle: (chapter: Chapter) => void
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Space kept above a chapter heading when a jump lands on it, so the heading does not touch the edge.
const JUMP_CHAPTER_HEAD_GAP = 24
// Least distance between the caret and the top of the view after a jump to the end of a chapter.
const JUMP_CARET_MARGIN = 64
const COMMAND_TRIGGER_KEYS: Array<'tab'> = ['tab']
const CHAPTER_EDITOR_EXTENSIONS = [ContinuationNode]

/**
 * One chapter of the manuscript: under its title the chapter's size, actions, labels and summary,
 * then its prose in one editor. Memoised, so a save in one chapter leaves the others alone.
 */
export const ChapterEditor = memo(function ChapterEditor({
    novelId,
    chapter,
    chapterNumber,
    onChapterChange,
    termMentionMatcher = null,
    termEntries,
    labels,
    onManageLabels,
    onOpenRightSidebar,
    embeddingEnabled,
    embeddingStatus,
    embeddingUpdating,
    embeddingBusy,
    onContentIndexed,
    onUpdateEmbedding,
    onOpenOutline,
    onInsertChapter,
    onDeleteChapter,
    onCopyTitle,
}: ChapterEditorProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const tPrompts = useTranslations('prompts')
    const tLabels = useTranslations('editor.labels')
    const tReview = useTranslations('editor.manuscriptReview')
    const chapterId = chapter.id
    const defaultChapterTitlePattern = useMemo(() => {
        const placeholder = '__NUMBER__'
        const template = t('chapter.defaultTitle', { number: placeholder })
        const escaped = escapeRegex(template).replace(escapeRegex(placeholder), '\\d+')
        return new RegExp(`^${escaped}$`)
    }, [t])
    const isDefaultChapterTitle = useCallback(
        (title: string) => defaultChapterTitlePattern.test(title)
            || /^Chapter\s+\d+$/i.test(title)
            || /^第\s*\d+\s*章$/.test(title),
        [defaultChapterTitlePattern]
    )
    const { jumpPosition, rememberCursor, typewriterMode, smoothFollow } = useWriteFormatStore()

    // Text typed since the last save, as the editor shows it.
    const [localContent, setLocalContent] = useState<string | null>(null)
    const content = localContent ?? chapter.content
    // The same unsaved text, readable at once, with the stored text the edit started from.
    const [unsaved] = useState(() => createChapterUnsavedText(chapter.content))
    // One save at a time: a later one waits, then sends the newest text. Each resolves to whether
    // the chapter's text is stored.
    const saveChainRef = useRef<Promise<boolean>>(Promise.resolve(true))
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    /** Agent edits undone in the text: as the editor has them now, and as the server was last told. */
    const undoneEditsRef = useRef<{ now: Set<string>; told: Set<string> }>({ now: new Set(), told: new Set() })
    const mountedRef = useRef(false)
    // Changes the saves kept the author's text over, made to the same paragraphs elsewhere.
    const [overriddenChanges, setOverriddenChanges] = useState(0)
    const [reviewNotice, setReviewNotice] = useState<string | null>(null)
    const [deleteFailed, setDeleteFailed] = useState(false)
    const [editingSummary, setEditingSummary] = useState(false)
    const [summaryText, setSummaryText] = useState('')
    const termEntriesById = useMemo(() => new Map(termEntries.map((entry) => [entry.id, entry])), [termEntries])
    const labelsById = useMemo(() => new Map(labels.map((label) => [label.id, label])), [labels])
    const [mentionPreview, setMentionPreview] = useState<{ termId: string; anchorEl: HTMLElement } | null>(null)
    const editorRef = useRef<Editor | null>(null)

    // The editor brings its document in line with `content` in its own effect, which runs before
    // this one: from here on the document holds that text. Keystrokes that come earlier still edit
    // the text the document held before.
    useEffect(() => {
        unsaved.synced(content)
    }, [content, unsaved])

    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
        }
    }, [])

    const editorCommandMenuItems = useMemo<EditorCommandMenuItem[]>(() => [{
        id: 'continuation', section: 'AI', title: tPrompts('categories.chapterContinuation'),
        icon: <PenLine className="h-5 w-5 text-muted-foreground" />,
    }], [tPrompts])

    const componentPromptsRef = useRef<Prompt[] | null>(null)
    const componentPromptsPromiseRef = useRef<Promise<Prompt[]> | null>(null)

    useEffect(() => {
        const handlePromptsChanged = () => {
            componentPromptsRef.current = null
            componentPromptsPromiseRef.current = null
        }

        window.addEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
        return () => window.removeEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
    }, [])

    const ensureComponentPrompts = useCallback(async () => {
        if (componentPromptsRef.current) return componentPromptsRef.current
        if (componentPromptsPromiseRef.current) return componentPromptsPromiseRef.current

        componentPromptsPromiseRef.current = promptApi
            .list({ category: 'component' })
            .then((data) => data.prompts ?? [])
            .then((prompts) => {
                componentPromptsRef.current = prompts
                componentPromptsPromiseRef.current = null
                return prompts
            })
            .catch((error) => {
                componentPromptsPromiseRef.current = null
                throw error
            })

        return componentPromptsPromiseRef.current
    }, [])

    // Go into the chapter's text: at the remembered caret, or at its start or end.
    const jumpIntoChapter = useCallback(() => {
        const fallbackFocus: 'start' | 'end' = jumpPosition === 'end' ? 'end' : 'start'
        const rememberedPos = rememberCursor && novelId ? getRememberedCursorPosForChapter(novelId, chapterId) : null
        const focusTarget: 'start' | 'end' | number = rememberedPos ?? fallbackFocus
        const getChapterEl = () => document.getElementById(`chapter-${chapterId}`)

        const scrollToCaret = (editor: Editor) => {
            const root = editor.view.dom.closest<HTMLElement>('.onw-editor-scrollbar')
            const chapterEl = getChapterEl()
            if (!root || !chapterEl) return

            const rootTop = root.getBoundingClientRect().top
            const toScrollOffset = (clientY: number) => clientY - rootTop + root.scrollTop
            const viewHeight = root.clientHeight
            const caret = editor.view.coordsAtPos(editor.state.selection.head)
            const caretTop = toScrollOffset(caret.top)
            const caretBottom = toScrollOffset(caret.bottom)
            const chapterRect = chapterEl.getBoundingClientRect()
            const headTop = toScrollOffset(chapterRect.top) - JUMP_CHAPTER_HEAD_GAP

            // End of the chapter: rest its bottom on the viewport's bottom, as long as the caret stays on screen.
            // Anywhere else: centre the caret. Neither goes above the heading while the caret fits below it.
            const anchorTop = focusTarget === 'end'
                ? Math.min(toScrollOffset(chapterRect.bottom) - viewHeight, caretTop - JUMP_CARET_MARGIN)
                : (caretTop + caretBottom) / 2 - viewHeight / 2

            root.scrollTo({ top: Math.max(0, headTop, anchorTop), behavior: 'smooth' })
        }

        let attempts = 0
        const tryJump = () => {
            const editor = editorRef.current
            if (!editor) {
                attempts += 1
                if (attempts < 40) {
                    window.requestAnimationFrame(tryJump)
                } else {
                    getChapterEl()?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                return
            }

            const position = typeof focusTarget === 'number'
                ? Math.max(1, Math.min(focusTarget, editor.state.doc.content.size))
                : focusTarget
            // The editor's own scroll-to-caret is instant and would cut the smooth scroll short,
            // so the jump does the only scroll, one frame later, once the focus has settled.
            editor.commands.focus(position, { scrollIntoView: false })
            window.requestAnimationFrame(() => scrollToCaret(editor))
        }

        tryJump()
    }, [chapterId, jumpPosition, novelId, rememberCursor])

    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<OnwWriteJumpEventDetail>).detail
            if (detail?.chapterId !== chapterId) return
            jumpIntoChapter()
        }

        window.addEventListener(ONW_WRITE_JUMP_EVENT, handler as EventListener)
        return () => window.removeEventListener(ONW_WRITE_JUMP_EVENT, handler as EventListener)
    }, [chapterId, jumpIntoChapter])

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

    // Save the unsaved text to the API, and with it which Agent edits that text undoes or brings back.
    // Resolves to false when the save failed: the text stays unsaved, and the next save sends it.
    const saveContent = useCallback(() => {
        const run = async () => {
            const pending = unsaved.current
            const undone = undoneEditsRef.current
            const sent = new Set(undone.now)
            const undoneEditIds = [...sent].filter((editId) => !undone.told.has(editId))
            const reopenEditIds = [...undone.told].filter((editId) => !sent.has(editId))
            if (!pending && reopenEditIds.length === 0) {
                // Old text that came back without the author typing it is already the stored text.
                undone.told = sent
                return true
            }
            const sentContent = pending?.content
            try {
                const updated = await chapterApi.updateContent(chapterId, {
                    ...(pending ? { content: pending.content, baseContent: pending.base } : {}),
                    ...(pending && undoneEditIds.length > 0 ? { undoneEditIds } : {}),
                    ...(reopenEditIds.length > 0 ? { reopenEditIds } : {}),
                })
                undone.told = sent
                // At once, before a keystroke can come in: the next edit starts from the text just stored.
                const typedSince = sentContent !== undefined && unsaved.saved(sentContent)
                // The stored content differs from what was sent when the server merged it.
                onChapterChange(chapterId, { content: updated.content, wordCount: updated.wordCount })
                setLocalContent((current) => (sentContent === undefined || current !== sentContent ? current : null))
                // A save moves the chapter's waiting Agent edits along with the text, closes those it
                // undid and reopens those it brought back. The list describes the text that was
                // sent, so it is left for the next save when the text or the undone edits have
                // changed since.
                const undoneSince = undone.now.size !== sent.size || [...sent].some((editId) => !undone.now.has(editId))
                let reviewChanged = updated.overriddenAgentChanges > 0 || undoneEditIds.length > 0 || reopenEditIds.length > 0
                if (updated.pendingEdits && !typedSince && !undoneSince) {
                    const store = useManuscriptEditsStore.getState()
                    const listed = new Set(updated.pendingEdits.map((edit) => edit.id))
                    const known = store.edits.filter((edit) => edit.chapterId === chapterId)
                    store.setChapterEdits(chapterId, updated.pendingEdits)
                    reviewChanged ||= known.length !== listed.size || known.some((edit) => !listed.has(edit.id))
                }
                if (updated.overriddenAgentChanges > 0) {
                    setOverriddenChanges((current) => current + updated.overriddenAgentChanges)
                }
                // The conversation shows each edit's status: it reads them again.
                if (reviewChanged && novelId) emitManuscriptEditsChanged(novelId, {})
                onContentIndexed(chapterId)
                return true
            } catch (error) {
                console.error('Failed to save chapter:', error)
                // The chapter was deleted elsewhere and has left the manuscript too: its text can be
                // neither stored nor shown, and keeping it would fail every later save.
                if (error instanceof ApiError && error.status === 404 && !mountedRef.current) {
                    unsaved.discard()
                    undoneEditsRef.current = { now: new Set(), told: new Set() }
                    return true
                }
                return false
            }
        }
        const next = saveChainRef.current.then(run)
        saveChainRef.current = next
        return next
    }, [chapterId, novelId, onChapterChange, onContentIndexed, unsaved])

    const saveContentRef = useRef(saveContent)
    useEffect(() => {
        saveContentRef.current = saveContent
    }, [saveContent])

    const clearSaveTimer = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
        }
    }, [])

    // Save the unsaved text now. Rejects when the save failed, so whoever asked does not read older text.
    const flushPendingSave = useCallback(async () => {
        if (!unsaved.current) return
        clearSaveTimer()
        const saved = await saveContentRef.current()
        if (!saved) throw new Error('The chapter text could not be saved.')
    }, [clearSaveTimer, unsaved])

    /** Save the unsaved text now instead of when its timer runs out. */
    const saveNow = useCallback(() => {
        clearSaveTimer()
        return saveContentRef.current()
    }, [clearSaveTimer])

    // Agent edits in this chapter that wait for review. The list keeps its identity until they change.
    const pendingEdits = useManuscriptEditsStore(useShallow((state) => state.edits.filter((edit) => edit.chapterId === chapterId)))
    const revisionLabels = useMemo<ManuscriptRevisionLabels>(() => ({
        accept: tReview('accept'),
        undo: tReview('reject'),
        showOriginal: tReview('showOriginal'),
        hideOriginal: tReview('hideOriginal'),
        removed: (paragraphs, text) => tReview('removed', { paragraphs, words: countManuscriptWords(text) }),
        restyled: tReview('restyled'),
    }), [tReview])

    /** What the marks in the text report back. They are called while the editor is still applying the step. */
    const revisionHandlers = useMemo<ManuscriptRevisionsHandlers>(() => ({
        onAccept: (editId) => {
            if (!novelId) return
            void useManuscriptEditsStore.getState().accept(novelId, [editId]).then((result) => {
                setReviewNotice(result.ok ? null : result.error ?? tReview('failed'))
            })
        },
        // Undone in the text: the edits leave the list at once, and the save that stores the text names them.
        onUndone: (editIds) => {
            const store = useManuscriptEditsStore.getState()
            const undone = undoneEditsRef.current
            editIds.forEach((editId) => undone.now.add(editId))
            store.setChapterEdits(chapterId, store.edits.filter((edit) => edit.chapterId === chapterId && !undone.now.has(edit.id)))
            setTimeout(() => void saveNow(), 0)
        },
        // The undo was taken back: the save that stores the text also has the edits wait again.
        onRestored: (editIds) => {
            editIds.forEach((editId) => undoneEditsRef.current.now.delete(editId))
            setTimeout(() => void saveNow(), 0)
        },
    }), [chapterId, novelId, saveNow, tReview])

    const revisions = useMemo(
        () => ({ edits: pendingEdits, labels: revisionLabels, handlers: revisionHandlers }),
        [pendingEdits, revisionLabels, revisionHandlers]
    )

    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<ManuscriptFlushRequestedDetail>).detail
            if (unsaved.current) detail?.register(flushPendingSave())
        }
        window.addEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, handler)
        return () => window.removeEventListener(MANUSCRIPT_FLUSH_REQUESTED_EVENT, handler)
    }, [flushPendingSave, unsaved])

    const saveSummary = useCallback(async (summary: string) => {
        onChapterChange(chapterId, { summary })
        try {
            await chapterApi.update(chapterId, { summary })
            if (novelId) dispatchNovelOutlineDataChanged({ novelId })
        } catch (error) {
            console.error('Failed to save summary:', error)
        }
    }, [chapterId, novelId, onChapterChange])

    const saveLabels = useCallback(async (labelIds: string[]) => {
        try {
            const updated = await chapterApi.update(chapterId, { labelIds })
            onChapterChange(chapterId, { labelIds: updated.labelIds })
        } catch (error) {
            console.error('Failed to save labels:', error)
        }
    }, [chapterId, onChapterChange])

    const chapterLabel = t('chapter.label').toUpperCase()
    const chapterLinkLabel = chapter.title && !isDefaultChapterTitle(chapter.title)
        ? `${chapterLabel} ${chapterNumber}: ${chapter.title}`
        : `${chapterLabel} ${chapterNumber}`

    const handleChapterOperationSkillRun = (skill: Skill) => {
        const draftContent = `[${skill.name}](skill:${skill.id})\n\n[${chapterLinkLabel}](chapter:${chapterId})`
        void (async () => {
            const sessionId = await useEditorAgentStore.getState().createChapterOperationSkillSession(novelId, {
                skillId: skill.id,
                draftContent,
                title: `${skill.name} · ${chapterLinkLabel}`,
            })
            if (!sessionId) return
            onOpenRightSidebar?.()
            useEditorAgentStore.getState().selectSession(novelId, sessionId)
            useInfoPanelStore.getState().setActiveTab('agent')
        })().catch((error) => {
            console.error('Failed to start chapter-operation skill session:', error)
        })
    }

    // Handle content change with debounced auto-save
    const handleContentChange = useCallback((next: string) => {
        unsaved.edited(next)
        setLocalContent(next)

        if (novelId) {
            setChapterCursorMemory({
                novelId,
                chapterId,
                cursorPos: editorRef.current?.state.selection.from ?? 1,
            })
        }

        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null
            void saveContent()
        }, 2000)
    }, [chapterId, novelId, saveContent, unsaved])

    const handleEditorReady = useCallback((editor: Editor | null) => {
        editorRef.current = editor
    }, [])

    const handleSelectionUpdate = useCallback((editor: Editor) => {
        if (!editor.state.selection.empty) {
            setMentionPreview(null)
        }
        if (!novelId) return
        if (!editor.isFocused) return
        setChapterCursorMemory({
            novelId,
            chapterId,
            cursorPos: editor.state.selection.from,
        })
    }, [chapterId, novelId])

    const handleCommandSelect = useCallback((commandId: string, editor: Editor) => {
        if (commandId !== 'continuation') return

        editor
            .chain()
            .insertContent({
                type: 'continuation',
                attrs: {
                    panelId: createContinuationPanelId(),
                },
            })
            .run()

        const selection = editor.state.selection
        if (selection instanceof NodeSelection && selection.node.type.name === 'continuation') {
            const nodeAfter = selection.$to.nodeAfter
            if (nodeAfter?.isTextblock) {
                editor.commands.setTextSelection(selection.to + 1)
            } else {
                editor.commands.createParagraphNear()
            }
        }
    }, [])

    const commandMenu = useMemo(() => ({
        items: editorCommandMenuItems,
        onSelect: handleCommandSelect,
        triggerKeys: COMMAND_TRIGGER_KEYS,
    }), [editorCommandMenuItems, handleCommandSelect])

    const typewriter = useMemo(() => ({ enabled: typewriterMode, smooth: smoothFollow }), [smoothFollow, typewriterMode])

    const continuationContext = useMemo<ContinuationContextValue>(() => ({
        novelId,
        chapterId,
        chapterTitle: chapter.title,
        content,
        ensureComponentPrompts,
        termMentionMatcher,
        termEntries,
        onOpenRightSidebar,
    }), [chapter.title, chapterId, content, ensureComponentPrompts, novelId, onOpenRightSidebar, termEntries, termMentionMatcher])

    const handleUndoAll = useCallback(() => {
        if (editorRef.current) undoManuscriptRevisions(editorRef.current)
    }, [])

    const commitSummary = () => {
        setEditingSummary(false)
        void saveSummary(summaryText)
    }

    const effectiveSummary = editingSummary ? summaryText : (chapter.summary || '')
    // Section breaks alone are not text. A chapter without text can be deleted directly.
    const hasText = hasBodyText(content)
    const canDeleteDirectly = !hasText

    const copyProse = async () => {
        if (!hasText) return
        try {
            await navigator.clipboard.writeText(htmlToText(content, { paragraphSeparator: '\n' }))
        } catch (error) {
            console.error('Failed to copy chapter:', error)
        }
    }

    // The text is stored first, so that if the delete fails the stored chapter is what the editor
    // shows: the delete is offered on the text as typed, which may not be saved yet.
    const deleteChapter = async () => {
        setDeleteFailed(false)
        const deleted = await saveNow() && await onDeleteChapter(chapter)
        if (!deleted && mountedRef.current) setDeleteFailed(true)
    }

    const menuButtonClass = 'flex items-center gap-1 rounded px-2 py-1 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-foreground data-[state=open]:text-background max-md:min-h-11 max-md:text-foreground'

    return (
        <>
            {/* The rest of the chapter's head, under its title: a short rule, its size, its actions and labels, its summary */}
            <div className="mb-6">
                <div className="ml-2 mt-3 h-[1.5px] w-7 bg-foreground" aria-hidden="true" />
                <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 pl-2 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                        {chapter.wordCount.toLocaleString()} {chapter.wordCount === 1 ? tCommon('word') : tCommon('words')}
                    </span>
                    {embeddingEnabled && hasText && (
                        <>
                            <span aria-hidden="true">·</span>
                            <span className="flex items-center gap-1" title={embeddingStatus?.error ?? undefined}>
                                {embeddingUpdating ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                ) : embeddingStatus?.status === 'fresh' ? (
                                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                ) : embeddingStatus?.status === 'stale' ? (
                                    <Clock3 className="h-3 w-3 text-amber-600" />
                                ) : embeddingStatus?.status === 'error' ? (
                                    <AlertCircle className="h-3 w-3 text-destructive" />
                                ) : (
                                    <Database className="h-3 w-3" />
                                )}
                                {embeddingUpdating
                                    ? t('chapter.embeddingUpdating')
                                    : embeddingStatus?.status === 'fresh'
                                      ? t('chapter.embeddingFresh')
                                      : embeddingStatus?.status === 'stale'
                                        ? t('chapter.embeddingStale')
                                        : embeddingStatus?.status === 'error'
                                          ? t('chapter.embeddingError')
                                          : t('chapter.embeddingMissing')}
                            </span>
                        </>
                    )}
                </div>
                {/* Action buttons, then the labels the chapter carries */}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground max-md:gap-1">
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button className={menuButtonClass}>
                                <MoreVertical className="h-3 w-3" />
                                {t('actions.label')}
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                            <DropdownMenuItem onClick={() => onOpenOutline(chapterId)}>
                                <ClipboardList className="h-4 w-4 mr-2" />
                                {t('outlines.action')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => onInsertChapter(chapter, 'before')}>{t('chapter.insertBefore')}</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onInsertChapter(chapter, 'after')}>{t('chapter.insertAfter')}</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => onCopyTitle(chapter)}>{t('chapter.copyTitle')}</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void copyProse()}>{t('chapter.copyProse')}</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {embeddingEnabled && hasText && (
                                <>
                                    <DropdownMenuItem
                                        disabled={embeddingBusy}
                                        onClick={() => void onUpdateEmbedding(chapterId)}
                                    >
                                        {embeddingUpdating
                                            ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            : <Database className="mr-2 h-4 w-4" />}
                                        {t('chapter.updateEmbedding')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                </>
                            )}
                            <ChapterOperationSkillMenu onRunSkill={handleChapterOperationSkillRun} />
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                variant={canDeleteDirectly ? 'destructive' : 'default'}
                                className={canDeleteDirectly ? 'text-destructive' : 'text-muted-foreground'}
                                disabled={!canDeleteDirectly}
                                onClick={() => {
                                    if (canDeleteDirectly) void deleteChapter()
                                }}
                            >
                                <Trash2 className="h-4 w-4 mr-2" />
                                {tCommon('delete')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button className={menuButtonClass}>
                                <Tag className="h-3 w-3" />
                                {t('actions.labelBtn')}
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
                                            checked={chapter.labelIds.includes(label.id)}
                                            onCheckedChange={(checked) => {
                                                const next = checked === true
                                                    ? [...chapter.labelIds, label.id]
                                                    : chapter.labelIds.filter((id) => id !== label.id)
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
                    {chapter.labelIds
                        .map((labelId) => labelsById.get(labelId))
                        .filter((label): label is NovelLabel => Boolean(label))
                        .map((label) => (
                            <Badge
                                key={label.id}
                                className="text-white border pr-1 gap-1 hover:opacity-90 transition-opacity"
                                style={{
                                    backgroundColor: label.color ?? '#000000',
                                    borderColor: label.color ?? '#000000',
                                }}
                            >
                                <span className="leading-none">{label.name}</span>
                                <button
                                    type="button"
                                    className="rounded-full p-0.5 hover:bg-white/20"
                                    onClick={() => void saveLabels(chapter.labelIds.filter((id) => id !== label.id))}
                                    aria-label={tCommon('delete')}
                                >
                                    <X className="h-3 w-3" />
                                </button>
                            </Badge>
                        ))}
                </div>
                {/* Summary: a note before the prose and as wide as it, with a hairline that lights up while it is edited */}
                <div className="ml-2 mr-6 mt-3 max-md:mr-1">
                    <TermMentionsHighlightTextarea
                        id={`chapter-summary-${chapterId}`}
                        value={effectiveSummary}
                        onTermMentionClick={handleTermMentionClick}
                        onChange={(e) => {
                            if (editingSummary) setSummaryText(e.target.value)
                        }}
                        onFocus={() => {
                            setEditingSummary(true)
                            setSummaryText(chapter.summary || '')
                        }}
                        onBlur={() => {
                            if (editingSummary) commitSummary()
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                                e.preventDefault()
                                commitSummary()
                                    ; (e.target as HTMLTextAreaElement).blur()
                            }
                            if (e.key === 'Escape') {
                                setEditingSummary(false)
                                    ; (e.target as HTMLTextAreaElement).blur()
                            }
                        }}
                        placeholder={t('chapter.addSummary')}
                        matcher={termMentionMatcher}
                        containerClassName={cn(
                            'border-l-[1.5px] transition-colors',
                            editingSummary ? 'border-vermilion text-foreground' : 'border-border text-muted-foreground hover:border-muted-foreground/40'
                        )}
                        className="block w-full text-[13px] leading-relaxed border-transparent px-2.5 py-0.5 resize-none outline-none cursor-text placeholder:text-muted-foreground/60"
                        rows={1}
                    />
                </div>
            </div>

            {/* The chapter's prose, across the page */}
            <div className="pl-2 pr-6 max-md:pl-0 max-md:pr-1">
                {overriddenChanges > 0 ? (
                    <div role="status" className="mb-2 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-foreground/80">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        <span className="min-w-0 flex-1">{t('chapter.changeOverridden', { count: overriddenChanges })}</span>
                        <button
                            type="button"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                            aria-label={t('chapter.dismissNotice')}
                            title={t('chapter.dismissNotice')}
                            onClick={() => setOverriddenChanges(0)}
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                ) : null}
                {deleteFailed ? (
                    <div role="alert" className="mb-2 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs leading-5 text-foreground/80">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
                        <span className="min-w-0 flex-1">{t('chapter.deleteFailed')}</span>
                        <button
                            type="button"
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                            aria-label={t('chapter.dismissNotice')}
                            title={t('chapter.dismissNotice')}
                            onClick={() => setDeleteFailed(false)}
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                ) : null}
                {novelId && (
                    <ChapterReviewBar
                        novelId={novelId}
                        chapterId={chapterId}
                        edits={pendingEdits}
                        notice={reviewNotice}
                        onUndoAll={handleUndoAll}
                    />
                )}
                <ContinuationContextProvider value={continuationContext}>
                    <TipTapEditor
                        content={content}
                        onChange={handleContentChange}
                        placeholder={t('chapter.commandHint')}
                        termMentionMatcher={termMentionMatcher}
                        onTermMentionClick={handleTermMentionClick}
                        extraExtensions={CHAPTER_EDITOR_EXTENSIONS}
                        revisions={revisions}
                        showSelectionFormatMenu
                        onEditorReady={handleEditorReady}
                        onSelectionUpdate={handleSelectionUpdate}
                        typewriter={typewriter}
                        commandMenu={commandMenu}
                    />
                </ContinuationContextProvider>
            </div>

            <TermMentionPreviewPopover
                novelId={novelId}
                open={Boolean(mentionPreviewEntry && mentionPreview)}
                anchorEl={mentionPreview?.anchorEl ?? null}
                entry={mentionPreviewEntry}
                onClose={() => setMentionPreview(null)}
            />
        </>
    )
})
