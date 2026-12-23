'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Blocks, Check, ChevronDown, RotateCcw } from 'lucide-react'
import { DragEndEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'

import {
    ApiError,
    DEFAULT_PROMPT_SELECTION_CATEGORIES,
    aiApi,
    promptApi,
    promptDefaultsApi,
    presetApi,
    type BuiltinPromptPreset,
    type DefaultPromptSelectionCategory,
    type ModelSet,
    type Prompt,
    type PromptDefaultSelection,
} from '@/lib/api'
import { findLibraryCleanupItems } from '@/lib/library-cleanup'
import { loadModelOptions } from '@/lib/model-catalog'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import type { ModelOption } from '@/lib/model-refs'
import { MODEL_SETS_CHANGED_EVENT } from '@/lib/model-set-events'
import { extractIncludeNamesFromMessages } from '@/lib/prompt-bundle'
import { dispatchPromptsChangedEvent } from '@/lib/prompt-events'
import type { PromptCategory } from '@/lib/prompts'
import { NO_PROMPT_LIBRARY_ISSUES } from '@/lib/prompt-validation'
import { cn } from '@/lib/utils'
import {
    LIBRARY_CATEGORY_TONE,
    LIBRARY_MENU,
    LibraryBody,
    LibraryDetail,
    LibraryHeader,
    LibraryLayout,
    LibraryMark,
    LibraryNotice,
    LibrarySkeleton,
    LibraryTitle,
} from '@/components/editor/library/library-frame'
import { closingSave } from '@/components/editor/library/draft-saver'
import { LibraryCleanup, type LibraryCleanupEntry } from '@/components/editor/library/library-cleanup'
import { useItemKey } from '@/components/editor/library/use-item-key'
import { useLibraryItemOpen } from '@/components/editor/library/use-library-item-open'
import { PromptClipboardDialogs } from '@/components/editor/prompts/prompt-clipboard-dialogs'
import { PromptEditorPanel } from '@/components/editor/prompts/prompt-editor-panel'
import { PromptLibrarySidebar } from '@/components/editor/prompts/prompt-library-sidebar'
import { PromptPresetPublishDialog } from '@/components/editor/presets/prompt-preset-publish-dialog'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    buildComponentContentByNameKey,
    buildComponentPromptByNameKey,
    buildIncludeCallCounts,
    buildIncludeUsages,
    buildTemplateIssuesByPromptId,
    buildPromptCategories,
    buildPromptsByCategory,
    filterPromptsByQuery,
} from '@/components/editor/prompts/prompt-analysis'
import {
    getSaveLabel,
    normalizeKey,
    type PromptCategoryListItem,
} from '@/components/editor/prompts/middle-panel-prompts-shared'
import { usePromptClipboard } from '@/components/editor/prompts/use-prompt-clipboard'
import { usePromptDraftManager } from '@/components/editor/prompts/use-prompt-draft-manager'
import { usePromptViewState } from '@/components/editor/prompts/use-prompt-view-state'
import { SettingGroup } from '@/components/settings/settings-shell'

type MiddlePanelPromptsProps = {
    novelId?: string
}

