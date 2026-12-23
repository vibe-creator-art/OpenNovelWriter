'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
    PanelEmpty,
    PanelScroll,
    PanelSearch,
    PanelSectionHeader,
    PanelToolbar,
} from '@/components/editor/panel-list'
import { Archive, ChevronsDownUp, ChevronsUpDown, Filter, Plus, Settings, Shapes, Trash2 } from 'lucide-react'
import { FloatingPanel } from '@/components/editor/floating-panel'
import { TermCategoriesDialog } from '@/components/editor/terms/term-categories-dialog'
import { TermEntryPanel } from '@/components/editor/terms/term-entry-panel'
import { TermEntryItem } from '@/components/editor/terms/term-entry-item'
import { getTermCategoryInk } from '@/components/editor/terms/term-avatar'
import { useTermController } from '@/components/editor/terms/use-term-controller'
import { useTermMentionTotals } from '@/components/editor/terms/use-term-mention-totals'
import type { TermEntryPanelTab } from '@/components/editor/terms/term-entry-events'
import type { TermCategoryId, TermEntrySortBy } from '@/components/editor/terms/types'
import { normalizeTermTitleKey } from '@/lib/term-state'
import { normalizeTagKey, renderIconSpec } from '@/components/editor/terms/utils'
import type { Chapter } from '@/lib/api'

export type { DefaultTermCategoryId, TermCategoryId, TermEntry } from '@/components/editor/terms/types'

interface LeftPanelTermsProps {
    novelId?: string
    active: boolean
    isCompact: boolean
    chapters: Chapter[]
    requestedOpenEntry?: { entryId: string; tab?: TermEntryPanelTab } | null
    onRequestedOpenEntryHandled?: () => void
    onNavigateToManuscript: (chapterId: string, termId?: string, target?: 'manuscript' | 'summary') => void
    onNavigateToSnippet?: (snippetId: string) => void
    onNavigateToOutline?: (target: { kind: 'act'; actNumber: number } | { kind: 'chapter'; chapterId: string }) => void
}

