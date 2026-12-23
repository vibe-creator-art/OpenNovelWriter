'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, Clipboard, FileJson, Link2, Plus, SlidersHorizontal, Sparkles, type LucideIcon } from 'lucide-react'

import type { BuiltinPromptPreset, Prompt } from '@/lib/api'
import type { PromptCategory } from '@/lib/prompts'
import { hasPromptTemplateErrors, type PromptLibraryIssues } from '@/lib/prompt-validation'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    LIBRARY_CATEGORY_TONE,
    LIBRARY_MENU,
    LibraryHeaderAction,
    LibraryLockMark,
    LibraryMark,
    LibraryRow,
    LibrarySection,
    LibrarySectionEmpty,
    LibrarySidebar,
} from '@/components/editor/library/library-frame'
import { LibraryPresetSection } from '@/components/editor/library/library-preset-section'
import { PanelEmpty, PanelSearch } from '@/components/editor/panel-list'
import type { PromptTranslateFn } from '@/components/editor/prompts/middle-panel-prompts-shared'

type CategoryItem = {
    id: PromptCategory
    label: string
    Icon: LucideIcon
}

/**
 * The prompt library's list. Its first row opens the page of default prompts; the rest are the
 * prompts, grouped by kind.
 */
export function PromptLibrarySidebar({
    t,
    error,
    searchQuery,
    onSearchQueryChange,
    categories,
    promptsByCategory,
    expandedCategories,
    activeCategory,
    selectedPromptId,
    includeCallCountsByComponentName,
    templateIssuesByPromptId,
    onSetActiveCategory,
    onToggleCategory,
    onSelectPrompt,
    onCreatePrompt,
    onOpenClipboardImport,
    onOpenJsonImport,
    builtinPresets,
    builtinPresetsLoading,
    builtinPresetsError,
    cloningPresetId,
    cloningAllPresets,
    cloneConflictNames,
    cloneOverwriteConfirmOpen,
    onClonePreset,
    onCloneAllPresets,
    onCloneOverwriteConfirmOpenChange,
    onConfirmCloneOverwrite,
    cleanup,
}: {
    t: PromptTranslateFn
    error: string | null
    searchQuery: string
    onSearchQueryChange: (value: string) => void
    categories: readonly CategoryItem[]
    promptsByCategory: Record<PromptCategory, Prompt[]>
    expandedCategories: Record<PromptCategory, boolean>
    activeCategory: PromptCategory
    selectedPromptId: string | null
    includeCallCountsByComponentName: Map<string, number>
    templateIssuesByPromptId: Map<string, PromptLibraryIssues>
    onSetActiveCategory: (category: PromptCategory) => void
    onToggleCategory: (category: PromptCategory) => void
    /** Resolves to whether the prompt opened: one that cannot be saved stays open. */
    onSelectPrompt: (id: string) => Promise<boolean>
    onCreatePrompt: (category?: PromptCategory) => void | Promise<void>
    onOpenClipboardImport: () => void | Promise<void>
    onOpenJsonImport: () => void
    builtinPresets: BuiltinPromptPreset[]
    builtinPresetsLoading: boolean
    builtinPresetsError: string | null
    cloningPresetId: string | null
    cloningAllPresets: boolean
    cloneConflictNames: string[]
    cloneOverwriteConfirmOpen: boolean
    onClonePreset: (presetId: string, overwriteExisting?: boolean) => void | Promise<void>
    onCloneAllPresets: () => void | Promise<void>
    onCloneOverwriteConfirmOpenChange: (open: boolean) => void
    onConfirmCloneOverwrite: () => void | Promise<void>
    /** Under the presets at the foot of the list: the library's clean-up. */
    cleanup?: ReactNode
}) {
    const defaultsCategory = categories.find((category) => category.id === 'default') ?? null
    const promptCategories = categories.filter((category) => category.id !== 'default')
    const shownCount = promptCategories.reduce((sum, category) => sum + promptsByCategory[category.id].length, 0)
    const isSearching = searchQuery.trim() !== ''
    const showingDefaults = activeCategory === 'default'

    const presets = builtinPresets
        .filter((preset) => preset.promptCount > 0)
        .map((preset) => ({
            id: preset.presetId,
            name: preset.name,
            description: preset.description,
            meta: `${t('presets.revision', { revision: preset.revision.toFixed(1) })} · ${t('presets.promptCount', { count: preset.promptCount })}`,
        }))

    return (
        <LibrarySidebar
            error={error}
            toolbar={
                <>
                    <PanelSearch
                        className="max-md:h-10"
                        value={searchQuery}
                        onChange={onSearchQueryChange}
                        placeholder={t('library.searchPlaceholder')}
                    />
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 shrink-0 max-md:size-10"
                                title={t('actions.new')}
                                aria-label={t('actions.new')}
                            >
                                <Plus className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className={cn('w-56', LIBRARY_MENU)}>
                            {promptCategories.map((category) => (
                                <DropdownMenuItem key={category.id} onClick={() => void onCreatePrompt(category.id)}>
                                    <category.Icon />
                                    {category.label}
                                </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => void onOpenClipboardImport()}>
                                <Clipboard />
                                {t('actions.importFromClipboard')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={onOpenJsonImport}>
                                <FileJson />
                                {t('actions.importFromJson')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </>
            }
            footer={
                <>
                    <LibraryPresetSection
                        title={t('presets.title')}
                        description={t('presets.description')}
                        presets={presets}
                        loading={builtinPresetsLoading}
                        error={builtinPresetsError}
                        cloningId={cloningPresetId}
                        cloningAll={cloningAllPresets}
                        labels={{
                            loading: t('presets.loading'),
                            empty: t('presets.empty'),
                            clone: t('presets.clone'),
                            cloneAll: t('presets.cloneAll'),
                        }}
                        onClone={(presetId) => void onClonePreset(presetId, false)}
                        onCloneAll={() => void onCloneAllPresets()}
                        overwrite={{
                            open: cloneOverwriteConfirmOpen,
                            names: cloneConflictNames,
                            title: t('presets.overwriteDialog.title'),
                            description: t('presets.overwriteDialog.description'),
                            confirm: t('presets.overwriteDialog.confirm'),
                            confirming: t('presets.cloning'),
                            cancel: t('clipboard.common.cancel'),
                            onOpenChange: onCloneOverwriteConfirmOpenChange,
                            onConfirm: () => void onConfirmCloneOverwrite(),
                        }}
                    />
                    {cleanup}
                </>
            }
        >
            {defaultsCategory && !isSearching && (
                <LibraryRow
                    title={defaultsCategory.label}
                    leading={<LibraryMark icon={defaultsCategory.Icon} />}
                    selected={showingDefaults}
                    onSelect={() => onSetActiveCategory('default')}
                />
            )}

            {shownCount === 0 && isSearching ? (
                <PanelEmpty description={t('library.noMatches')} />
            ) : shownCount === 0 && presets.length > 0 ? (
                <PanelEmpty
                    icon={<Sparkles />}
                    title={t('library.empty')}
                    description={t('presets.description')}
                    action={
                        <Button
                            size="sm"
                            className="gap-1.5"
                            disabled={cloningAllPresets}
                            onClick={() => void onCloneAllPresets()}
                        >
                            <Sparkles className="h-4 w-4" />
                            {t('presets.cloneAll')}
                        </Button>
                    }
                />
            ) : (
                promptCategories.map((category) => {
                    const prompts = promptsByCategory[category.id]
                    if (isSearching && prompts.length === 0) return null
                    const isComponentCategory = category.id === 'component'

                    return (
                        <LibrarySection
                            key={category.id}
                            icon={category.Icon}
                            tone={LIBRARY_CATEGORY_TONE[category.id]}
                            label={category.label}
                            count={prompts.length}
                            expanded={isSearching || expandedCategories[category.id]}
                            onToggle={() => {
                                if (!isSearching) onToggleCategory(category.id)
                            }}
                            actions={
                                <LibraryHeaderAction
                                    label={t('actions.newInCategory')}
                                    onClick={() => void onCreatePrompt(category.id)}
                                >
                                    <Plus />
                                </LibraryHeaderAction>
                            }
                        >
                            {prompts.length === 0 ? (
                                <LibrarySectionEmpty>{t('library.empty')}</LibrarySectionEmpty>
                            ) : (
                                prompts.map((prompt) => {
                                    const name = prompt.name?.trim() ? prompt.name : t('library.untitled')
                                    const inputCount = prompt.inputs?.length ?? 0
                                    const callCount = isComponentCategory
                                        ? includeCallCountsByComponentName.get((prompt.name ?? '').trim().toLowerCase()) ?? 0
                                        : 0
                                    const templateIssues = templateIssuesByPromptId.get(prompt.id)
                                    const hasTemplateErrors = templateIssues ? hasPromptTemplateErrors(templateIssues) : false

                                    return (
                                        <LibraryRow
                                            key={prompt.id}
                                            title={name}
                                            tooltip={name}
                                            selected={!showingDefaults && prompt.id === selectedPromptId}
                                            onSelect={async () => {
                                                if (!(await onSelectPrompt(prompt.id))) return
                                                // Opening the prompt that was open before the defaults page leaves that page too.
                                                onSetActiveCategory(category.id)
                                            }}
                                            badge={
                                                <>
                                                    {prompt.sourcePresetId && <LibraryLockMark label={t('editor.presetChip')} />}
                                                    {hasTemplateErrors && (
                                                        <span
                                                            title={t('templateIssues.errorsTitle')}
                                                            aria-label={t('templateIssues.errorsTitle')}
                                                            className="flex shrink-0 text-destructive"
                                                        >
                                                            <AlertTriangle className="h-3.5 w-3.5" />
                                                        </span>
                                                    )}
                                                    {prompt.isNsfw === true && (
                                                        <span className="shrink-0 rounded px-1 text-[10px] font-medium leading-4 text-destructive ring-1 ring-inset ring-destructive/30">
                                                            {t('badges.nsfw')}
                                                        </span>
                                                    )}
                                                </>
                                            }
                                            meta={
                                                (inputCount > 0 || isComponentCategory) && (
                                                    <span className="flex items-center gap-2 text-muted-foreground/80">
                                                        {inputCount > 0 && (
                                                            <span
                                                                className="flex items-center gap-0.5"
                                                                title={t('library.metrics.inputs', { count: inputCount })}
                                                            >
                                                                <SlidersHorizontal className="h-3 w-3" />
                                                                {inputCount}
                                                            </span>
                                                        )}
                                                        {isComponentCategory && (
                                                            <span
                                                                className="flex items-center gap-0.5"
                                                                title={t('library.metrics.calls', { count: callCount })}
                                                            >
                                                                <Link2 className="h-3 w-3" />
                                                                {callCount}
                                                            </span>
                                                        )}
                                                    </span>
                                                )
                                            }
                                        />
                                    )
                                })
                            )}
                        </LibrarySection>
                    )
                })
            )}
        </LibrarySidebar>
    )
}
