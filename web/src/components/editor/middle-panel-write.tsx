'use client'

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type TextareaHTMLAttributes } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    Plus,
    ClipboardList,
    FileText,
    MoreVertical,
    Trash2,
    Minimize2,
    Tag,
    X,
} from 'lucide-react'
import { ChapterEditor, type ChapterPatch } from '@/components/editor/chapter-editor'
import { ContinuationChaptersProvider } from '@/components/editor/continuation-context'
import {
    retrievalApi,
    type Chapter,
    type NovelLabel,
    type RetrievalStatusResponse,
} from '@/lib/api'
import { NOVEL_SETTINGS_CHANGED_EVENT, type NovelSettingsChangedDetail } from '@/lib/novel-settings-events'
import { RETRIEVAL_STATUS_CHANGED_EVENT, type RetrievalStatusChangedDetail } from '@/lib/retrieval-events'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { buildTermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import { TermMentionsHighlightTextarea } from '@/components/editor/terms/term-mentions-highlight-textarea'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import { canDeleteActDirectly } from '@/lib/manuscript-delete-rules'
import { WRITE_FONT_FAMILY_STACK, useWriteFormatStore, type WriteLineHeight, type WriteParagraphSpacing, type WriteTextIndent, type WriteTextSize } from '@/components/editor/write-format-store'

type ViewFilter = 'everything' | 'act' | 'chapter'

interface MiddlePanelWriteProps {
    novelId?: string
    focusMode: boolean
    viewFilter: ViewFilter
    selectedActNumber: number | null
    selectedChapterId: string | null
    labels: NovelLabel[]
    onManageLabels: () => void
    chapters: Chapter[]
    chaptersByAct: Record<number, Chapter[]>
    actNumbers: number[]
    emptyActs: Set<number>
    actTitles: Record<number, string>
    actSummaries: Record<number, string>
    actLabelIds: Record<number, string[]>
    editingChapterId: string | null
    editingTitle: string
    editingActNumber: number | null
    editingActTitle: string
    editingActSummaryNumber: number | null
    editingActSummary: string
    // Callbacks
    onExitFocusMode: () => void
    onOpenRightSidebar?: () => void
    onChapterChange: (chapterId: string, patch: ChapterPatch) => void
    onUpdateChapterTitle: (chapterId: string, newTitle: string) => void
    onUpdateActTitle: (actNumber: number, newTitle: string) => void
    onUpdateActSummary: (actNumber: number, newSummary: string) => void
    onUpdateActLabels: (actNumber: number, labelIds: string[]) => void
    onOpenOutlineForAct: (actNumber: number) => void
    onOpenOutlineForChapter: (chapterId: string) => void
    onInsertChapter: (chapter: Chapter, position: 'before' | 'after') => void
    onInsertAct: (actNumber: number, position: 'before' | 'after') => void
    /** Resolves to whether the chapter was deleted. */
    onDeleteChapter: (chapter: Chapter) => Promise<boolean>
    onDeleteAct: (actNumber: number) => void
    onCreateChapter: (actNumber: number) => void
    onCreateAct: () => void
    // State setters for editing
    setEditingChapterId: (id: string | null) => void
    setEditingTitle: (title: string) => void
    setEditingActNumber: (num: number | null) => void
    setEditingActTitle: (title: string) => void
    setEditingActSummaryNumber: (num: number | null) => void
    setEditingActSummary: (summary: string) => void
    // Helpers
    getGlobalChapterIndex: (chapterId: string) => number
    getActDisplayIndex: (actNumber: number) => number
    getActDisplayTitle: (actNumber: number) => string
    isDefaultChapterTitle: (title: string) => boolean
    isDefaultActTitle: (actNumber: number) => boolean
}

/**
 * An act's or a chapter's title. A long one wraps onto more lines instead of running out of its
 * box: a textarea of one row that is always as tall as its text, and never holds a line break.
 */
function TitleField({ value, onChange, onKeyDown, className, ...props }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'rows' | 'value'> & { value: string }) {
    const ref = useRef<HTMLTextAreaElement | null>(null)

    useLayoutEffect(() => {
        const field = ref.current
        const box = field?.parentElement
        if (!field || !box) return
        const fit = () => {
            field.style.height = 'auto'
            field.style.height = `${field.scrollHeight}px`
        }
        fit()
        // The text wraps differently when the column gets wider or narrower.
        let width = box.clientWidth
        const observer = new ResizeObserver(() => {
            if (box.clientWidth === width) return
            width = box.clientWidth
            fit()
        })
        observer.observe(box)
        return () => observer.disconnect()
    }, [value])

    return (
        <textarea
            ref={ref}
            rows={1}
            value={value}
            onChange={(e) => {
                // Pasted text can bring line breaks along.
                if (/[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*[\r\n]+\s*/g, ' ')
                onChange?.(e)
            }}
            onKeyDown={(e) => {
                // Enter ends the title; while a character is being composed it belongs to the input method.
                if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing) return
                    e.preventDefault()
                }
                onKeyDown?.(e)
            }}
            className={`block resize-none overflow-hidden ${className ?? ''}`}
            {...props}
        />
    )
}

