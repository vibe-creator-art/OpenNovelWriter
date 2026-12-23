import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { Archive, Check, ChevronDown, Copy, EyeOff, History, ImagePlus, MoreHorizontal, Search, Trash2, Zap } from 'lucide-react'
import {
    FLOATING_PANEL_KICKER,
    FloatingPanelBar,
    FloatingPanelBarButton,
    FloatingPanelBody,
    FloatingPanelFooter,
    FloatingPanelFooterButton,
    FloatingPanelTitleInput,
} from '@/components/editor/floating-panel'
import type { TermCategory, TermEntry, TermEntryAiContextPolicy } from '@/components/editor/terms/types'
import type { TermEntryPanelTab } from '@/components/editor/terms/term-entry-events'
import { TERM_ENTRY_COLOR_IDS, getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import { countWords, normalizeTagKey, normalizeTagList, parseTagsInput, renderIconSpec } from '@/components/editor/terms/utils'
import { ImageField } from '@/components/image/image-field'
import { parseImageCrop, serializeImageCrop } from '@/lib/image-crop'
import { recordRevisionHistory } from '@/lib/revision-history'
import { TermEntryHistoryDialog } from '@/components/editor/terms/term-entry-history-dialog'
import { TermAvatar } from '@/components/editor/terms/term-avatar'
import { TermEntryChips } from '@/components/editor/terms/term-entry-chips'
import { useCommitOnUnmount } from '@/components/editor/terms/use-commit-on-unmount'
import { TermEntryMentionStrip } from '@/components/editor/terms/term-entry-mention-strip'
import { TermEntryMentionsTab } from '@/components/editor/terms/term-entry-mentions-tab'
import { TermEntryRelationsTab } from '@/components/editor/terms/term-entry-relations-tab'
import { TermEntryResearchTab } from '@/components/editor/terms/term-entry-research-tab'
import { TermEntryGalleryTab } from '@/components/editor/terms/term-entry-gallery-tab'
import { TermEntryExperiencesTab } from '@/components/editor/terms/term-entry-experiences-tab'
import { outlineApi, snippetApi, type Chapter, type Outline, type Snippet } from '@/lib/api'
import { normalizeTermTitleKey } from '@/lib/term-state'
import { splitTermExperiences } from '@/lib/term-template'
import {
    scanEntryChapterMentionCounts,
    scanEntryManuscriptMentions,
    scanEntrySummaryMentionChapters,
} from '@/components/editor/terms/manuscript-mentions'
import { scanTermDescriptionMentions } from '@/components/editor/terms/term-description-mentions'
import { scanSnippetMentions } from '@/components/editor/terms/snippet-mentions'
import { scanOutlineMentions } from '@/components/editor/terms/outline-mentions'
import { buildTermMentionMatcher, splitAliases, toMentionPhraseKey } from '@/components/editor/terms/term-mentions-utils'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import { NoteEditor } from '@/components/editor/note-editor/note-editor'

type TermEntryPanelProps = {
    novelId?: string
    entry: TermEntry
    entries: TermEntry[]
    manuscriptChapters?: Chapter[]
    category: TermCategory
    categories: TermCategory[]
    allTags: string[]
    initialTab?: TermEntryPanelTab
    onClose: () => void
    onNavigateToEntry: (entryId: string, tab: TermEntryPanelTab) => void
    onNavigateToManuscript?: (chapterId: string, termId?: string, target?: 'manuscript' | 'summary') => void
    onNavigateToSnippet?: (snippetId: string) => void
    onNavigateToOutline?: (target: { kind: 'act'; actNumber: number } | { kind: 'chapter'; chapterId: string }) => void
    onArchive: () => void
    onDelete: () => void
    onAddRelation: (otherEntryId: string) => void
    onUpdateRelation: (relationId: string, patch: { direction?: 'outgoing' | 'incoming' | 'bidirectional'; label?: string }) => void
    onDeleteRelation: (relationId: string) => void
    onUpdate: (patch: Partial<TermEntry>) => void
}

type TitleDraftState = {
    entryId: string
    savedTitle: string
    draft: string
    error: string | null
}

const AI_CONTEXT_POLICIES: ReadonlyArray<{ id: TermEntryAiContextPolicy; icon: typeof Zap }> = [
    { id: 'always', icon: Zap },
    { id: 'detected', icon: Search },
    { id: 'never', icon: EyeOff },
]

type PanelTab = { id: TermEntryPanelTab; label: string; count?: number }

/** The panel's tabs. The line under the open one slides to the next one picked. */
function PanelTabs({ tabs, active, onChange }: { tabs: PanelTab[]; active: TermEntryPanelTab; onChange: (tab: TermEntryPanelTab) => void }) {
    const listRef = useRef<HTMLDivElement | null>(null)
    const markRef = useRef<HTMLSpanElement | null>(null)
    // A tab is as wide as its label and count, so the line is placed again when either changes.
    const widths = tabs.map((tab) => `${tab.label}${tab.count ?? ''}`).join('|')

    useLayoutEffect(() => {
        const list = listRef.current
        const mark = markRef.current
        if (!list || !mark) return
        const place = () => {
            const tab = list.querySelector<HTMLElement>('[aria-selected="true"]')
            if (!tab) return
            mark.style.width = `${tab.offsetWidth}px`
            mark.style.transform = `translateX(${tab.offsetLeft}px)`
        }
        place()
        // The first placing is not a move: the line only starts to slide after it.
        const frame = requestAnimationFrame(() => { mark.dataset.placed = 'true' })
        const observer = new ResizeObserver(place)
        observer.observe(list)
        return () => {
            cancelAnimationFrame(frame)
            observer.disconnect()
        }
    }, [active, widths])

    return (
        <div
            ref={listRef}
            role="tablist"
            className="relative mt-2 flex shrink-0 items-center gap-4 overflow-x-auto overscroll-x-contain border-b px-5 [scrollbar-width:none] max-md:px-4"
        >
            {tabs.map((tab) => (
                <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active === tab.id}
                    onClick={() => onChange(tab.id)}
                    className={cn(
                        'shrink-0 whitespace-nowrap py-2 text-sm outline-none transition-colors focus-visible:text-foreground focus-visible:underline max-md:min-h-11',
                        active === tab.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                    )}
                >
                    {tab.label}
                    {tab.count ? <span className="ml-1 text-xs tabular-nums text-muted-foreground/70">{tab.count}</span> : null}
                </button>
            ))}
            <span
                ref={markRef}
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-foreground duration-200 ease-out data-[placed=true]:transition-[transform,width] motion-reduce:transition-none"
            />
        </div>
    )
}

