'use client'

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import {
    PanelEmpty,
    PanelRow,
    PanelRowNumber,
    PanelScroll,
    PanelSearch,
    PanelSectionHeader,
    PanelToolbar,
} from '@/components/editor/panel-list'
import { LeftPanelTerms } from '@/components/editor/left-panel-terms'
import { LeftPanelSnippets } from '@/components/editor/left-panel-snippets'
import { LeftPanelChapterOutline } from '@/components/editor/left-panel-chapter-outline'
import { LeftPanelAgent } from '@/components/editor/left-panel-agent'
import type { TermEntryPanelTab } from '@/components/editor/terms/term-entry-events'
import {
    ClipboardList,
    FileText,
    BookOpen,
    PanelLeftClose,
    Bot,
    Sparkles,
} from 'lucide-react'
import type { Chapter } from '@/lib/api'

export const LEFT_PANEL_TABS = ['outline', 'agent', 'chapterOutline', 'term', 'snippets'] as const
export type LeftPanelTab = (typeof LEFT_PANEL_TABS)[number]

interface LeftPanelMenuProps {
    sidebarWidth: number
    sidebarTab: LeftPanelTab
    novelId?: string
    requestedOpenSnippetId?: string | null
    onRequestedOpenSnippetHandled?: () => void
    requestedOpenTermEntry?: { entryId: string; tab?: TermEntryPanelTab } | null
    onRequestedOpenTermEntryHandled?: () => void
    requestedOpenOutlineTarget?: { kind: 'act'; actNumber: number } | { kind: 'chapter'; chapterId: string } | null
    onRequestedOpenOutlineHandled?: () => void
    chapters: Chapter[]
    actNumbers: number[]
    expandedActs: Set<number>
    chaptersByAct: Record<number, Chapter[]>
    actWordCounts: Record<number, number>
    selectedChapterId: string | null
    editingChapterId: string | null
    editingActNumber: number | null
    // Callbacks
    onSidebarClose: () => void
    onSidebarTabChange: (tab: LeftPanelTab) => void
    onOpenAgent: () => void
    onToggleAct: (actNumber: number) => void
    onChapterClick: (chapter: Chapter, actNumber: number) => void
    onNavigateToManuscript: (chapterId: string, termId?: string, target?: 'manuscript' | 'summary') => void
    onNavigateToSnippet: (snippetId: string) => void
    onNavigateToOutline: (target: { kind: 'act'; actNumber: number } | { kind: 'chapter'; chapterId: string }) => void
    onStartResize: (e: React.MouseEvent) => void
    getActDisplayTitle: (actNumber: number) => string
    getGlobalChapterIndex: (chapterId: string) => number
}