export function MiddlePanelWrite({
    novelId,
    focusMode,
    viewFilter,
    selectedActNumber,
    selectedChapterId,
    labels,
    onManageLabels,
    chapters,
    chaptersByAct,
    actNumbers,
    emptyActs,
    actTitles,
    actSummaries,
    actLabelIds,
    editingChapterId,
    editingTitle,
    editingActNumber,
    editingActTitle,
    editingActSummaryNumber,
    editingActSummary,
    onExitFocusMode,
    onOpenRightSidebar,
    onChapterChange,
    onUpdateChapterTitle,
    onUpdateActTitle,
    onUpdateActSummary,
    onUpdateActLabels,
    onOpenOutlineForAct,
    onOpenOutlineForChapter,
    onInsertChapter,
    onInsertAct,
    onDeleteChapter,
    onDeleteAct,
    onCreateChapter,
    onCreateAct,
    setEditingChapterId,
    setEditingTitle,
    setEditingActNumber,
    setEditingActTitle,
    setEditingActSummaryNumber,
    setEditingActSummary,
    getGlobalChapterIndex,
    getActDisplayIndex,
    getActDisplayTitle,
    isDefaultChapterTitle,
    isDefaultActTitle,
}: MiddlePanelWriteProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const tLabels = useTranslations('editor.labels')
    const { fontFamily, lineHeight, paragraphSpacing, textIndent, textSize } = useWriteFormatStore()

    const writeFormatStyle = useMemo(() => {
        const textSizeMap: Record<WriteTextSize, string> = {
            sm: '0.95rem',
            md: '1rem',
            lg: '1.125rem',
            xl: '1.25rem',
        }

        const lineHeightMap: Record<WriteLineHeight, string> = {
            tight: '1.45',
            normal: '1.75',
            relaxed: '1.95',
            loose: '2.15',
        }

        const paragraphSpacingMap: Record<WriteParagraphSpacing, string> = {
            none: '0',
            sm: '0.5em',
            md: '1em',
            lg: '1.5em',
        }

        const textIndentMap: Record<WriteTextIndent, string> = {
            none: '0',
            sm: '1em',
            md: '2em',
        }

        return {
            ['--onw-write-font-family' as unknown as keyof CSSProperties]: WRITE_FONT_FAMILY_STACK[fontFamily] ?? WRITE_FONT_FAMILY_STACK.sans,
            ['--onw-write-font-size' as unknown as keyof CSSProperties]: textSizeMap[textSize],
            ['--onw-write-line-height' as unknown as keyof CSSProperties]: lineHeightMap[lineHeight],
            ['--onw-write-paragraph-spacing' as unknown as keyof CSSProperties]: paragraphSpacingMap[paragraphSpacing],
            ['--onw-write-text-indent' as unknown as keyof CSSProperties]: textIndentMap[textIndent],
        } as CSSProperties
    }, [fontFamily, lineHeight, paragraphSpacing, textIndent, textSize])
    const termEntries = useStoredTermEntries(novelId)
    const termMentionMatcher = useMemo(() => buildTermMentionMatcher(termEntries), [termEntries])
    const termEntriesById = useMemo(() => new Map(termEntries.map((entry) => [entry.id, entry])), [termEntries])
    const labelsById = useMemo(() => new Map(labels.map((label) => [label.id, label])), [labels])

    const [summaryMentionPreview, setSummaryMentionPreview] = useState<{ termId: string; anchorEl: HTMLElement } | null>(null)
    const [retrievalStatus, setRetrievalStatus] = useState<RetrievalStatusResponse | null>(null)
    const [embeddingUpdatingChapterId, setEmbeddingUpdatingChapterId] = useState<string | null>(null)
    const embeddingUpdatingRef = useRef<string | null>(null)

    // What the chapter editors call back into, read when they call. The callbacks they are given
    // keep their identity, so a chapter editor renders again only when its own chapter changes.
    const latestRef = useRef({ onInsertChapter, onDeleteChapter, editingChapterId, editingTitle, getGlobalChapterIndex })
    useEffect(() => {
        latestRef.current = { onInsertChapter, onDeleteChapter, editingChapterId, editingTitle, getGlobalChapterIndex }
    })

    const refreshRetrievalStatus = useCallback(async () => {
        if (!novelId) return
        try {
            setRetrievalStatus(await retrievalApi.status(novelId))
        } catch (error) {
            console.error('Failed to load chapter embedding status:', error)
        }
    }, [novelId])

    useEffect(() => {
        void refreshRetrievalStatus()
        const settingsHandler = (event: Event) => {
            const detail = (event as CustomEvent<NovelSettingsChangedDetail>).detail
            if (detail?.novelId && detail.novelId !== novelId) return
            void refreshRetrievalStatus()
        }
        const retrievalHandler = (event: Event) => {
            const detail = (event as CustomEvent<RetrievalStatusChangedDetail>).detail
            if (!detail || detail.novelId !== novelId) return
            setRetrievalStatus(detail.status)
        }
        window.addEventListener(NOVEL_SETTINGS_CHANGED_EVENT, settingsHandler)
        window.addEventListener(RETRIEVAL_STATUS_CHANGED_EVENT, retrievalHandler)
        return () => {
            window.removeEventListener(NOVEL_SETTINGS_CHANGED_EVENT, settingsHandler)
            window.removeEventListener(RETRIEVAL_STATUS_CHANGED_EVENT, retrievalHandler)
        }
    }, [novelId, refreshRetrievalStatus])

    const retrievalStatusByChapterId = useMemo(
        () => new Map(retrievalStatus?.statuses.map((status) => [status.chapterId, status]) ?? []),
        [retrievalStatus]
    )

    const handleChapterContentIndexed = useCallback((chapterId: string) => {
        setRetrievalStatus((current) => {
            if (!current?.embeddingEnabled) return current
            if (!current.statuses.some((status) => status.chapterId === chapterId && status.status === 'fresh')) return current
            return {
                ...current,
                statuses: current.statuses.map((status) =>
                    status.chapterId === chapterId && status.status === 'fresh'
                        ? { ...status, status: 'stale' as const }
                        : status
                ),
                counts: {
                    ...current.counts,
                    fresh: Math.max(0, current.counts.fresh - 1),
                    stale: current.counts.stale + 1,
                },
            }
        })
    }, [])

    const handleUpdateChapterEmbedding = useCallback(async (chapterId: string) => {
        if (!novelId || embeddingUpdatingRef.current) return
        embeddingUpdatingRef.current = chapterId
        setEmbeddingUpdatingChapterId(chapterId)
        try {
            await retrievalApi.updateEmbeddings(novelId, chapterId)
        } catch (error) {
            console.error('Failed to update chapter embedding:', error)
        } finally {
            await refreshRetrievalStatus()
            embeddingUpdatingRef.current = null
            setEmbeddingUpdatingChapterId(null)
        }
    }, [novelId, refreshRetrievalStatus])

    const handleSummaryTermMentionClick = useCallback((termId: string, anchorEl: HTMLElement) => {
        setSummaryMentionPreview((prev) => {
            if (prev?.termId === termId && prev.anchorEl === anchorEl) return null
            return { termId, anchorEl }
        })
    }, [])

    const summaryMentionPreviewEntry = useMemo(() => {
        if (!summaryMentionPreview) return null
        return termEntriesById.get(summaryMentionPreview.termId) ?? null
    }, [summaryMentionPreview, termEntriesById])

    const handleInsertChapter = useCallback((chapter: Chapter, position: 'before' | 'after') => {
        latestRef.current.onInsertChapter(chapter, position)
    }, [])

    const handleDeleteChapter = useCallback((chapter: Chapter) => latestRef.current.onDeleteChapter(chapter), [])

    const handleCopyTitle = useCallback(async (chapter: Chapter) => {
        const latest = latestRef.current
        const text = latest.editingChapterId === chapter.id
            ? latest.editingTitle.trim() || t('chapter.defaultTitle', { number: latest.getGlobalChapterIndex(chapter.id) })
            : chapter.title
        if (!text.trim()) return
        try {
            await navigator.clipboard.writeText(text)
        } catch (error) {
            console.error('Failed to copy chapter title:', error)
        }
    }, [t])

    // A line across the page that holds what can be added at that place.
    const renderAddLine = (actions: Array<{ label: string; onClick: () => void }>) => (
        <div className="mb-16 flex items-center gap-2 pl-2 pr-1 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
            {actions.map((action) => (
                <button
                    key={action.label}
                    type="button"
                    className="flex items-center gap-1 rounded px-2 py-1 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
                    onClick={action.onClick}
                >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    {action.label}
                </button>
            ))}
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>
    )

    // The gap between two chapters. Pointing at it shows where a chapter can be put in between;
    // the chapter's own menu inserts one too, so the keyboard skips this.
    const renderInsertGap = (chapter: Chapter) => (
        <div className="group/insert flex h-16 items-center">
            <div className="pointer-events-none flex flex-1 items-center gap-2 pl-2 pr-1 opacity-0 transition-opacity duration-200 group-hover/insert:pointer-events-auto group-hover/insert:opacity-100 group-hover/insert:delay-150">
                <span className="flex-1 border-t border-dashed border-muted-foreground/30" aria-hidden="true" />
                <button
                    type="button"
                    tabIndex={-1}
                    className="flex items-center gap-1 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                    onClick={() => onInsertChapter(chapter, 'after')}
                >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    {t('chapter.newChapter')}
                </button>
                <span className="flex-1 border-t border-dashed border-muted-foreground/30" aria-hidden="true" />
            </div>
        </div>
    )

    // One chapter: its number and title here, the rest of its head and its prose in the editor.
    // `insertAfter`: another chapter follows it on the page, with a gap to insert one in between.
    const renderChapterContent = (chapter: Chapter, insertAfter = false) => {
        // An untitled chapter's title is its number already: the line above it would say it twice.
        // The line keeps its place, so naming the chapter moves nothing.
        const titleIsNumber = isDefaultChapterTitle(chapter.title)
            && !(editingChapterId === chapter.id && editingTitle.trim() !== '')

        return (
        <Fragment key={chapter.id}>
        <div id={`chapter-${chapter.id}`} className={insertAfter ? undefined : 'mb-16'}>
            <div className="pl-2">
                {/* Chapter number */}
                <div className={`text-xs uppercase tracking-[0.3em] text-vermilion ${titleIsNumber ? 'invisible' : ''}`}>
                    {t('chapter.defaultTitle', { number: getGlobalChapterIndex(chapter.id) })}
                </div>
                {/* Chapter title */}
                <TitleField
                    value={editingChapterId === chapter.id ? editingTitle : chapter.title}
                    onChange={(e) => {
                        if (editingChapterId === chapter.id) {
                            setEditingTitle(e.target.value)
                        }
                    }}
                    onFocus={() => {
                        setEditingChapterId(chapter.id)
                        setEditingTitle(isDefaultChapterTitle(chapter.title) ? '' : chapter.title)
                    }}
                    onBlur={() => {
                        if (editingChapterId === chapter.id) {
                            onUpdateChapterTitle(chapter.id, editingTitle)
                        }
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            // Leaving the field saves the title.
                            e.currentTarget.blur()
                        } else if (e.key === 'Escape') {
                            setEditingChapterId(null)
                            e.currentTarget.blur()
                        }
                    }}
                    placeholder={chapter.title || t('chapter.untitledChapter')}
                    className={`onw-title-serif mt-1 text-[2rem] leading-tight font-medium bg-transparent rounded px-2 py-1 -ml-2 outline-none w-full max-w-2xl cursor-text
                        ${editingChapterId === chapter.id
                            ? 'ring-2 ring-ring bg-muted/50'
                            : 'hover:bg-muted/30'}
                        placeholder:text-muted-foreground`}
                />
            </div>

            {/* The chapter list reaches only the continuation panels; the memoised editor is left alone. */}
            <ContinuationChaptersProvider chapters={chapters}>
                <ChapterEditor
                    novelId={novelId}
                    chapter={chapter}
                    chapterNumber={getGlobalChapterIndex(chapter.id)}
                    onChapterChange={onChapterChange}
                    termMentionMatcher={termMentionMatcher}
                    termEntries={termEntries}
                    labels={labels}
                    onManageLabels={onManageLabels}
                    onOpenRightSidebar={onOpenRightSidebar}
                    embeddingEnabled={retrievalStatus?.embeddingEnabled ?? false}
                    embeddingStatus={retrievalStatusByChapterId.get(chapter.id) ?? null}
                    embeddingUpdating={embeddingUpdatingChapterId === chapter.id}
                    embeddingBusy={embeddingUpdatingChapterId !== null}
                    onContentIndexed={handleChapterContentIndexed}
                    onUpdateEmbedding={handleUpdateChapterEmbedding}
                    onOpenOutline={onOpenOutlineForChapter}
                    onInsertChapter={handleInsertChapter}
                    onDeleteChapter={handleDeleteChapter}
                    onCopyTitle={handleCopyTitle}
                />
            </ContinuationChaptersProvider>
        </div>
        {insertAfter && renderInsertGap(chapter)}
        </Fragment>
        )
    }

    const renderChapters = (actChapters: Chapter[]) =>
        actChapters.map((chapter, index) => renderChapterContent(chapter, index < actChapters.length - 1))

    const actMenuButtonClass = 'flex items-center gap-1 rounded px-2 py-1 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-foreground data-[state=open]:text-background max-md:min-h-11'

    // An act's head: its number, title, size, actions, labels and summary, centred like a part page.
    const renderActHeader = (actNum: number, actChapters: Chapter[]) => {
        const canDeleteDirectly = canDeleteActDirectly(actChapters)
        const actTitleIsNumber = isDefaultActTitle(actNum)
            && !(editingActNumber === actNum && editingActTitle.trim() !== '')

        return (
        <div id={`act-${actNum}`} className="mb-12 flex flex-col items-center border-b px-2 pt-6 pb-10">
            {/* Act number; hidden when the title says the same. The left padding makes up for the tracking after the last letter. */}
            <div className={`pl-[0.3em] text-xs uppercase tracking-[0.3em] text-vermilion ${actTitleIsNumber ? 'invisible' : ''}`}>
                {t('act.defaultTitle', { number: getActDisplayIndex(actNum) })}
            </div>
            {/* Act title */}
            <TitleField
                value={editingActNumber === actNum ? editingActTitle : (actTitles[actNum] || getActDisplayTitle(actNum))}
                onChange={(e) => {
                    if (editingActNumber === actNum) {
                        setEditingActTitle(e.target.value)
                    }
                }}
                onFocus={() => {
                    setEditingActNumber(actNum)
                    setEditingActTitle(isDefaultActTitle(actNum) ? '' : actTitles[actNum])
                }}
                onBlur={() => {
                    if (editingActNumber === actNum) {
                        onUpdateActTitle(actNum, editingActTitle)
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                        onUpdateActTitle(actNum, editingActTitle)
                        e.currentTarget.blur()
                    } else if (e.key === 'Escape') {
                        setEditingActNumber(null)
                        e.currentTarget.blur()
                    }
                }}
                placeholder={getActDisplayTitle(actNum)}
                className={`onw-title-serif mt-1 text-[1.75rem] leading-tight font-medium text-center bg-transparent rounded px-4 py-1 outline-none w-full max-w-md cursor-text
                    ${editingActNumber === actNum
                        ? 'ring-2 ring-ring bg-muted/50'
                        : 'hover:bg-muted/30'}
                    placeholder:text-muted-foreground`}
            />
            <div className="mt-3 h-[1.5px] w-7 bg-foreground" aria-hidden="true" />
            {/* Act stats */}
            <div className="mt-3 text-xs text-muted-foreground tabular-nums">
                {actChapters.length.toLocaleString()} {actChapters.length === 1 ? t('view.chapter') : t('view.chapters')}
                <span className="mx-1.5" aria-hidden="true">·</span>
                {actChapters.reduce((sum, c) => sum + c.wordCount, 0).toLocaleString()} {tCommon('words')}
            </div>
            {/* Action buttons, then the labels the act carries */}
            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button className={actMenuButtonClass}>
                            <MoreVertical className="h-3 w-3" />
                            {t('actions.label')}
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                        <DropdownMenuItem onClick={() => onOpenOutlineForAct(actNum)}>
                            <ClipboardList className="h-4 w-4 mr-2" />
                            {t('outlines.action')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => onInsertAct(actNum, 'before')}>{t('act.insertActBefore')}</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onInsertAct(actNum, 'after')}>{t('act.insertActAfter')}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            variant={canDeleteDirectly ? 'destructive' : 'default'}
                            className={canDeleteDirectly ? 'text-destructive' : 'text-muted-foreground'}
                            disabled={!canDeleteDirectly}
                            onClick={() => {
                                if (canDeleteDirectly) {
                                    onDeleteAct(actNum)
                                }
                            }}
                        >
                            <Trash2 className="h-4 w-4 mr-2" />
                            {t('act.deleteAct')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button className={actMenuButtonClass}>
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
                                        checked={(actLabelIds[actNum] ?? []).includes(label.id)}
                                        onCheckedChange={(checked) => {
                                            const isChecked = checked === true
                                            const current = actLabelIds[actNum] ?? []
                                            const next = isChecked
                                                ? [...current, label.id]
                                                : current.filter((id) => id !== label.id)
                                            onUpdateActLabels(actNum, next)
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
                {(actLabelIds[actNum] ?? [])
                    .map((labelId) => labelsById.get(labelId))
                    .filter(Boolean)
                    .map((label) => (
                        <Badge
                            key={label!.id}
                            className="text-white border pr-1 gap-1 hover:opacity-90 transition-opacity"
                            style={{
                                backgroundColor: label!.color ?? '#000000',
                                borderColor: label!.color ?? '#000000',
                            }}
                        >
                            <span className="leading-none">{label!.name}</span>
                            <button
                                type="button"
                                className="rounded-full p-0.5 hover:bg-white/20"
                                onClick={() => onUpdateActLabels(actNum, (actLabelIds[actNum] ?? []).filter((id) => id !== label!.id))}
                                aria-label={tCommon('delete')}
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </Badge>
                    ))}
            </div>
            {/* Summary: centred under the head across the page, underlined while it is edited */}
            <div className="mt-3 w-full px-4 max-md:px-0">
                <TermMentionsHighlightTextarea
                    value={editingActSummaryNumber === actNum ? editingActSummary : (actSummaries[actNum] || '')}
                    onTermMentionClick={handleSummaryTermMentionClick}
                    onChange={(e) => {
                        if (editingActSummaryNumber === actNum) {
                            setEditingActSummary(e.target.value)
                        }
                    }}
                    onFocus={() => {
                        setEditingActSummaryNumber(actNum)
                        setEditingActSummary(actSummaries[actNum] || '')
                    }}
                    onBlur={() => {
                        if (editingActSummaryNumber === actNum) {
                            onUpdateActSummary(actNum, editingActSummary)
                        }
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault()
                            onUpdateActSummary(actNum, editingActSummary)
                                ; (e.target as HTMLTextAreaElement).blur()
                        }
                        if (e.key === 'Escape') {
                            setEditingActSummaryNumber(null)
                                ; (e.target as HTMLTextAreaElement).blur()
                        }
                    }}
                    placeholder={t('act.addSummary')}
                    matcher={termMentionMatcher}
                    containerClassName={`border-b-[1.5px] transition-colors ${editingActSummaryNumber === actNum ? 'border-vermilion text-foreground' : 'border-transparent text-muted-foreground'}`}
                    className="block w-full text-center text-[13px] leading-relaxed border-transparent px-2.5 py-0.5 resize-none outline-none cursor-text placeholder:text-muted-foreground/60"
                    textareaClassName="onw-editor-scrollbar max-h-40 overflow-y-auto overscroll-contain"
                    style={{ maxHeight: '10rem', overflowY: 'auto' }}
                    rows={1}
                />
            </div>
        </div>
        )
    }

    return (
        <div
            className={`${focusMode ? 'mx-auto max-w-2xl pt-16 px-8' : 'flex-1 pl-5 pr-2'} py-8 onw-middle-panel-write`}
            style={writeFormatStyle}
        >
            {/* Focus mode exit button */}
            {focusMode && (
                <Button
                    variant="ghost"
                    size="icon"
                    className="absolute top-4 right-4 z-10"
                    onClick={onExitFocusMode}
                    title={t('header.exitFocus')}
                >
                    <Minimize2 className="h-5 w-5" />
                </Button>
            )}

            {/* Chapter focus view */}
            {viewFilter === 'chapter' && selectedChapterId ? (() => {
                const chapter = chapters.find(c => c.id === selectedChapterId)
                if (!chapter) return null
                return renderChapterContent(chapter)
            })() : viewFilter === 'act' && selectedActNumber ? (
                /* Act focus view */
                <div>
                    {/* Act Header - NovelCrafter style with centered title and aligned Actions */}
                    {renderActHeader(selectedActNumber, chaptersByAct[selectedActNumber] || [])}

                    {/* Chapters in this act (if any) */}
                    {renderChapters(chaptersByAct[selectedActNumber] || [])}

                    {/* The act's end: a chapter can be added to it, or an act after it */}
                    {renderAddLine([
                        { label: t('chapter.newChapter'), onClick: () => onCreateChapter(selectedActNumber) },
                        { label: t('act.newAct'), onClick: () => onInsertAct(selectedActNumber, 'after') },
                    ])}
                </div>
            ) : actNumbers.length > 0 || emptyActs.size > 0 ? (
                /* Everything view: show all acts */
                <>
                    {actNumbers.map((actNum, actIndex) => {
                        const actChapters = chaptersByAct[actNum] || []
                        const isLastAct = actIndex === actNumbers.length - 1
                        return (
                            <div key={actNum}>
                                {/* Act Header - NovelCrafter style with aligned Actions */}
                                {renderActHeader(actNum, actChapters)}

                                {renderChapters(actChapters)}

                                {/* The act's end: a chapter can be added to it, and after the last act a new act */}
                                {renderAddLine([
                                    { label: t('chapter.newChapter'), onClick: () => onCreateChapter(actNum) },
                                    ...(isLastAct ? [{ label: t('act.newAct'), onClick: onCreateAct }] : []),
                                ])}
                            </div>
                        )
                    })}

                    {actNumbers.length === 0 && renderAddLine([{ label: t('act.newAct'), onClick: onCreateAct }])}
                </>
            ) : (
                /* No acts/chapters at all */
                <div className="h-full flex items-center justify-center text-muted-foreground min-h-[400px]">
                    <div className="text-center">
                        <FileText className="h-16 w-16 mx-auto mb-4 opacity-50" />
                        <p>{t('sidebar.startWriting')}</p>
                        <Button className="mt-4" onClick={() => onCreateChapter(1)}>
                            <Plus className="h-4 w-4 mr-2" />
                            {t('chapter.createFirstChapter')}
                        </Button>
                    </div>
                </div>
            )}

            <TermMentionPreviewPopover
                novelId={novelId}
                open={Boolean(summaryMentionPreview && summaryMentionPreviewEntry)}
                anchorEl={summaryMentionPreview?.anchorEl ?? null}
                entry={summaryMentionPreviewEntry}
                onClose={() => setSummaryMentionPreview(null)}
            />
        </div>
    )
}