export function LeftPanelTerms({
    novelId,
    active,
    isCompact,
    chapters,
    requestedOpenEntry,
    onRequestedOpenEntryHandled,
    onNavigateToManuscript,
    onNavigateToSnippet,
    onNavigateToOutline,
}: LeftPanelTermsProps) {
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    const locale = useLocale()

    const {
        panelInitialTab,
        rootRef,
        anchorRect,
        termState,
        loadStatus,
        sortBy,
        setSortBy,
        anyCategoryExpanded,
        toggleAllCategories,
        filters,
        setFilters,
        clearFilters,
        isFiltering,
        searchQuery,
        setSearchQuery,
        isSearching,
        createOpen,
        setCreateOpen,
        createTitle,
        setCreateTitle,
        createSubtitle,
        setCreateSubtitle,
        createCategoryId,
        setCreateCategoryId,
        createError,
        setCreateError,
        customCategoriesOpen,
        setCustomCategoriesOpen,
        deleteDialogOpen,
        setDeleteDialogOpen,
        deleteTargetEntryId,
        setDeleteTargetEntryId,
        categories,
        entriesByCategory,
        toggleCategory,
        handleCreate,
        selectedEntryId,
        selectedEntry,
        archivedEntries,
        allTags,
        deleteTargetEntry,
        selectedCategory,
        updateSelectedEntry,
        openEntry,
        archiveEntry,
        restoreArchivedEntries,
        addRelation,
        updateRelation,
        deleteRelation,
        entryCountsByCategoryId,
        addCustomCategory,
        renameCustomCategory,
        setCustomCategoryIcon,
        deleteCustomCategory,
        deleteEntry,
    } = useTermController({
        novelId,
        locale,
        defaultCategoryLabels: {
            characters: t('terms.categories.characters'),
            locations: t('terms.categories.locations'),
            items: t('terms.categories.items'),
            lore: t('terms.categories.lore'),
        },
        createErrorLabels: {
            duplicateTitle: t('terms.createErrors.duplicateTitle'),
        },
    })

    useEffect(() => {
        if (!active || !requestedOpenEntry?.entryId) return
        openEntry(requestedOpenEntry.entryId, requestedOpenEntry.tab ?? 'details')
        onRequestedOpenEntryHandled?.()
    }, [active, onRequestedOpenEntryHandled, openEntry, requestedOpenEntry])

    if (!active && selectedEntryId) {
        openEntry(null, 'details')
    }

    const [archivedDialogOpen, setArchivedDialogOpen] = useState(false)
    const [archivedRestoreSelection, setArchivedRestoreSelection] = useState<Set<string>>(() => new Set())

    const activeEntryTitleKeySet = useMemo(() => {
        const set = new Set<string>()
        for (const entry of termState.entries) {
            if (entry.archived) continue
            const key = normalizeTermTitleKey(entry.title)
            if (!key) continue
            set.add(key)
        }
        return set
    }, [termState.entries])

    const isSearchOrFiltered = isSearching || isFiltering
    const foldAllLabel = t(anyCategoryExpanded ? 'terms.collapseAll' : 'terms.expandAll')

    // A term the manuscript never names steps back, but only once the manuscript names any term at all.
    const mentionTotals = useTermMentionTotals(termState.entries, chapters, active)
    const anyTermMentioned = useMemo(() => {
        if (!mentionTotals) return false
        for (const total of mentionTotals.values()) if (total > 0) return true
        return false
    }, [mentionTotals])

    const selectedTypeIdSet = useMemo(() => new Set(filters.typeCategoryIds), [filters.typeCategoryIds])
    const categoriesToRender = useMemo(() => {
        if (selectedTypeIdSet.size === 0) return categories
        return categories.filter((category) => selectedTypeIdSet.has(category.id))
    }, [categories, selectedTypeIdSet])

    return (
        <div ref={rootRef} className={cn('flex-col min-h-0 flex-1', active ? 'flex' : 'hidden')}>
            <PanelToolbar>
                <PanelSearch
                    placeholder={isCompact ? t('sidebar.searchCompact') : t('terms.search')}
                    value={searchQuery}
                    onChange={setSearchQuery}
                />
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            variant="ghost"
                            size="icon"
                            className={cn('h-8 w-8 shrink-0 relative', isFiltering && 'bg-muted/40')}
                            title={t('terms.filter')}
                            aria-label={t('terms.filter')}
                        >
                            <Filter className="h-4 w-4" />
                            {isFiltering && (
                                <span
                                    aria-hidden="true"
                                    className="absolute top-1 right-1 h-2 w-2 rounded-full bg-primary ring-2 ring-background"
                                />
                            )}
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-64">
                        <DropdownMenuCheckboxItem
                            checked={filters.hasRelations}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasRelations: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.hasRelations')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.hasNotes}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasNotes: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.hasNotes')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.hasDescription}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasDescription: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.hasDescription')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.hasThumbnail}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasThumbnail: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.hasThumbnail')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.hasTags}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, hasTags: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.hasTags')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.alwaysInclude}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, alwaysInclude: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.alwaysInclude')}
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuCheckboxItem
                            checked={filters.neverInclude}
                            onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, neverInclude: Boolean(checked) }))}
                            onSelect={(event) => event.preventDefault()}
                        >
                            {t('terms.filters.neverInclude')}
                        </DropdownMenuCheckboxItem>

                        <DropdownMenuSeparator />

                        <DropdownMenuSub>
                            <DropdownMenuSubTrigger>{t('terms.filters.filterByTag')}</DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="w-56">
                                {allTags.length === 0 ? (
                                    <DropdownMenuItem disabled>{t('terms.filters.emptyTags')}</DropdownMenuItem>
                                ) : (
                                    allTags.map((tag) => {
                                        const key = normalizeTagKey(tag)
                                        const checked = filters.tagKeys.includes(key)
                                        return (
                                            <DropdownMenuCheckboxItem
                                                key={key}
                                                checked={checked}
                                                onCheckedChange={(nextChecked) => {
                                                    setFilters((prev) => {
                                                        const next = new Set(prev.tagKeys)
                                                        if (nextChecked) next.add(key)
                                                        else next.delete(key)
                                                        return { ...prev, tagKeys: [...next] }
                                                    })
                                                }}
                                                onSelect={(event) => event.preventDefault()}
                                            >
                                                {tag}
                                            </DropdownMenuCheckboxItem>
                                        )
                                    })
                                )}
                            </DropdownMenuSubContent>
                        </DropdownMenuSub>

                        <DropdownMenuSub>
                            <DropdownMenuSubTrigger>{t('terms.filters.filterByType')}</DropdownMenuSubTrigger>
                            <DropdownMenuSubContent className="w-56">
                                {categories.map((category) => {
                                    const checked = filters.typeCategoryIds.includes(category.id)
                                    return (
                                        <DropdownMenuCheckboxItem
                                            key={category.id}
                                            checked={checked}
                                            onCheckedChange={(nextChecked) => {
                                                setFilters((prev) => {
                                                    const next = new Set(prev.typeCategoryIds)
                                                    if (nextChecked) next.add(category.id)
                                                    else next.delete(category.id)
                                                    return { ...prev, typeCategoryIds: [...next] }
                                                })
                                            }}
                                            onSelect={(event) => event.preventDefault()}
                                        >
                                            {category.label}
                                        </DropdownMenuCheckboxItem>
                                    )
                                })}
                            </DropdownMenuSubContent>
                        </DropdownMenuSub>

                        <DropdownMenuSeparator />

                        <DropdownMenuItem disabled={!isFiltering} onSelect={clearFilters}>
                            {t('terms.filters.clear')}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>

                <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title={foldAllLabel}
                    aria-label={foldAllLabel}
                    disabled={isSearchOrFiltered || loadStatus !== 'loaded'}
                    onClick={toggleAllCategories}
                >
                    {anyCategoryExpanded ? <ChevronsDownUp className="h-4 w-4" /> : <ChevronsUpDown className="h-4 w-4" />}
                </Button>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    title={t('terms.add')}
                    aria-label={t('terms.add')}
                    disabled={loadStatus !== 'loaded'}
                    onClick={() => setCreateOpen(true)}
                >
                    <Plus className="h-4 w-4" />
                </Button>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            title={t('terms.menu')}
                            aria-label={t('terms.menu')}
                            disabled={loadStatus !== 'loaded'}
                        >
                            <Settings className="h-4 w-4" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setCustomCategoriesOpen(true)}>
                            <Shapes className="h-4 w-4" />
                            <span>{t('terms.menuItems.customCategories')}</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setArchivedDialogOpen(true)}>
                            <Archive className="h-4 w-4" />
                            <span>{t('terms.menuItems.archivedEntries')}</span>
                        </DropdownMenuItem>

                        <DropdownMenuSeparator />

                        <DropdownMenuLabel>{t('terms.sortBy')}</DropdownMenuLabel>
                        <DropdownMenuRadioGroup value={sortBy} onValueChange={(value) => setSortBy(value as TermEntrySortBy)}>
                            <DropdownMenuRadioItem value="name">{t('terms.sort.name')}</DropdownMenuRadioItem>
                            <DropdownMenuRadioItem value="priority">{t('terms.sort.priority')}</DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                </DropdownMenu>
            </PanelToolbar>

            <PanelScroll className="space-y-2">
                {loadStatus !== 'loaded' && (
                    <div role="status" className="py-6 text-center text-xs text-muted-foreground">
                        {loadStatus === 'loading' ? tCommon('loading') : t('terms.loadError')}
                    </div>
                )}
                {loadStatus === 'loaded' && categoriesToRender.map((category) => {
                    const categoryEntries = entriesByCategory[category.id]
                    const count = categoryEntries.length
                    const isExpanded = isSearchOrFiltered ? count > 0 : termState.expandedCategoryIds.has(category.id)

                    return (
                        <section key={category.id}>
                            <PanelSectionHeader
                                label={
                                    <span className="flex min-w-0 items-center gap-1.5">
                                        <span className="truncate">{category.label}</span>
                                        {renderIconSpec(
                                            category.icon,
                                            cn('h-3.5 w-3.5 shrink-0 rounded-sm', getTermCategoryInk(category.id))
                                        )}
                                    </span>
                                }
                                count={count}
                                expanded={isExpanded}
                                onToggle={() => {
                                    if (!isSearchOrFiltered) toggleCategory(category.id)
                                }}
                                dimmed={isSearchOrFiltered && count === 0}
                            />

                            {isExpanded && (
                                <div className="mt-0.5 space-y-px">
                                    {count === 0 ? (
                                        <div className="px-2 py-1.5 text-xs text-muted-foreground/70">
                                            {t('terms.emptyCategory')}
                                        </div>
                                    ) : (
                                        categoryEntries.map((entry) => (
                                            <TermEntryItem
                                                key={entry.id}
                                                entry={entry}
                                                selected={entry.id === selectedEntryId}
                                                isCompact={isCompact}
                                                mentions={mentionTotals?.get(entry.id)}
                                                unmentioned={anyTermMentioned && mentionTotals?.get(entry.id) === 0}
                                                onSelect={() => openEntry(entry.id, 'details')}
                                            />
                                        ))
                                    )}
                                </div>
                            )}
                        </section>
                    )
                })}

                {loadStatus === 'loaded' && termState.entries.length === 0 && (
                    <PanelEmpty description={t('terms.emptyAll')} />
                )}
            </PanelScroll>

            <Dialog
                open={createOpen}
                onOpenChange={(open) => {
                    setCreateOpen(open)
                    if (!open) setCreateError(null)
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('terms.createTitle')}</DialogTitle>
                    </DialogHeader>

                    <div className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="term-title">{t('terms.fields.title')}</Label>
                            <Input
                                id="term-title"
                                value={createTitle}
                                placeholder={t('terms.titlePlaceholder')}
                                onChange={(e) => setCreateTitle(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCreate()
                                }}
                            />
                            {createError && <div className="text-sm text-destructive">{createError}</div>}
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="term-category">{t('terms.fields.category')}</Label>
                            <select
                                id="term-category"
                                className="h-9 w-full rounded-md border bg-transparent px-3 py-2 text-sm"
                                value={createCategoryId}
                                onChange={(e) => setCreateCategoryId(e.target.value as TermCategoryId)}
                            >
                                {categories.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-2">
                            <Label htmlFor="term-subtitle">{t('terms.fields.subtitle')}</Label>
                            <Input
                                id="term-subtitle"
                                value={createSubtitle}
                                placeholder={t('terms.subtitlePlaceholder')}
                                onChange={(e) => setCreateSubtitle(e.target.value)}
                            />
                        </div>
                    </div>

                    <DialogFooter>
                        <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                            {tCommon('cancel')}
                        </Button>
                        <Button onClick={handleCreate}>{tCommon('create')}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={archivedDialogOpen}
                onOpenChange={(open) => {
                    setArchivedDialogOpen(open)
                    if (!open) setArchivedRestoreSelection(new Set())
                }}
            >
                <DialogContent className="sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{t('terms.archived.title')}</DialogTitle>
                    </DialogHeader>

                    {archivedEntries.length === 0 ? (
                        <div className="text-sm text-muted-foreground">{t('terms.archived.empty')}</div>
                    ) : (
                        <ScrollArea className="h-80 rounded-md border">
                            <div className="p-2 space-y-1">
                                {archivedEntries.map((entry) => {
                                    const titleKey = normalizeTermTitleKey(entry.title)
                                    const hasConflict = titleKey ? activeEntryTitleKeySet.has(titleKey) : false
                                    const checked = archivedRestoreSelection.has(entry.id)
                                    return (
                                        <div
                                            key={entry.id}
                                            className={cn(
                                                'flex items-center gap-2 rounded-md border px-3 py-2 transition-colors',
                                                'hover:bg-muted/40',
                                                hasConflict && 'opacity-60 hover:bg-transparent'
                                            )}
                                        >
                                            <label
                                                className={cn(
                                                    'flex min-w-0 flex-1 items-center gap-3 cursor-pointer',
                                                    hasConflict && 'cursor-not-allowed'
                                                )}
                                            >
                                                <input
                                                    type="checkbox"
                                                    className="h-4 w-4"
                                                    checked={checked}
                                                    disabled={hasConflict}
                                                    onChange={(e) => {
                                                        const nextChecked = e.target.checked
                                                        setArchivedRestoreSelection((prev) => {
                                                            const next = new Set(prev)
                                                            if (nextChecked) next.add(entry.id)
                                                            else next.delete(entry.id)
                                                            return next
                                                        })
                                                    }}
                                                />
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-medium truncate">{entry.title}</div>
                                                    {hasConflict && (
                                                        <div className="text-xs text-muted-foreground">
                                                            {t('terms.archived.conflict')}
                                                        </div>
                                                    )}
                                                </div>
                                            </label>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                                                title={t('terms.archived.delete')}
                                                onClick={() => {
                                                    setArchivedRestoreSelection((prev) => {
                                                        if (!prev.has(entry.id)) return prev
                                                        const next = new Set(prev)
                                                        next.delete(entry.id)
                                                        return next
                                                    })
                                                    setDeleteTargetEntryId(entry.id)
                                                    setDeleteDialogOpen(true)
                                                }}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    )
                                })}
                            </div>
                        </ScrollArea>
                    )}

                    <DialogFooter>
                        <Button variant="ghost" onClick={() => setArchivedDialogOpen(false)}>
                            {tCommon('cancel')}
                        </Button>
                        <Button
                            disabled={archivedRestoreSelection.size === 0}
                            onClick={() => {
                                const selected = archivedEntries.filter((entry) => archivedRestoreSelection.has(entry.id))
                                const uniqueByTitle = new Set<string>()
                                const toRestore: string[] = []
                                for (const entry of selected) {
                                    const key = normalizeTermTitleKey(entry.title)
                                    if (!key) continue
                                    if (activeEntryTitleKeySet.has(key)) continue
                                    if (uniqueByTitle.has(key)) continue
                                    uniqueByTitle.add(key)
                                    toRestore.push(entry.id)
                                }
                                restoreArchivedEntries(toRestore)
                                setArchivedRestoreSelection(new Set())
                            }}
                        >
                            {t('terms.archived.restore')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <TermCategoriesDialog
                open={customCategoriesOpen}
                onOpenChange={setCustomCategoriesOpen}
                categories={termState.customCategories}
                entryCounts={entryCountsByCategoryId}
                onAdd={addCustomCategory}
                onRename={renameCustomCategory}
                onIconChange={setCustomCategoryIcon}
                onDelete={deleteCustomCategory}
            />

            {active && anchorRect && selectedEntry && selectedCategory && (
                <FloatingPanel
                    anchorRect={anchorRect}
                    label={t('terms.panel.title')}
                    backLabel={t('terms.panel.backToList')}
                    onClose={() => openEntry(null, 'details')}
                    data-term-floating-panel="true"
                >
                    <TermEntryPanel
                        key={selectedEntry.id}
                        novelId={novelId}
                        entry={selectedEntry}
                        entries={termState.entries}
                        manuscriptChapters={chapters}
                        category={selectedCategory}
                        categories={categories}
                        allTags={allTags}
                        initialTab={panelInitialTab}
                        onNavigateToEntry={(entryId, tab) => openEntry(entryId, tab)}
                        onNavigateToManuscript={onNavigateToManuscript}
                        onNavigateToSnippet={onNavigateToSnippet}
                        onNavigateToOutline={onNavigateToOutline}
                        onClose={() => openEntry(null, 'details')}
                        onArchive={() => archiveEntry(selectedEntry.id)}
                        onDelete={() => {
                            setDeleteTargetEntryId(selectedEntry.id)
                            setDeleteDialogOpen(true)
                        }}
                        onAddRelation={(otherEntryId) => addRelation(selectedEntry.id, otherEntryId)}
                        onUpdateRelation={(relationId, patch) => updateRelation(selectedEntry.id, relationId, patch)}
                        onDeleteRelation={(relationId) => deleteRelation(selectedEntry.id, relationId)}
                        onUpdate={updateSelectedEntry}
                    />
                </FloatingPanel>
            )}

            <AlertDialog
                open={deleteDialogOpen}
                onOpenChange={(open) => {
                    setDeleteDialogOpen(open)
                    if (!open) setDeleteTargetEntryId(null)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('deleteDialog.title')}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('terms.panel.deleteConfirm', { title: deleteTargetEntry?.title ?? '' })}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => {
                                if (!deleteTargetEntryId) return
                                deleteEntry(deleteTargetEntryId)
                                setDeleteDialogOpen(false)
                                setDeleteTargetEntryId(null)
                            }}
                        >
                            {t('terms.panel.delete')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