export function LeftPanelMenu({
    sidebarWidth,
    sidebarTab,
    novelId,
    requestedOpenSnippetId,
    onRequestedOpenSnippetHandled,
    requestedOpenTermEntry,
    onRequestedOpenTermEntryHandled,
    requestedOpenOutlineTarget,
    onRequestedOpenOutlineHandled,
    chapters,
    actNumbers,
    expandedActs,
    chaptersByAct,
    actWordCounts,
    selectedChapterId,
    editingChapterId,
    editingActNumber,
    onSidebarClose,
    onSidebarTabChange,
    onOpenAgent,
    onToggleAct,
    onChapterClick,
    onNavigateToManuscript,
    onNavigateToSnippet,
    onNavigateToOutline,
    onStartResize,
    getActDisplayTitle,
    getGlobalChapterIndex,
}: LeftPanelMenuProps) {
    const t = useTranslations('editor')
    const [searchQuery, setSearchQuery] = useState('')
    const [termsPanel, setTermsPanel] = useState({ novelId, mounted: sidebarTab === 'term' })
    if (termsPanel.novelId !== novelId) {
        setTermsPanel({ novelId, mounted: sidebarTab === 'term' })
    } else if (sidebarTab === 'term' && !termsPanel.mounted) {
        setTermsPanel({ novelId, mounted: true })
    }
    const normalizedQuery = searchQuery.trim().toLowerCase()
    const isSearching = normalizedQuery.length > 0

    const chaptersByActToRender = useMemo(() => {
        if (!isSearching) return chaptersByAct

        const filtered: Record<number, Chapter[]> = {}
        actNumbers.forEach((actNumber) => {
            const chaptersInAct = chaptersByAct[actNumber] || []
            const matchedChapters = chaptersInAct.filter((chapter) =>
                chapter.title.toLowerCase().includes(normalizedQuery)
            )
            if (matchedChapters.length > 0) {
                filtered[actNumber] = matchedChapters
            }
        })
        return filtered
    }, [actNumbers, chaptersByAct, isSearching, normalizedQuery])

    const actNumbersToRender = useMemo(() => {
        if (!isSearching) return actNumbers
        return actNumbers.filter((actNumber) => (chaptersByActToRender[actNumber] || []).length > 0)
    }, [actNumbers, chaptersByActToRender, isSearching])

    const isCompact = sidebarWidth < 260
    const chapterNumberDigits = String(chapters.length).length
    const showTabLabels = sidebarWidth >= 220
    const showAgentLabel = sidebarWidth >= 250

    return (
        <>
            <aside
                className="border-r bg-card shrink-0 flex flex-col overflow-hidden max-md:!w-full"
                style={{ width: sidebarWidth }}
            >
                <div className="border-b">
                    <div className="grid grid-cols-4">
                        {[
                            {
                                id: 'outline' as const,
                                label: t('sidebar.outline'),
                                icon: <FileText className="h-4 w-4" />,
                            },
                            {
                                id: 'term' as const,
                                label: t('sidebar.term'),
                                icon: <BookOpen className="h-4 w-4" />,
                            },
                            {
                                id: 'snippets' as const,
                                label: t('sidebar.snippets'),
                                icon: <Sparkles className="h-4 w-4" />,
                            },
                            {
                                id: 'chapterOutline' as const,
                                label: t('sidebar.chapterOutline'),
                                icon: <ClipboardList className="h-4 w-4" />,
                            },
                        ].map((tab) => (
                            <Button
                                key={tab.id}
                                variant="ghost"
                                size="sm"
                                className={`w-full rounded-none text-xs gap-1 px-1 ${sidebarTab === tab.id ? 'border-b-2 border-primary' : ''}`}
                                onClick={() => onSidebarTabChange(tab.id)}
                                title={tab.label}
                            >
                                {tab.icon}
                                {showTabLabels && <span className="truncate">{tab.label}</span>}
                            </Button>
                        ))}

                        <Button
                            variant="ghost"
                            size="sm"
                            className={`w-full rounded-none text-xs gap-0.5 px-0.5 ${sidebarTab === 'agent' ? 'border-b-2 border-primary' : ''}`}
                            onClick={() => onSidebarTabChange('agent')}
                            title={t('sidebar.agent')}
                        >
                            <Bot className="h-4 w-4" />
                            {showAgentLabel && <span className="shrink-0">{t('sidebar.agent')}</span>}
                        </Button>

                        <div className="h-8 w-full" />
                        <div className="h-8 w-full" />

                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="w-full rounded-none"
                            onClick={onSidebarClose}
                            title={t('sidebar.collapse')}
                            aria-label={t('sidebar.collapse')}
                        >
                            <PanelLeftClose className="h-4 w-4" />
                        </Button>
                    </div>
                </div>

                {sidebarTab === 'outline' && (
                    <>
                        <PanelToolbar>
                            <PanelSearch
                                placeholder={isCompact ? t('sidebar.searchCompact') : t('sidebar.search')}
                                value={searchQuery}
                                onChange={setSearchQuery}
                            />
                        </PanelToolbar>

                        <PanelScroll className="space-y-2">
                            {actNumbersToRender.map((actNum) => {
                                const isActExpanded = isSearching || expandedActs.has(actNum)
                                return (
                                    <section key={actNum}>
                                        <PanelSectionHeader
                                            label={getActDisplayTitle(actNum)}
                                            count={(actWordCounts[actNum] || 0).toLocaleString()}
                                            expanded={isActExpanded}
                                            onToggle={() => {
                                                if (!isSearching) onToggleAct(actNum)
                                            }}
                                            highlighted={editingActNumber === actNum}
                                        />

                                        {isActExpanded && (
                                            <div className="mt-0.5 space-y-px">
                                                {(chaptersByActToRender[actNum] || []).map((chapter) => (
                                                    <PanelRow
                                                        key={chapter.id}
                                                        selected={selectedChapterId === chapter.id}
                                                        highlighted={editingChapterId === chapter.id}
                                                        leading={
                                                            <PanelRowNumber
                                                                value={getGlobalChapterIndex(chapter.id)}
                                                                digits={chapterNumberDigits}
                                                            />
                                                        }
                                                        title={chapter.title}
                                                        tooltip={chapter.title}
                                                        meta={chapter.wordCount.toLocaleString()}
                                                        onSelect={() => onChapterClick(chapter, actNum)}
                                                    />
                                                ))}
                                            </div>
                                        )}
                                    </section>
                                )
                            })}
                            {chapters.length === 0 && <PanelEmpty description={t('sidebar.noChapters')} />}
                        </PanelScroll>
                    </>
                )}

                {sidebarTab === 'chapterOutline' && (
                    <LeftPanelChapterOutline
                        key={`chapter-outline:${novelId ?? 'default'}`}
                        novelId={novelId}
                        isCompact={isCompact}
                        chapters={chapters}
                        actNumbers={actNumbers}
                        expandedActs={expandedActs}
                        chaptersByAct={chaptersByAct}
                        onToggleAct={onToggleAct}
                        getActDisplayTitle={getActDisplayTitle}
                        getGlobalChapterIndex={getGlobalChapterIndex}
                        requestedOpenOutlineTarget={requestedOpenOutlineTarget}
                        onRequestedOpenOutlineHandled={onRequestedOpenOutlineHandled}
                    />
                )}

                {sidebarTab === 'agent' && (
                    <LeftPanelAgent
                        novelId={novelId}
                        isCompact={isCompact}
                        onOpenAgent={onOpenAgent}
                    />
                )}

                {termsPanel.novelId === novelId && termsPanel.mounted && (
                    <LeftPanelTerms
                        key={`terms:${novelId ?? 'default'}`}
                        novelId={novelId}
                        active={sidebarTab === 'term'}
                        isCompact={isCompact}
                        chapters={chapters}
                        requestedOpenEntry={requestedOpenTermEntry}
                        onRequestedOpenEntryHandled={onRequestedOpenTermEntryHandled}
                        onNavigateToManuscript={onNavigateToManuscript}
                        onNavigateToSnippet={onNavigateToSnippet}
                        onNavigateToOutline={onNavigateToOutline}
                    />
                )}

                {sidebarTab === 'snippets' && (
                    <LeftPanelSnippets
                        key={`snippets:${novelId ?? 'default'}`}
                        novelId={novelId}
                        isCompact={isCompact}
                        requestedOpenSnippetId={requestedOpenSnippetId}
                        onRequestedOpenSnippetHandled={onRequestedOpenSnippetHandled}
                    />
                )}

            </aside>

            <div
                className="w-1 hover:bg-primary/20 cursor-col-resize shrink-0 transition-colors max-md:hidden"
                onMouseDown={onStartResize}
            />
        </>
    )
}