export function MiddlePanelPrompts({ novelId }: MiddlePanelPromptsProps) {
    const t = useTranslations('prompts')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [prompts, setPrompts] = useState<Prompt[]>([])
    const [defaultSelections, setDefaultSelections] = useState<Partial<Record<DefaultPromptSelectionCategory, PromptDefaultSelection>>>({})
    const [defaultSelectionsLoading, setDefaultSelectionsLoading] = useState(true)
    const [defaultSelectionsError, setDefaultSelectionsError] = useState<string | null>(null)
    const [defaultSelectionsSaving, setDefaultSelectionsSaving] = useState<DefaultPromptSelectionCategory | null>(null)
    const [modelOptions, setModelOptions] = useState<ModelOption[] | null>(null)
    const [modelSets, setModelSets] = useState<ModelSet[]>([])
    const [modelOptionsLoading, setModelOptionsLoading] = useState(true)
    const [modelSetsLoading, setModelSetsLoading] = useState(true)
    const [modelOptionsError, setModelOptionsError] = useState<string | null>(null)
    const [modelSetsError, setModelSetsError] = useState<string | null>(null)
    const [builtinPresets, setBuiltinPresets] = useState<BuiltinPromptPreset[]>([])
    const [builtinPresetsLoading, setBuiltinPresetsLoading] = useState(true)
    const [builtinPresetsError, setBuiltinPresetsError] = useState<string | null>(null)
    const [presetAuthoringEnabled, setPresetAuthoringEnabled] = useState(false)
    const [cloningPresetId, setCloningPresetId] = useState<string | null>(null)
    const [cloningAllPresets, setCloningAllPresets] = useState(false)
    const [cloneOverwritePresetId, setCloneOverwritePresetId] = useState<string | null>(null)
    const [cloneConflictNames, setCloneConflictNames] = useState<string[]>([])
    const [cloneOverwriteConfirmOpen, setCloneOverwriteConfirmOpen] = useState(false)
    const [publishDialogOpen, setPublishDialogOpen] = useState(false)
    const [publishDialogMode, setPublishDialogMode] = useState<'create' | 'overwrite'>('create')
    const [publishPresetName, setPublishPresetName] = useState('')
    const [publishDescription, setPublishDescription] = useState('')
    const [publishOverwritePresetId, setPublishOverwritePresetId] = useState('')
    const [publishBusy, setPublishBusy] = useState(false)
    const [publishError, setPublishError] = useState<string | null>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [includeCallCopied, setIncludeCallCopied] = useState(false)
    const includeCallCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const {
        selectedPromptId,
        setSelectedPromptId,
        activeCategory,
        setActiveCategory,
        expandedCategories,
        setExpandedCategories,
        searchQuery,
        setSearchQuery,
        editorTab,
        setEditorTab,
        toggleCategory,
    } = usePromptViewState(novelId)
    const [itemOpen, setItemOpen] = useLibraryItemOpen('prompts', novelId)
    const { itemKey, expectCopy, showItem } = useItemKey()

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    )

    const loadPrompts = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            await closingSave()
            const { prompts: list } = await promptApi.list()
            setPrompts(list)
            setSelectedPromptId((prevSelected) => {
                if (prevSelected && list.some((item) => item.id === prevSelected)) return prevSelected
                return null
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load prompts'
            setError(message)
        } finally {
            setLoading(false)
        }
    }, [setSelectedPromptId])

    useEffect(() => {
        void loadPrompts()
    }, [loadPrompts])

    const loadDefaultSelections = useCallback(async () => {
        setDefaultSelectionsLoading(true)
        setDefaultSelectionsError(null)
        try {
            const { defaults } = await promptDefaultsApi.get()
            setDefaultSelections(defaults)
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load default prompts'
            setDefaultSelectionsError(message)
        } finally {
            setDefaultSelectionsLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadDefaultSelections()
    }, [loadDefaultSelections])

    const loadBuiltinPresets = useCallback(async () => {
        setBuiltinPresetsLoading(true)
        setBuiltinPresetsError(null)
        try {
            const { authoringEnabled, presets } = await presetApi.list()
            setPresetAuthoringEnabled(authoringEnabled)
            setBuiltinPresets(presets)
            setPublishOverwritePresetId((prev) => {
                if (prev && presets.some((preset) => preset.presetId === prev)) return prev
                return presets[0]?.presetId ?? ''
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load presets'
            setBuiltinPresetsError(message)
        } finally {
            setBuiltinPresetsLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadBuiltinPresets()
    }, [loadBuiltinPresets])

    useEffect(() => {
        let cancelled = false
        let requestId = 0

        // model-catalog drops its cache on MODELS_CHANGED_EVENT before this listener runs (it
        // subscribed when first imported), so a reload after the event gets fresh options.
        const loadModels = async () => {
            const currentRequest = ++requestId
            setModelOptionsLoading(true)
            setModelOptionsError(null)
            try {
                const options = await loadModelOptions()
                if (cancelled || currentRequest !== requestId) return
                setModelOptions(options)
            } catch (err) {
                if (cancelled || currentRequest !== requestId) return
                const message = err instanceof Error ? err.message : 'Failed to load models'
                setModelOptionsError(message)
            } finally {
                if (!cancelled && currentRequest === requestId) setModelOptionsLoading(false)
            }
        }

        void loadModels()

        const handleModelsChanged = () => {
            void loadModels()
        }

        window.addEventListener(MODELS_CHANGED_EVENT, handleModelsChanged)
        return () => {
            cancelled = true
            window.removeEventListener(MODELS_CHANGED_EVENT, handleModelsChanged)
        }
    }, [])

    useEffect(() => {
        let cancelled = false
        let requestId = 0

        const loadModelSets = async () => {
            const currentRequest = ++requestId
            setModelSetsLoading(true)
            setModelSetsError(null)
            try {
                const { sets } = await aiApi.listModelSets()
                if (cancelled || currentRequest !== requestId) return
                setModelSets(sets ?? [])
            } catch (err) {
                if (cancelled || currentRequest !== requestId) return
                const message = err instanceof Error ? err.message : 'Failed to load model sets'
                setModelSetsError(message)
            } finally {
                if (!cancelled && currentRequest === requestId) setModelSetsLoading(false)
            }
        }

        void loadModelSets()

        const handleModelSetsChanged = () => {
            void loadModelSets()
        }

        // Removing a model from a connection also takes it out of the sets.
        window.addEventListener(MODEL_SETS_CHANGED_EVENT, handleModelSetsChanged)
        window.addEventListener(MODELS_CHANGED_EVENT, handleModelSetsChanged)
        return () => {
            cancelled = true
            window.removeEventListener(MODEL_SETS_CHANGED_EVENT, handleModelSetsChanged)
            window.removeEventListener(MODELS_CHANGED_EVENT, handleModelSetsChanged)
        }
    }, [])

    // A prompt cloned from an official preset is read-only unless the user is in preset-authoring mode.
    // Editing requires cloning it first (which yields an unmarked, editable copy).
    const editorReadOnly = useMemo(() => {
        const current = prompts.find((prompt) => prompt.id === selectedPromptId) ?? null
        return Boolean(current?.sourcePresetId) && !presetAuthoringEnabled
    }, [presetAuthoringEnabled, prompts, selectedPromptId])

    const {
        draft,
        draftSaver,
        saveState,
        isComponent,
        systemMessage,
        additionalMessages,
        historyEnabled,
        historyCurrentValue,
        handleStartDraftNameEditing,
        handleEndDraftNameEditing,
        handleUpdateDraftName,
        handleUpdateDraftDescription,
        handleUpdateDraftNsfw,
        handleUpdateDraftAgentCallMode,
        handleUpdateDraftInputs,
        handleAttachModelRefs,
        handleDetachModelRefs,
        handleSetPrimaryModelRef,
        handleAttachModelSet,
        handleDetachModelSet,
        handleUpdateSystemMessage,
        handleUpdateComponentMessage,
        handleAddMessage,
        handleUpdateAdditionalMessage,
        handleDeleteAdditionalMessage,
        handleCopyMessage,
        handleDragEnd,
    } = usePromptDraftManager({
        prompts,
        modelSets,
        modelSetsLoading,
        selectedPromptId,
        setPrompts,
        setError,
        setActiveCategory,
        setEditorTab,
        showItem,
        onPromptChanged: dispatchPromptsChangedEvent,
        readOnly: editorReadOnly,
        t,
    })

    /** Opens a prompt once the one that is open has saved. If that fails, the open one stays. */
    const openPrompt = useCallback(async (promptId: string) => {
        if (promptId !== selectedPromptId && !(await draftSaver.flush())) return false
        setSelectedPromptId(promptId)
        setItemOpen(true)
        return true
    }, [draftSaver, selectedPromptId, setItemOpen, setSelectedPromptId])

    const selectedPrompt = useMemo(
        () => prompts.find((prompt) => prompt.id === selectedPromptId) ?? null,
        [prompts, selectedPromptId]
    )

    // For a preset-sourced prompt: the cloned revision, and the official preset's revision when that is now newer.
    const presetUpdate = useMemo(() => {
        const sourceId = selectedPrompt?.sourcePresetId ?? null
        const clonedRevision = selectedPrompt?.sourcePresetRevision ?? null
        if (!sourceId) return { sourceId: null as string | null, clonedRevision: null as number | null, newerRevision: null as number | null }
        const current = builtinPresets.find((preset) => preset.presetId === sourceId) ?? null
        const newerRevision = current != null && clonedRevision != null && current.revision > clonedRevision ? current.revision : null
        return { sourceId, clonedRevision, newerRevision }
    }, [builtinPresets, selectedPrompt?.sourcePresetId, selectedPrompt?.sourcePresetRevision])

    useEffect(() => {
        setHistoryOpen(false)
        setIncludeCallCopied(false)
    }, [draft?.id])

    useEffect(() => {
        return () => {
            if (includeCallCopiedTimerRef.current) clearTimeout(includeCallCopiedTimerRef.current)
        }
    }, [])

    const flashIncludeCallCopied = useCallback(() => {
        setIncludeCallCopied(true)
        if (includeCallCopiedTimerRef.current) clearTimeout(includeCallCopiedTimerRef.current)
        includeCallCopiedTimerRef.current = setTimeout(() => {
            setIncludeCallCopied(false)
            includeCallCopiedTimerRef.current = null
        }, 1200)
    }, [])

    const categories = useMemo(() => buildPromptCategories(t), [t])

    const categoryLabelById = useMemo(
        () => Object.fromEntries(categories.map((category) => [category.id, category.label])) as Record<string, string>,
        [categories]
    )

    const categoryIconById = useMemo(
        () => Object.fromEntries(categories.map((category) => [category.id, category.Icon])) as Record<string, PromptCategoryListItem['Icon']>,
        [categories]
    )

    const defaultSelectionRows = useMemo(
        () =>
            DEFAULT_PROMPT_SELECTION_CATEGORIES.map((category) => ({
                id: category,
                label: categoryLabelById[category] ?? category,
                Icon: categoryIconById[category],
            })),
        [categoryIconById, categoryLabelById]
    )

    const normalizedQuery = searchQuery.trim().toLowerCase()
    const filteredPrompts = useMemo(() => filterPromptsByQuery(prompts, normalizedQuery), [normalizedQuery, prompts])
    const promptsByCategory = useMemo(() => buildPromptsByCategory(filteredPrompts), [filteredPrompts])
    const defaultPromptsByCategory = useMemo(() => {
        const result: Record<DefaultPromptSelectionCategory, Prompt[]> = {
            chapter_continuation: [],
        }

        for (const prompt of prompts) {
            const category = prompt.category as DefaultPromptSelectionCategory
            if (!DEFAULT_PROMPT_SELECTION_CATEGORIES.includes(category)) continue
            result[category].push(prompt)
        }

        for (const category of DEFAULT_PROMPT_SELECTION_CATEGORIES) {
            result[category].sort(
                (left, right) =>
                    (left.sortOrder ?? 0) - (right.sortOrder ?? 0) ||
                    right.updatedAt.localeCompare(left.updatedAt)
            )
        }

        return result
    }, [prompts])
    const includeCallCountsByComponentName = useMemo(() => buildIncludeCallCounts(prompts), [prompts])
    const componentContentByNameKey = useMemo(() => buildComponentContentByNameKey(prompts, draft), [draft, prompts])
    const componentPromptByNameKey = useMemo(() => buildComponentPromptByNameKey(prompts, draft), [draft, prompts])
    const templateIssuesByPromptId = useMemo(
        () => buildTemplateIssuesByPromptId(prompts, draft, componentPromptByNameKey),
        [componentPromptByNameKey, draft, prompts]
    )

    const draftId = draft?.id ?? null
    const draftName = (draft?.name ?? '').trim()
    const includeUsages = useMemo(
        () => buildIncludeUsages({ draftId, draftName, isComponent, prompts }),
        [draftId, draftName, isComponent, prompts]
    )

    const {
        clipboardExportOpen,
        setClipboardExportOpen,
        clipboardExportFormat,
        setClipboardExportFormat,
        clipboardExportBusy,
        clipboardExportError,
        setClipboardExportError,
        clipboardImportOpen,
        setClipboardImportOpen,
        clipboardImportText,
        setClipboardImportText,
        clipboardImportBundle,
        clipboardImportMode,
        setClipboardImportMode,
        clipboardImportBusy,
        clipboardImportError,
        clipboardImportOverwriteConfirmOpen,
        setClipboardImportOverwriteConfirmOpen,
        clipboardImportConflictNames,
        promptBundleJsonImportInputRef,
        clipboardExportAnalysis,
        clipboardImportAnalysis,
        performClipboardExport,
        handleCopyPromptToClipboard,
        handleExportPromptToJson,
        handleOpenClipboardImport,
        handleParseClipboardImport,
        handleOpenJsonImport,
        handleJsonImportFileSelected,
        handleRunClipboardImport,
        handleConfirmClipboardImportOverwrite,
        handleResetClipboardImportDialog,
        handleBackFromClipboardImportPreview,
    } = usePromptClipboard({
        prompts,
        draft,
        setPrompts,
        setError,
        setActiveCategory,
        setExpandedCategories,
        openPrompt,
        componentContentByNameKey,
        componentPromptByNameKey,
        onPromptChanged: dispatchPromptsChangedEvent,
        t,
    })

    const handleCreate = useCallback(async (category?: PromptCategory) => {
        const nextCategory = category ?? activeCategory ?? 'chapter_continuation'
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            const { prompt } = await promptApi.create({
                name: t('actions.newPromptName'),
                category: nextCategory,
            })
            setPrompts((prev) => [prompt, ...prev])
            setExpandedCategories((prev) => ({ ...prev, [nextCategory]: true }))
            await openPrompt(prompt.id)
            dispatchPromptsChangedEvent()
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.createFailed')}: ${detail}` : t('errors.createFailed'))
        }
    }, [activeCategory, draftSaver, openPrompt, setExpandedCategories, t])

    const handleClone = useCallback(async () => {
        if (!selectedPrompt) return
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            const { prompt } = await promptApi.clone(selectedPrompt.id)
            expectCopy(prompt.id)
            const clonedCategory = prompt.category as PromptCategory
            setPrompts((prev) => [prompt, ...prev])
            if (clonedCategory) {
                setExpandedCategories((prev) => ({ ...prev, [clonedCategory]: true }))
                setActiveCategory(clonedCategory)
            }
            await openPrompt(prompt.id)
            dispatchPromptsChangedEvent()
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.cloneFailed')}: ${detail}` : t('errors.cloneFailed'))
        }
    }, [draftSaver, expectCopy, openPrompt, selectedPrompt, setActiveCategory, setExpandedCategories, t])

    const handleDeletePrompt = useCallback(async () => {
        if (!selectedPrompt) return
        draftSaver.cancel()
        try {
            setError(null)
            await promptApi.delete(selectedPrompt.id)
            setPrompts((prev) => prev.filter((prompt) => prompt.id !== selectedPrompt.id))
            setSelectedPromptId((prevSelected) => {
                if (prevSelected !== selectedPrompt.id) return prevSelected
                const remaining = prompts.filter((prompt) => prompt.id !== selectedPrompt.id)
                return remaining[0]?.id ?? null
            })
            setItemOpen(false)
            dispatchPromptsChangedEvent()
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.deleteFailed')}: ${detail}` : t('errors.deleteFailed'))
        }
    }, [draftSaver, prompts, selectedPrompt, setItemOpen, setSelectedPromptId, t])

    const handleClonePreset = useCallback(async (presetId: string, overwriteExisting = false) => {
        if (!(await draftSaver.flush())) return
        setCloningPresetId(presetId)
        setBuiltinPresetsError(null)
        try {
            const { prompts: importedPrompts } = await presetApi.clone(presetId, { overwriteExisting })
            const importedIds = new Set(importedPrompts.map((prompt) => prompt.id))
            setPrompts((prev) => [...importedPrompts, ...prev.filter((prompt) => !importedIds.has(prompt.id))])
            dispatchPromptsChangedEvent()

            const preset = builtinPresets.find((item) => item.presetId === presetId) ?? null
            const entryKey = normalizeKey(preset?.entryPromptName ?? importedPrompts[0]?.name ?? '')
            const entryPrompt = importedPrompts.find((prompt) => normalizeKey(prompt.name ?? '') === entryKey) ?? importedPrompts[0] ?? null
            if (entryPrompt) {
                const category = entryPrompt.category as PromptCategory
                if (category) {
                    setExpandedCategories((prev) => ({ ...prev, [category]: true }))
                    setActiveCategory(category)
                }
                await openPrompt(entryPrompt.id)
            }

            setCloneOverwriteConfirmOpen(false)
            setCloneOverwritePresetId(null)
            setCloneConflictNames([])
        } catch (err) {
            if (err instanceof ApiError) {
                const data = err.data as { code?: unknown; names?: unknown } | undefined
                const names = Array.isArray(data?.names)
                    ? data.names.filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
                    : []

                if (err.status === 409 && data?.code === 'PROMPT_NAME_ALREADY_EXISTS' && names.length > 0 && !overwriteExisting) {
                    setCloneOverwritePresetId(presetId)
                    setCloneConflictNames(names)
                    setCloneOverwriteConfirmOpen(true)
                    return
                }
            }

            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningPresetId((prev) => (prev === presetId ? null : prev))
        }
    }, [builtinPresets, draftSaver, openPrompt, setActiveCategory, setExpandedCategories, t])

    const handleConfirmCloneOverwrite = useCallback(async () => {
        if (!cloneOverwritePresetId) return
        await handleClonePreset(cloneOverwritePresetId, true)
    }, [cloneOverwritePresetId, handleClonePreset])

    const handleCloneAllPresets = useCallback(async () => {
        setCloningAllPresets(true)
        setBuiltinPresetsError(null)
        try {
            // Shared components are reused across presets, so cloning multiple presets returns the same
            // DB record more than once. Dedupe by id (keeping the latest write) to avoid duplicate React keys.
            const importedById = new Map<string, Prompt>()
            for (const preset of builtinPresets) {
                // Overwrite existing clones so "clone all" updates everything to the latest official version.
                const { prompts: importedPrompts } = await presetApi.clone(preset.presetId, { overwriteExisting: true })
                for (const prompt of importedPrompts) importedById.set(prompt.id, prompt)
            }
            if (importedById.size > 0) {
                const allImported = [...importedById.values()]
                const importedIds = new Set(importedById.keys())
                setPrompts((prev) => [...allImported, ...prev.filter((prompt) => !importedIds.has(prompt.id))])
                dispatchPromptsChangedEvent()
            }
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningAllPresets(false)
        }
    }, [builtinPresets, t])

    const handleOpenPublishDialog = useCallback((mode: 'create' | 'overwrite') => {
        if (!draft) return

        const promptName = (draft.name ?? '').trim() || t('actions.newPromptName')
        const matchingPreset =
            (selectedPrompt?.sourcePresetId
                ? builtinPresets.find((preset) => preset.presetId === selectedPrompt.sourcePresetId)
                : null)
            ?? builtinPresets.find((preset) => {
                const key = normalizeKey(promptName)
                return normalizeKey(preset.entryPromptName) === key || normalizeKey(preset.name) === key
            })
            ?? builtinPresets[0]
            ?? null

        setPublishDialogMode(mode)
        setPublishPresetName(promptName)
        setPublishDescription(draft.description ?? '')
        setPublishOverwritePresetId(matchingPreset?.presetId ?? '')
        setPublishError(null)
        setPublishDialogOpen(true)
    }, [builtinPresets, draft, selectedPrompt?.sourcePresetId, t])

    const handlePublishDialogOpenChange = useCallback((open: boolean) => {
        setPublishDialogOpen(open)
        if (!open) setPublishError(null)
    }, [])

    const handleSubmitPublishDialog = useCallback(async () => {
        if (!draft) return

        setPublishBusy(true)
        setPublishError(null)
        try {
            const description = publishDescription.trim() ? publishDescription.trim() : null
            if (publishDialogMode === 'create') {
                await presetApi.publish({
                    promptId: draft.id,
                    name: publishPresetName,
                    description,
                })
            } else {
                if (!publishOverwritePresetId) {
                    throw new Error(t('presets.errors.selectPreset'))
                }
                await presetApi.update(publishOverwritePresetId, {
                    promptId: draft.id,
                    name: publishPresetName,
                    description,
                })
            }

            await loadBuiltinPresets()
            setPublishDialogOpen(false)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setPublishError(detail || t('presets.errors.publishFailed'))
        } finally {
            setPublishBusy(false)
        }
    }, [draft, loadBuiltinPresets, publishDescription, publishDialogMode, publishOverwritePresetId, publishPresetName, t])

    const handleSetDefaultSelection = useCallback(async (category: DefaultPromptSelectionCategory, selection: PromptDefaultSelection | null) => {
        setDefaultSelectionsSaving(category)
        setDefaultSelectionsError(null)
        try {
            const { defaults } = await promptDefaultsApi.set(category, selection)
            setDefaultSelections(defaults)
            dispatchPromptsChangedEvent()
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setDefaultSelectionsError(detail || t('errors.defaultSelectionFailed'))
        } finally {
            setDefaultSelectionsSaving((prev) => (prev === category ? null : prev))
        }
    }, [t])

    const templateIssues = useMemo(
        () => (draft ? templateIssuesByPromptId.get(draft.id) : undefined) ?? NO_PROMPT_LIBRARY_ISSUES,
        [draft, templateIssuesByPromptId]
    )

    const handleCopyText = useCallback(async (value: string) => {
        try {
            await navigator.clipboard.writeText(value)
        } catch (err) {
            console.error(err)
        }
    }, [])

    const handleCopySystemMessage = useCallback(async () => {
        await handleCopyText(systemMessage?.content ?? '')
    }, [handleCopyText, systemMessage?.content])

    const handleCopyComponentMessage = useCallback(async () => {
        await handleCopyText(draft?.messages[0]?.content ?? '')
    }, [draft?.messages, handleCopyText])

    const handleCopyIncludeCall = useCallback(async () => {
        const name = (draft?.name ?? '').trim()
        const escaped = name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        const call = `{% include "${escaped}" %}`

        try {
            await navigator.clipboard.writeText(call)
            flashIncludeCallCopied()
        } catch (err) {
            console.error(err)
        }
    }, [draft?.name, flashIncludeCallCopied])

    const handlePasteClipboardImportText = useCallback(async () => {
        try {
            const text = await navigator.clipboard.readText()
            setClipboardImportText(text)
        } catch (err) {
            console.error(err)
        }
    }, [setClipboardImportText])

    const saveLabel = useMemo(() => getSaveLabel(t, saveState), [saveState, t])
    const inputsCount = draft?.inputs?.length ?? 0

    const tabs = useMemo(() => {
        if (!draft) return []
        if (isComponent) {
            return [
                { id: 'instructions' as const, label: t('tabs.instructions') },
                { id: 'advanced' as const, label: t('tabs.advanced'), count: inputsCount },
                { id: 'description' as const, label: t('tabs.description') },
                { id: 'usages' as const, label: t('tabs.usages'), count: includeUsages.totalCalls },
            ]
        }
        return [
            { id: 'general' as const, label: t('tabs.general') },
            { id: 'instructions' as const, label: t('tabs.instructions') },
            { id: 'advanced' as const, label: t('tabs.advanced') },
            { id: 'description' as const, label: t('tabs.description') },
        ]
    }, [draft, includeUsages.totalCalls, inputsCount, isComponent, t])

    // What the clean-up would delete: every prompt that is not a clone of what the official presets ship now.
    const cleanupEntries = useMemo<LibraryCleanupEntry[]>(() => {
        const found = findLibraryCleanupItems(prompts, builtinPresets.flatMap((preset) => preset.promptNames))
        const leavingIds = new Set(found.map(({ item }) => item.id))
        // The components the prompts that stay read: deleting one of those leaves a gap in a prompt.
        const includedKeys = new Set<string>()
        for (const prompt of prompts) {
            if (leavingIds.has(prompt.id)) continue
            for (const name of extractIncludeNamesFromMessages(prompt.messages ?? [])) includedKeys.add(normalizeKey(name))
        }
        const defaultIds = new Set(Object.values(defaultSelections).map((selection) => selection.promptId))

        return found.map(({ item, reason }) => {
            const category = categories.find((entry) => entry.id === item.category)
            return {
                id: item.id,
                name: item.name?.trim() ? item.name : t('library.untitled'),
                reason,
                icon: category?.Icon ?? Blocks,
                tone: LIBRARY_CATEGORY_TONE[item.category],
                detail: item.description,
                note: defaultIds.has(item.id)
                    ? 'default'
                    : item.category === 'component' && includedKeys.has(normalizeKey(item.name ?? ''))
                        ? 'included'
                        : undefined,
            }
        })
    }, [builtinPresets, categories, defaultSelections, prompts, t])

    const handleCleaned = useCallback((deletedIds: string[]) => {
        const deleted = new Set(deletedIds)
        const remaining = prompts.filter((prompt) => !deleted.has(prompt.id))
        setPrompts(remaining)
        setSelectedPromptId((prevSelected) => (prevSelected && !deleted.has(prevSelected) ? prevSelected : remaining[0]?.id ?? null))
        dispatchPromptsChangedEvent()
        // A deleted prompt takes the default it was chosen for with it.
        void loadDefaultSelections()
    }, [loadDefaultSelections, prompts, setSelectedPromptId])

    if (loading) return <LibrarySkeleton label={t('status.loading')} width="wide" />

    return (
        <>
            <LibraryLayout
                itemOpen={itemOpen && (activeCategory === 'default' || selectedPrompt !== null)}
                backLabel={t('library.backToList')}
                onBack={() => setItemOpen(false)}
                error={error}
                itemKey={itemKey}
            >
                <PromptLibrarySidebar
                    t={t}
                    error={error}
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                    categories={categories}
                    promptsByCategory={promptsByCategory}
                    expandedCategories={expandedCategories}
                    activeCategory={activeCategory}
                    selectedPromptId={selectedPromptId}
                    includeCallCountsByComponentName={includeCallCountsByComponentName}
                    templateIssuesByPromptId={templateIssuesByPromptId}
                    onSetActiveCategory={(category) => {
                        // Every row of the list comes here: a prompt's, and the one of the default prompts.
                        setActiveCategory(category)
                        setItemOpen(true)
                    }}
                    onToggleCategory={toggleCategory}
                    onSelectPrompt={openPrompt}
                    onCreatePrompt={(category) => void handleCreate(category)}
                    onOpenClipboardImport={() => void handleOpenClipboardImport()}
                    onOpenJsonImport={handleOpenJsonImport}
                    builtinPresets={builtinPresets}
                    builtinPresetsLoading={builtinPresetsLoading}
                    builtinPresetsError={builtinPresetsError}
                    cloningPresetId={cloningPresetId}
                    cloningAllPresets={cloningAllPresets}
                    cloneConflictNames={cloneConflictNames}
                    cloneOverwriteConfirmOpen={cloneOverwriteConfirmOpen}
                    onClonePreset={(presetId, overwriteExisting) => void handleClonePreset(presetId, overwriteExisting)}
                    onCloneAllPresets={() => void handleCloneAllPresets()}
                    onCloneOverwriteConfirmOpenChange={setCloneOverwriteConfirmOpen}
                    onConfirmCloneOverwrite={() => void handleConfirmCloneOverwrite()}
                    cleanup={
                        builtinPresets.length > 0 && (
                            <LibraryCleanup
                                kind="prompts"
                                entries={cleanupEntries}
                                keptCount={prompts.length - cleanupEntries.length}
                                onCleaned={handleCleaned}
                            />
                        )
                    }
                />

                {activeCategory === 'default' ? (
                    <LibraryDetail>
                        <LibraryHeader
                            width="wide"
                            title={<LibraryTitle>{t('defaults.title')}</LibraryTitle>}
                            description={<p className="mt-0.5 text-sm text-muted-foreground">{t('defaults.hint')}</p>}
                        />
                        <LibraryBody width="wide">
                            <div className="max-w-[720px] space-y-4">
                                {defaultSelectionsError && <LibraryNotice tone="danger">{defaultSelectionsError}</LibraryNotice>}

                                <SettingGroup>
                                    {defaultSelectionRows.map((row) => {
                                        const selection = defaultSelections[row.id] ?? null
                                        const options = defaultPromptsByCategory[row.id] ?? []
                                        const selectedPromptId = typeof selection?.promptId === 'string' ? selection.promptId : null
                                        const selectedPrompt = options.find((prompt) => prompt.id === selectedPromptId) ?? null
                                        const isSaving = defaultSelectionsSaving === row.id

                                        return (
                                            <div key={row.id} className="flex items-center gap-3 py-2.5 pl-3 pr-2 max-md:flex-wrap max-md:gap-y-2">
                                                <LibraryMark icon={row.Icon} tone={LIBRARY_CATEGORY_TONE[row.id]} size="md" />
                                                <div className="min-w-0 flex-1 truncate text-sm font-medium">{row.label}</div>

                                                <DropdownMenu>
                                                    <DropdownMenuTrigger asChild>
                                                        <button
                                                            type="button"
                                                            disabled={defaultSelectionsLoading || isSaving}
                                                            aria-label={row.label}
                                                            className="flex h-8 w-[min(320px,50%)] shrink-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 max-md:order-last max-md:h-10 max-md:w-full dark:bg-input/30"
                                                        >
                                                            <span className={cn('min-w-0 flex-1 truncate text-left', !selectedPrompt && 'text-muted-foreground')}>
                                                                {selectedPrompt?.name ?? t('defaults.none')}
                                                            </span>
                                                            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                                                        </button>
                                                    </DropdownMenuTrigger>

                                                    <DropdownMenuContent align="end" className={cn('min-w-[280px]', LIBRARY_MENU)}>
                                                        <DropdownMenuItem onSelect={() => void handleSetDefaultSelection(row.id, null)}>
                                                            <span className="min-w-0 flex-1 truncate">{t('defaults.none')}</span>
                                                            {!selectedPrompt && <Check className="h-4 w-4 shrink-0 text-ss-accent" />}
                                                        </DropdownMenuItem>

                                                        {options.length > 0 && <DropdownMenuSeparator />}

                                                        {options.map((option) => (
                                                            <DropdownMenuItem
                                                                key={option.id}
                                                                onSelect={() => void handleSetDefaultSelection(row.id, { promptId: option.id })}
                                                            >
                                                                <span className="min-w-0 flex-1 truncate">{option.name}</span>
                                                                {selectedPrompt?.id === option.id && <Check className="h-4 w-4 shrink-0 text-ss-accent" />}
                                                            </DropdownMenuItem>
                                                        ))}
                                                    </DropdownMenuContent>
                                                </DropdownMenu>

                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    className="h-8 w-8 shrink-0 text-muted-foreground"
                                                    title={t('defaults.reset')}
                                                    aria-label={t('defaults.reset')}
                                                    disabled={defaultSelectionsLoading || isSaving || !selectedPrompt}
                                                    onClick={() => void handleSetDefaultSelection(row.id, null)}
                                                >
                                                    <RotateCcw className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        )
                                    })}
                                </SettingGroup>
                            </div>
                        </LibraryBody>
                    </LibraryDetail>
                ) : (
                    <PromptEditorPanel
                        t={t}
                        draft={draft}
                        editorTab={editorTab}
                        tabs={tabs}
                        saveLabel={saveLabel}
                        saveState={saveState}
                        isComponent={isComponent}
                        templateIssues={templateIssues}
                        includeUsages={includeUsages}
                        categoryLabelById={categoryLabelById}
                        categoryIconById={categoryIconById}
                        novelId={novelId}
                        allPrompts={prompts}
                        modelOptions={modelOptions}
                        modelSets={modelSets}
                        modelOptionsLoading={modelOptionsLoading}
                        modelSetsLoading={modelSetsLoading}
                        modelOptionsError={modelOptionsError}
                        modelSetsError={modelSetsError}
                        systemMessage={systemMessage}
                        additionalMessages={additionalMessages}
                        historyEnabled={historyEnabled}
                        historyOpen={historyOpen}
                        historyCurrentValue={historyCurrentValue}
                        includeCallCopied={includeCallCopied}
                        sensors={sensors}
                        onSelectPrompt={openPrompt}
                        onEditorTabChange={setEditorTab}
                        onClone={() => void handleClone()}
                        onDeletePrompt={() => void handleDeletePrompt()}
                        onCopyPromptToClipboard={() => void handleCopyPromptToClipboard()}
                        onExportPromptToJson={() => void handleExportPromptToJson()}
                        canPublishPresets={presetAuthoringEnabled}
                        onOpenPublishDialog={(mode) => void handleOpenPublishDialog(mode)}
                        readOnly={editorReadOnly}
                        presetSourceRevision={presetUpdate.clonedRevision}
                        presetNewerRevision={presetUpdate.newerRevision}
                        onClonePresetUpdate={() => {
                            if (presetUpdate.sourceId) void handleClonePreset(presetUpdate.sourceId, true)
                        }}
                        onStartDraftNameEditing={handleStartDraftNameEditing}
                        onEndDraftNameEditing={handleEndDraftNameEditing}
                        onUpdateDraftName={handleUpdateDraftName}
                        onUpdateDraftDescription={handleUpdateDraftDescription}
                        onUpdateDraftNsfw={handleUpdateDraftNsfw}
                        onUpdateDraftAgentCallMode={handleUpdateDraftAgentCallMode}
                        onUpdateDraftInputs={handleUpdateDraftInputs}
                        onAttachModelRefs={handleAttachModelRefs}
                        onDetachModelRefs={handleDetachModelRefs}
                        onSetPrimaryModelRef={handleSetPrimaryModelRef}
                        onAttachModelSet={handleAttachModelSet}
                        onDetachModelSet={handleDetachModelSet}
                        onUpdateSystemMessage={handleUpdateSystemMessage}
                        onCopySystemMessage={() => void handleCopySystemMessage()}
                        onUpdateComponentMessage={handleUpdateComponentMessage}
                        onCopyComponentMessage={() => void handleCopyComponentMessage()}
                        onCopyIncludeCall={() => void handleCopyIncludeCall()}
                        onSetHistoryOpen={setHistoryOpen}
                        onRestoreHistory={(value) => {
                            if (isComponent) {
                                handleUpdateComponentMessage(value)
                                return
                            }
                            handleUpdateSystemMessage(value)
                        }}
                        onAddMessage={handleAddMessage}
                        onUpdateAdditionalMessage={handleUpdateAdditionalMessage}
                        onCopyMessage={(messageId) => void handleCopyMessage(messageId)}
                        onDeleteAdditionalMessage={handleDeleteAdditionalMessage}
                        onDragEnd={handleDragEnd as (event: DragEndEvent) => void}
                    />
                )}
            </LibraryLayout>

            <PromptClipboardDialogs
                t={t}
                clipboardExportOpen={clipboardExportOpen}
                clipboardExportFormat={clipboardExportFormat}
                clipboardExportBusy={clipboardExportBusy}
                clipboardExportError={clipboardExportError}
                clipboardExportAnalysis={clipboardExportAnalysis}
                clipboardImportOpen={clipboardImportOpen}
                clipboardImportText={clipboardImportText}
                clipboardImportBundle={clipboardImportBundle}
                clipboardImportMode={clipboardImportMode}
                clipboardImportBusy={clipboardImportBusy}
                clipboardImportError={clipboardImportError}
                clipboardImportOverwriteConfirmOpen={clipboardImportOverwriteConfirmOpen}
                clipboardImportConflictNames={clipboardImportConflictNames}
                clipboardImportAnalysis={clipboardImportAnalysis}
                promptBundleJsonImportInputRef={promptBundleJsonImportInputRef}
                onClipboardExportOpenChange={setClipboardExportOpen}
                onClipboardExportFormatChange={setClipboardExportFormat}
                onClearClipboardExportError={() => setClipboardExportError(null)}
                onPerformClipboardExport={(format) => void performClipboardExport(format)}
                onClipboardImportOpenChange={setClipboardImportOpen}
                onClipboardImportTextChange={setClipboardImportText}
                onClipboardImportModeChange={setClipboardImportMode}
                onResetClipboardImportDialog={handleResetClipboardImportDialog}
                onBackFromClipboardImportPreview={handleBackFromClipboardImportPreview}
                onPasteClipboardImportText={() => void handlePasteClipboardImportText()}
                onParseClipboardImport={handleParseClipboardImport}
                onRunClipboardImport={() => void handleRunClipboardImport()}
                onConfirmClipboardImportOverwrite={() => void handleConfirmClipboardImportOverwrite()}
                onClipboardImportOverwriteConfirmOpenChange={setClipboardImportOverwriteConfirmOpen}
                onJsonImportFileSelected={(event) => void handleJsonImportFileSelected(event)}
            />

            <PromptPresetPublishDialog
                t={t}
                open={publishDialogOpen}
                mode={publishDialogMode}
                presets={builtinPresets}
                presetName={publishPresetName}
                description={publishDescription}
                overwritePresetId={publishOverwritePresetId}
                busy={publishBusy}
                error={publishError}
                onOpenChange={handlePublishDialogOpenChange}
                onPresetNameChange={setPublishPresetName}
                onDescriptionChange={setPublishDescription}
                onOverwritePresetIdChange={setPublishOverwritePresetId}
                onSubmit={() => void handleSubmitPublishDialog()}
            />
        </>
    )
}