/** One term, opened beside the list: who or what it is, where the manuscript names it, and its notes. */
export function TermEntryPanel({
    novelId,
    entry,
    entries,
    manuscriptChapters,
    category,
    categories,
    allTags,
    initialTab,
    onClose,
    onNavigateToEntry,
    onNavigateToManuscript,
    onNavigateToSnippet,
    onNavigateToOutline,
    onArchive,
    onDelete,
    onAddRelation,
    onUpdateRelation,
    onDeleteRelation,
    onUpdate,
}: TermEntryPanelProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const [activeTab, setActiveTab] = useState<TermEntryPanelTab>(initialTab ?? 'details')
    const [researchTab, setResearchTab] = useState<'notes' | 'external'>('notes')
    const [historyOpen, setHistoryOpen] = useState(false)
    const [historyField, setHistoryField] = useState<'description' | 'researchNotes'>('description')
    const [copied, setCopied] = useState(false)
    const [titleState, setTitleState] = useState<TitleDraftState>(() => ({
        entryId: entry.id,
        savedTitle: entry.title,
        draft: entry.title,
        error: null,
    }))
    const visibleTitleState =
        titleState.entryId === entry.id && titleState.savedTitle === entry.title
            ? titleState
            : { entryId: entry.id, savedTitle: entry.title, draft: entry.title, error: null }
    const titleDraft = visibleTitleState.draft
    const titleError = visibleTitleState.error

    const footerField =
        activeTab === 'details' ? 'description' : activeTab === 'research' && researchTab === 'notes' ? 'researchNotes' : null
    const footerValue =
        footerField === 'description'
            ? entry.description ?? ''
            : footerField === 'researchNotes'
                ? entry.researchNotes ?? ''
                : ''
    const wordCount = useMemo(() => countWords(footerValue), [footerValue])

    const historyItems = useMemo(
        () => (historyField === 'researchNotes' ? entry.researchNotesHistory ?? [] : entry.history ?? []),
        [entry.history, entry.researchNotesHistory, historyField]
    )
    const currentHistoryValue = historyField === 'researchNotes' ? entry.researchNotes ?? '' : entry.description ?? ''

    const colorId = getTermEntryColorId(entry.color)
    const colorClasses = getTermEntryColorClasses(colorId)
    const titleAccent = colorId !== 'black'
    const aiContextPolicy = entry.aiContextPolicy ?? 'detected'
    const PolicyIcon = AI_CONTEXT_POLICIES.find((policy) => policy.id === aiContextPolicy)?.icon ?? Search
    const aliases = useMemo(() => splitAliases(entry.aliases), [entry.aliases])
    const tags = useMemo(() => normalizeTagList(entry.tags), [entry.tags])
    const hasProtectedContent = Boolean((entry.description ?? '').trim() || (entry.researchNotes ?? '').trim())
    const termMentionMatcher = useMemo(() => buildTermMentionMatcher(entries), [entries])
    const termEntriesById = useMemo(() => new Map(entries.map((item) => [item.id, item] as const)), [entries])
    const [mentionPreview, setMentionPreview] = useState<{ termId: string; anchorEl: HTMLElement } | null>(null)

    const handleTermMentionClick = useCallback((termId: string, anchorEl: HTMLElement) => {
        setMentionPreview((prev) => {
            if (prev?.termId === termId && prev.anchorEl === anchorEl) return null
            return { termId, anchorEl }
        })
    }, [setMentionPreview])

    const mentionPreviewEntry = useMemo(() => {
        if (!mentionPreview) return null
        return termEntriesById.get(mentionPreview.termId) ?? null
    }, [mentionPreview, termEntriesById])

    const hasDuplicateTitle = useCallback(
        (value: string) => {
            const key = normalizeTermTitleKey(value)
            if (!key) return false
            return entries.some((candidate) => candidate.id !== entry.id && !candidate.archived && normalizeTermTitleKey(candidate.title) === key)
        },
        [entry.id, entries]
    )

    const commitTitleDraft = useCallback(() => {
        const nextTitle = titleDraft.trim()
        if (!nextTitle) {
            setTitleState({ entryId: entry.id, savedTitle: entry.title, draft: entry.title, error: null })
            return
        }

        if (nextTitle === entry.title.trim()) {
            setTitleState({ entryId: entry.id, savedTitle: entry.title, draft: nextTitle, error: null })
            return
        }

        if (hasDuplicateTitle(nextTitle)) {
            setTitleState({
                entryId: entry.id,
                savedTitle: entry.title,
                draft: entry.title,
                error: t('terms.createErrors.duplicateTitle'),
            })
            return
        }

        setTitleState({ entryId: entry.id, savedTitle: entry.title, draft: nextTitle, error: null })
        onUpdate({ title: nextTitle })
    }, [entry.id, entry.title, hasDuplicateTitle, onUpdate, t, titleDraft])
    useCommitOnUnmount(commitTitleDraft)

    const chapterIndexById = useMemo(() => {
        const map = new Map<string, number>()
        if (!manuscriptChapters?.length) return map
        const sorted = manuscriptChapters.slice().sort((a, b) => a.actNumber - b.actNumber || a.order - b.order)
        sorted.forEach((chapter, idx) => map.set(chapter.id, idx + 1))
        return map
    }, [manuscriptChapters])

    const chapterTitleById = useMemo(() => {
        return new Map((manuscriptChapters ?? []).map((chapter) => [chapter.id, chapter.title] as const))
    }, [manuscriptChapters])

    const mentionCounts = useMemo(
        () => scanEntryChapterMentionCounts(entry.title, entry.aliases, manuscriptChapters ?? []),
        [entry.title, entry.aliases, manuscriptChapters]
    )
    const firstMention = useMemo(() => mentionCounts.chapters.find((chapter) => chapter.count > 0), [mentionCounts])
    const lastMention = useMemo(() => mentionCounts.chapters.findLast((chapter) => chapter.count > 0), [mentionCounts])

    const manuscriptMentionDetails = useMemo(() => {
        if (activeTab !== 'mentions') return { totalCount: mentionCounts.totalCount, groups: [] }
        if (!manuscriptChapters?.length) return { totalCount: mentionCounts.totalCount, groups: [] }
        return scanEntryManuscriptMentions(entry.title, entry.aliases, manuscriptChapters)
    }, [activeTab, entry.title, entry.aliases, manuscriptChapters, mentionCounts.totalCount])

    const summaryMentionData = useMemo(() => {
        if (activeTab !== 'mentions') return { totalCount: 0, chapters: [] }
        if (!manuscriptChapters?.length) return { totalCount: 0, chapters: [] }
        return scanEntrySummaryMentionChapters(entry.title, entry.aliases, manuscriptChapters)
    }, [activeTab, entry.title, entry.aliases, manuscriptChapters])

    const termDescriptionMentionData = useMemo(() => {
        if (activeTab !== 'mentions') return { count: 0, mentions: [] }
        return scanTermDescriptionMentions({ entryId: entry.id, title: entry.title, aliases: entry.aliases }, entries)
    }, [activeTab, entry.id, entry.title, entry.aliases, entries])

    const [snippets, setSnippets] = useState<Snippet[] | null>(null)
    const [snippetsError, setSnippetsError] = useState(false)

    const snippetsStatus = useMemo(() => {
        if (snippetsError) return 'error' as const
        if (snippets === null) return activeTab === 'mentions' ? ('loading' as const) : ('idle' as const)
        return 'loaded' as const
    }, [activeTab, snippets, snippetsError])

    useEffect(() => {
        if (activeTab !== 'mentions') return
        if (!novelId) return
        if (snippets !== null) return
        if (snippetsError) return

        let canceled = false

        snippetApi
            .list(novelId)
            .then((items) => {
                if (canceled) return
                setSnippets(items)
            })
            .catch((error) => {
                console.error('Failed to load snippets for mentions:', error)
                if (canceled) return
                setSnippetsError(true)
            })

        return () => {
            canceled = true
        }
    }, [activeTab, novelId, snippets, snippetsError])

    const snippetMentionData = useMemo(() => {
        if (activeTab !== 'mentions') return { count: 0, mentions: [] }
        if (snippetsStatus !== 'loaded' || !snippets) return { count: 0, mentions: [] }
        return scanSnippetMentions({ title: entry.title, aliases: entry.aliases }, snippets)
    }, [activeTab, entry.title, entry.aliases, snippets, snippetsStatus])

    const [outlines, setOutlines] = useState<Outline[] | null>(null)
    const [outlinesError, setOutlinesError] = useState(false)

    const outlinesStatus = useMemo(() => {
        if (outlinesError) return 'error' as const
        if (outlines === null) return activeTab === 'mentions' ? ('loading' as const) : ('idle' as const)
        return 'loaded' as const
    }, [activeTab, outlines, outlinesError])

    useEffect(() => {
        if (activeTab !== 'mentions') return
        if (!novelId) return
        if (outlines !== null) return
        if (outlinesError) return

        let canceled = false

        const load = async () => {
            try {
                const summaries = await outlineApi.list(novelId)
                if (canceled) return
                if (summaries.length === 0) {
                    setOutlines([])
                    return
                }

                const details: Outline[] = []
                const batchSize = 6
                for (let i = 0; i < summaries.length; i += batchSize) {
                    const batch = summaries.slice(i, i + batchSize)
                    const results = await Promise.all(
                        batch.map((summary) => outlineApi.get(summary.id).catch(() => null))
                    )
                    if (canceled) return
                    details.push(...(results.filter(Boolean) as Outline[]))
                }

                setOutlines(details)
            } catch (error) {
                console.error('Failed to load outlines for mentions:', error)
                if (canceled) return
                setOutlinesError(true)
            }
        }

        void load()

        return () => {
            canceled = true
        }
    }, [activeTab, novelId, outlines, outlinesError])

    const outlineMentionData = useMemo(() => {
        if (activeTab !== 'mentions') return { count: 0, mentions: [] }
        if (outlinesStatus !== 'loaded' || !outlines) return { count: 0, mentions: [] }

        const scanned = scanOutlineMentions({ title: entry.title, aliases: entry.aliases }, outlines)
        if (scanned.mentions.length === 0) return scanned

        return {
            count: scanned.count,
            mentions: scanned.mentions.map((mention) => {
                if (mention.outlineType !== 'CHAPTER' || !mention.chapterId) return mention
                return {
                    ...mention,
                    chapterIndex: chapterIndexById.get(mention.chapterId),
                    chapterTitle: chapterTitleById.get(mention.chapterId),
                }
            }),
        }
    }, [activeTab, chapterIndexById, chapterTitleById, entry.aliases, entry.title, outlines, outlinesStatus])

    const tabs: PanelTab[] = [
        { id: 'details', label: t('terms.panel.tabs.details') },
        { id: 'experiences', label: t('terms.panel.tabs.experiences'), count: splitTermExperiences(entry.experiences).length },
        { id: 'research', label: t('terms.panel.tabs.research') },
        { id: 'relations', label: t('terms.panel.tabs.relations'), count: entry.relations?.length },
        { id: 'mentions', label: t('terms.panel.tabs.mentions') },
        { id: 'gallery', label: t('terms.panel.tabs.gallery'), count: entry.gallery?.length },
    ]

    const jumpToChapter = (chapterId: string) => onNavigateToManuscript?.(chapterId, entry.id, 'manuscript')

    return (
        <FloatingPanelBody>
            <FloatingPanelBar
                kicker={
                    <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className={cn(
                                    FLOATING_PANEL_KICKER,
                                    '-mx-1.5 inline-flex h-7 min-w-0 items-center gap-0.5 rounded px-1.5 outline-none transition-colors',
                                    'hover:bg-vermilion/10 focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-11'
                                )}
                                title={t('terms.panel.category.change')}
                            >
                                <span className="truncate">{category.label}</span>
                                <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" data-term-floating-panel="true">
                            {categories.map((c) => (
                                <DropdownMenuItem key={c.id} onSelect={() => onUpdate({ categoryId: c.id })}>
                                    {renderIconSpec(c.icon, 'h-4 w-4 rounded-full text-muted-foreground')}
                                    <span>{c.label}</span>
                                    {c.id === category.id && <Check className="ml-auto h-4 w-4" />}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                }
                actions={
                    <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                            <FloatingPanelBarButton label={t('terms.panel.actions.label')}>
                                <MoreHorizontal className="h-4 w-4" />
                            </FloatingPanelBarButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" data-term-floating-panel="true" className="w-56">
                            <DropdownMenuLabel>{t('terms.panel.actions.color')}</DropdownMenuLabel>
                            <div className="grid grid-cols-5 gap-1 px-2 pb-2">
                                {TERM_ENTRY_COLOR_IDS.map((id) => (
                                    <DropdownMenuItem
                                        key={id}
                                        className="h-8 justify-center p-0"
                                        aria-label={t(`terms.panel.colors.${id}`)}
                                        title={t(`terms.panel.colors.${id}`)}
                                        onSelect={() => onUpdate({ color: id === 'black' ? undefined : id })}
                                    >
                                        <span className={cn('flex h-5 w-5 items-center justify-center rounded-full', getTermEntryColorClasses(id).dot)}>
                                            {colorId === id && <Check className={cn('h-3 w-3', id === 'black' ? 'text-background' : 'text-white')} />}
                                        </span>
                                    </DropdownMenuItem>
                                ))}
                            </div>

                            <DropdownMenuSeparator />

                            <DropdownMenuItem onSelect={onArchive}>
                                <Archive className="h-4 w-4" />
                                <span>{t('terms.panel.actions.archive')}</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" disabled={hasProtectedContent} onSelect={onDelete}>
                                <Trash2 className="h-4 w-4" />
                                <span>{t('terms.panel.delete')}</span>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                }
                onClose={onClose}
                closeLabel={t('terms.panel.close')}
            />

            <div className="flex shrink-0 items-center gap-4 px-5 pt-1 max-md:px-4">
                <ImageField
                    aspect={1}
                    shape="circle"
                    value={entry.avatar ? { url: entry.avatar, crop: parseImageCrop(entry.avatarCrop) } : null}
                    onChange={(next) =>
                        onUpdate({
                            avatar: next?.url ?? undefined,
                            avatarCrop: serializeImageCrop(next?.crop ?? null) ?? undefined,
                        })
                    }
                    renderTrigger={({ open }) => (
                        <button
                            type="button"
                            className="group relative h-16 w-16 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card max-md:h-14 max-md:w-14"
                            onClick={open}
                            title={t('terms.panel.avatar.upload')}
                            aria-label={t('terms.panel.avatar.upload')}
                        >
                            <TermAvatar entry={entry} className="h-full w-full" />
                            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                                <ImagePlus className="h-5 w-5" />
                            </span>
                        </button>
                    )}
                />

                <div className="min-w-0 flex-1">
                    <FloatingPanelTitleInput
                        value={titleDraft}
                        aria-label={t('terms.fields.title')}
                        className={cn(titleAccent && colorClasses.text)}
                        onChange={(e) => {
                            setTitleState({
                                entryId: entry.id,
                                savedTitle: entry.title,
                                draft: e.target.value,
                                error: null,
                            })
                        }}
                        onBlur={commitTitleDraft}
                        onKeyDown={(e) => {
                            // Enter ends the title; while a character is being composed it belongs to the input method.
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
                        }}
                    />
                    {titleError && <div className="mt-0.5 text-xs text-destructive">{titleError}</div>}
                    <input
                        value={entry.subtitle ?? ''}
                        placeholder={t('terms.panel.fields.subtitlePlaceholder')}
                        aria-label={t('terms.fields.subtitle')}
                        className={cn(
                            '-mx-2 block w-[calc(100%+1rem)] min-w-0 truncate rounded bg-transparent px-2 py-0.5 text-[13px] leading-5 text-muted-foreground outline-none transition-colors',
                            'placeholder:text-muted-foreground/50 hover:bg-muted/30 focus-visible:bg-muted/50 focus-visible:text-foreground max-md:text-base'
                        )}
                        onChange={(e) => onUpdate({ subtitle: e.target.value || undefined })}
                    />
                </div>
            </div>

            <div className="mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-5 max-md:px-4">
                <TermEntryChips
                    tone="outline"
                    values={aliases}
                    parse={splitAliases}
                    keyOf={toMentionPhraseKey}
                    addLabel={t('terms.panel.aliases.add')}
                    addHint={t('terms.panel.aliases.help')}
                    placeholder={t('terms.panel.aliases.placeholder')}
                    removeLabel={t('terms.panel.aliases.remove')}
                    onChange={(next) => onUpdate({ aliases: next.join(', ') || undefined })}
                />
                <TermEntryChips
                    tone="fill"
                    values={tags}
                    parse={parseTagsInput}
                    keyOf={normalizeTagKey}
                    suggestions={allTags}
                    addLabel={t('terms.panel.tags.add')}
                    placeholder={t('terms.panel.tags.placeholder')}
                    removeLabel={t('terms.panel.tags.remove')}
                    onChange={(next) => onUpdate({ tags: next })}
                />
            </div>

            <div className="mt-4 shrink-0 px-5 max-md:px-4">
                <TermEntryMentionStrip
                    chapters={mentionCounts.chapters}
                    barClassName={titleAccent ? colorClasses.dot : undefined}
                    onSelectChapter={jumpToChapter}
                    readout={(hovered) => (
                        <div className="flex items-baseline gap-x-3 text-xs text-muted-foreground">
                            {firstMention && (
                                <span className="shrink-0">
                                    <span className="mr-1 text-lg font-semibold leading-none tabular-nums text-foreground">
                                        {mentionCounts.totalCount.toLocaleString()}
                                    </span>
                                    {t('terms.panel.stats.mentionsUnit', { count: mentionCounts.totalCount })}
                                </span>
                            )}
                            {/* The hovered bar reads out over the summary, so the line never changes height under the mouse. */}
                            <div className="relative min-w-0 flex-1">
                                <div className={cn('flex flex-wrap gap-x-3 gap-y-1', hovered && 'invisible')}>
                                    {firstMention && lastMention ? (
                                        <>
                                            <button type="button" className="rounded outline-none hover:text-foreground focus-visible:underline" onClick={() => jumpToChapter(firstMention.chapterId)}>
                                                {t('terms.panel.stats.firstSeen', { number: firstMention.number })}
                                            </button>
                                            {lastMention.chapterId !== firstMention.chapterId && (
                                                <button type="button" className="rounded outline-none hover:text-foreground focus-visible:underline" onClick={() => jumpToChapter(lastMention.chapterId)}>
                                                    {t('terms.panel.stats.lastSeen', { number: lastMention.number })}
                                                </button>
                                            )}
                                        </>
                                    ) : (
                                        <span>{t('terms.panel.stats.none')}</span>
                                    )}
                                </div>
                                {hovered && (
                                    <div className="absolute inset-x-0 top-0 flex text-foreground">
                                        <span className="truncate">{hovered.chapter}</span>
                                        <span className="shrink-0 whitespace-pre"> · {hovered.count}</span>
                                    </div>
                                )}
                            </div>

                            <DropdownMenu modal={false}>
                                <DropdownMenuTrigger asChild>
                                    <button
                                        type="button"
                                        className="-mr-1.5 inline-flex shrink-0 h-6 items-center gap-1 self-center rounded px-1.5 outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-9"
                                        title={t('terms.panel.tracking.label')}
                                    >
                                        <PolicyIcon className={cn('h-3.5 w-3.5', aiContextPolicy === 'always' && 'text-vermilion')} />
                                        {t(`terms.panel.tracking.${aiContextPolicy}`)}
                                        <ChevronDown className="h-3 w-3 opacity-60" />
                                    </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" data-term-floating-panel="true">
                                    <DropdownMenuLabel>{t('terms.panel.tracking.label')}</DropdownMenuLabel>
                                    <DropdownMenuRadioGroup
                                        value={aiContextPolicy}
                                        onValueChange={(next) => onUpdate({ aiContextPolicy: next as TermEntryAiContextPolicy })}
                                    >
                                        {AI_CONTEXT_POLICIES.map((policy) => (
                                            <DropdownMenuRadioItem key={policy.id} value={policy.id}>
                                                <policy.icon className="h-4 w-4" />
                                                {t(`terms.panel.tracking.${policy.id}`)}
                                            </DropdownMenuRadioItem>
                                        ))}
                                    </DropdownMenuRadioGroup>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    )}
                />
            </div>

            <PanelTabs tabs={tabs} active={activeTab} onChange={setActiveTab} />

            {activeTab === 'details' ? (
                <NoteEditor
                    bare
                    id="term-panel-description"
                    className="min-h-0 flex-1 overflow-hidden"
                    contentClassName="min-h-0 flex-1 overflow-auto"
                    value={entry.description ?? ''}
                    sameNote
                    placeholder={t('terms.panel.fields.descriptionPlaceholder')}
                    termMentionMatcher={termMentionMatcher}
                    onTermMentionClick={handleTermMentionClick}
                    onChange={(nextValue) => onUpdate({ description: nextValue || undefined })}
                />
            ) : (
                <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-x-hidden">
                    {activeTab === 'experiences' ? (
                        <TermEntryExperiencesTab entry={entry} onUpdate={onUpdate} />
                    ) : activeTab === 'research' ? (
                        <TermEntryResearchTab
                            entry={entry}
                            activeTab={researchTab}
                            onTabChange={setResearchTab}
                            onUpdate={onUpdate}
                        />
                    ) : activeTab === 'relations' ? (
                        <TermEntryRelationsTab
                            entry={entry}
                            entries={entries}
                            onAddRelation={onAddRelation}
                            onUpdateRelation={onUpdateRelation}
                            onDeleteRelation={onDeleteRelation}
                            onNavigateToEntry={(entryId) => onNavigateToEntry(entryId, 'relations')}
                        />
                    ) : activeTab === 'mentions' ? (
                        <TermEntryMentionsTab
                            mentionToken={{ termId: entry.id, colorId }}
                            manuscript={{
                                count: manuscriptMentionDetails.totalCount,
                                groups: manuscriptMentionDetails.groups,
                            }}
                            summaries={{
                                count: summaryMentionData.totalCount,
                                chapters: summaryMentionData.chapters,
                            }}
                            terms={{
                                count: termDescriptionMentionData.count,
                                mentions: termDescriptionMentionData.mentions,
                            }}
                            snippets={{
                                count: snippetMentionData.count,
                                mentions: snippetMentionData.mentions,
                                status: snippetsStatus,
                            }}
                            outlines={{
                                count: outlineMentionData.count,
                                mentions: outlineMentionData.mentions,
                                status: outlinesStatus,
                            }}
                            onNavigateToEntryMentions={(entryId) => onNavigateToEntry(entryId, 'mentions')}
                            onNavigateToSnippet={(snippetId) => onNavigateToSnippet?.(snippetId)}
                            onNavigateToOutline={(target) => onNavigateToOutline?.(target)}
                            onNavigate={(chapterId, source) => {
                                if (!onNavigateToManuscript) return
                                onNavigateToManuscript(chapterId, entry.id, source === 'summaries' ? 'summary' : 'manuscript')
                            }}
                        />
                    ) : (
                        <TermEntryGalleryTab entry={entry} onUpdate={onUpdate} />
                    )}
                </ScrollArea>
            )}

            <TermMentionPreviewPopover
                novelId={novelId}
                open={Boolean(mentionPreview && mentionPreviewEntry)}
                anchorEl={mentionPreview?.anchorEl ?? null}
                entry={mentionPreviewEntry}
                onClose={() => setMentionPreview(null)}
            />

            {footerField && (
                <FloatingPanelFooter info={<span>{wordCount.toLocaleString()} {tCommon(wordCount === 1 ? 'word' : 'words')}</span>}>
                    <FloatingPanelFooterButton
                        onClick={() => {
                            setHistoryField(footerField)
                            setHistoryOpen(true)
                        }}
                    >
                        <History className="h-3.5 w-3.5" />
                        {t('terms.panel.footer.history')}
                    </FloatingPanelFooterButton>
                    <FloatingPanelFooterButton
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(footerValue)
                                setCopied(true)
                                window.setTimeout(() => setCopied(false), 1200)
                            } catch {
                                // Ignore
                            }
                        }}
                    >
                        <Copy className="h-3.5 w-3.5" />
                        {copied ? t('terms.panel.footer.copied') : t('terms.panel.footer.copy')}
                    </FloatingPanelFooterButton>
                </FloatingPanelFooter>
            )}

            <TermEntryHistoryDialog
                open={historyOpen}
                onOpenChange={setHistoryOpen}
                currentValue={currentHistoryValue}
                historyItems={historyItems}
                onRestore={(value) => {
                    if (historyField === 'description') {
                        const currentValue = (entry.description ?? '').trim()
                        const history = entry.history ?? []
                        const now = Date.now()
                        const { history: nextHistory } = recordRevisionHistory(history, currentValue, {
                            now,
                            idPrefix: 'term',
                            ignoreMinInterval: true,
                            normalize: (next) => next.trim(),
                        })
                        onUpdate({ description: value || undefined, history: nextHistory })
                        return
                    }

                    const currentValue = (entry.researchNotes ?? '').trim()
                    const history = entry.researchNotesHistory ?? []
                    const now = Date.now()
                    const { history: nextHistory } = recordRevisionHistory(history, currentValue, {
                        now,
                        idPrefix: 'term',
                        ignoreMinInterval: true,
                        normalize: (next) => next.trim(),
                    })
                    onUpdate({ researchNotes: value || undefined, researchNotesHistory: nextHistory })
                }}
            />
        </FloatingPanelBody>
    )
}
