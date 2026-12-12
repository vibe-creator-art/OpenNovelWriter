'use client'

import { continuationInputsFromValues, type ContinuationPromptSnapshot } from '@/lib/continuation-prompt'
import { registerContinuationPanelSave } from '@/lib/continuation-panel-sync'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Brain, Check, ChevronDown, ChevronRight, ChevronUp, Eye, FileText, Heart, Loader2, PenLine, ScrollText, Sparkles, Trash2, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { PreviewInputList } from '@/components/editor/prompt-inputs-editor/preview-input-list'
import { useInputsEditorModel, type PersistedInputsEditorPreviewState } from '@/components/editor/prompt-inputs-editor/model'
import { TermMentionPreviewPopover } from '@/components/editor/terms/term-mention-preview-popover'
import { TermMentionsHighlightTextarea } from '@/components/editor/terms/term-mentions-highlight-textarea'
import { getTermEntryColorClasses, getTermEntryColorId } from '@/components/editor/terms/term-entry-colors'
import type { TermMentionMatcher } from '@/components/editor/terms/term-mentions-utils'
import type { TermEntry } from '@/components/editor/terms/types'
import { useInfoPanelStore } from '@/components/editor/info-panel-store'
import { LibraryMark } from '@/components/editor/library/library-frame'
import { PromptPreviewDialog } from '@/components/editor/prompt-preview/prompt-preview-dialog'
import { formatPromptTemplateIssue } from '@/components/editor/prompts/prompt-template-issue-list'
import { RunModelButtons } from '@/components/editor/run-model-buttons'
import { Badge } from '@/components/ui/badge'
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { continuationDraftApi, promptApi, type Chapter, type Prompt, type PromptDefaultSelection } from '@/lib/api'
import { useEditorAgentStore } from '@/components/editor/editor-agent-store'
import { runModel } from '@/lib/ai-runner'
import { resolveModelRefs } from '@/lib/model-catalog'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import { sameModelRef, type ModelOption } from '@/lib/model-refs'
import { getPromptModels, getPromptRunDisabledReason } from '@/lib/prompt-models'
import { PROMPTS_CHANGED_EVENT } from '@/lib/prompt-events'
import { invalidateContinuationMenuDataCache, loadContinuationMenuData } from '@/lib/continuation-menu-data'
import { cn } from '@/lib/utils'
import { WRITE_AI_OUTPUT_CARD_CLASS, useWriteFormatStore, type WriteAiOutputPart, type WriteAiOutputStyle } from '@/components/editor/write-format-store'

type PromptSelection =
    | { type: 'default' }
    | { type: 'prompt'; promptId: string }

// Only lightweight per-panel UI prefs live in localStorage. The continuation draft text
// (content/planning) is the shared source of truth and lives in the DB (continuationDraftApi),
// so a linked Agent session can read and rewrite it.
type PersistedContinuationPanelState = {
    collapsed?: boolean
    draft?: string
    promptSelection?: PromptSelection
    outputPromptId?: string
    /** modelRefKey of the model picked for this panel. */
    selectedModelKey?: string
}

type StructuredContinuationOutput = {
    rawText: string
    content: string
    planning: string
}

const CONTINUATION_PANEL_STORAGE_PREFIX = 'onw.editor.continuation.promptPanelState.v1.'

/** Planning and reasoning inside their rows follow the Write tab's format setting: plain text, or a tinted card. */
function getDecoratedBlockClass(style: WriteAiOutputStyle, part: WriteAiOutputPart) {
    return style === 'card' ? cn('rounded-lg border px-3.5 py-3', WRITE_AI_OUTPUT_CARD_CLASS[part]) : ''
}

function isAbortError(error: unknown) {
    return (
        (error instanceof DOMException && error.name === 'AbortError') ||
        (error instanceof Error && error.name === 'AbortError')
    )
}

function normalizePromptSelection(value: unknown): PromptSelection | null {
    const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
    if (!record) return null
    if (record.type === 'default') return { type: 'default' }
    if (record.type === 'prompt') {
        const promptId = typeof record.promptId === 'string' ? record.promptId.trim() : ''
        if (!promptId) return null
        return { type: 'prompt', promptId }
    }
    return null
}

function safeGetLocalStorage(key: string): string | null {
    if (typeof window === 'undefined') return null
    try {
        return window.localStorage.getItem(key)
    } catch {
        return null
    }
}

function safeSetLocalStorage(key: string, value: string) {
    if (typeof window === 'undefined') return
    try {
        window.localStorage.setItem(key, value)
    } catch {
        // Ignore unavailable storage.
    }
}

function loadPersistedContinuationPanelState(key: string): PersistedContinuationPanelState | null {
    const raw = safeGetLocalStorage(key)
    if (!raw) return null
    try {
        const parsed = JSON.parse(raw) as Record<string, unknown>
        if (!parsed || typeof parsed !== 'object') return null
        return {
            collapsed: typeof parsed.collapsed === 'boolean' ? parsed.collapsed : undefined,
            draft: typeof parsed.draft === 'string' ? parsed.draft : undefined,
            promptSelection: normalizePromptSelection(parsed.promptSelection) ?? undefined,
            outputPromptId: typeof parsed.outputPromptId === 'string' ? parsed.outputPromptId : undefined,
            selectedModelKey: typeof parsed.selectedModelKey === 'string' ? parsed.selectedModelKey : undefined,
        }
    } catch {
        return null
    }
}

/** The novel's chapters for the prompt, with this chapter's prose as the editor holds it now. */
function withCurrentChapterContent(chapters: Chapter[], chapterId: string, content: string): Chapter[] {
    return chapters.map((chapter) => (chapter.id === chapterId ? { ...chapter, content } : chapter))
}

function extractTaggedSection(rawText: string, tagName: 'Content' | 'Planning') {
    const lowerText = rawText.toLowerCase()
    const openTag = `<${tagName.toLowerCase()}>`
    const closeTag = `</${tagName.toLowerCase()}>`
    const startIndex = lowerText.indexOf(openTag)
    if (startIndex === -1) return ''

    const contentStart = startIndex + openTag.length
    const endIndex = lowerText.indexOf(closeTag, contentStart)
    const contentEnd = endIndex === -1 ? rawText.length : endIndex
    return rawText.slice(contentStart, contentEnd).trim()
}

function parseStructuredContinuationOutput(rawText: string | null | undefined): StructuredContinuationOutput {
    const normalizedText = typeof rawText === 'string' ? rawText.trim() : ''

    return {
        rawText: normalizedText,
        content: extractTaggedSection(normalizedText, 'Content'),
        planning: extractTaggedSection(normalizedText, 'Planning'),
    }
}

const BARE_TEXTAREA = 'border-0 bg-transparent px-0 py-0 shadow-none focus-visible:ring-0 dark:bg-transparent'

/** A header button: an icon, with its name beside it (`named`) or as the tooltip. */
function PanelAction({ label, named, danger, disabled, onClick, children }: {
    label: string
    named?: boolean
    danger?: boolean
    disabled?: boolean
    onClick: () => void
    children: ReactNode
}) {
    return (
        <button
            type="button"
            title={named ? undefined : label}
            aria-label={named ? undefined : label}
            disabled={disabled}
            className={cn(
                'flex h-7 items-center justify-center gap-1.5 rounded-md text-xs text-muted-foreground outline-none transition-colors max-md:h-9',
                'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4',
                named ? 'px-2' : 'w-7 max-md:w-9',
                danger ? 'hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-foreground/[0.08] hover:text-foreground'
            )}
            onClick={onClick}
        >
            {children}
            {named && label}
        </button>
    )
}

/** A part of the output that stays folded until asked for. */
function OutputDisclosure({ icon: Icon, label, open, onToggle, children }: {
    icon: LucideIcon
    label: string
    open: boolean
    onToggle: () => void
    children: ReactNode
}) {
    return (
        <div className="overflow-hidden rounded-lg border">
            <button
                type="button"
                aria-expanded={open}
                className="flex h-9 w-full items-center gap-2 px-3 text-left text-[13px] font-medium outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 max-md:h-11"
                onClick={onToggle}
            >
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <ChevronRight className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
            </button>
            {open && <div className="border-t px-3 py-2.5">{children}</div>}
        </div>
    )
}

function ContinuationStructuredOutput({
    content,
    planning,
    reasoning,
    generating,
    onContentChange,
    onPlanningChange,
}: {
    content: string
    planning: string
    reasoning: string
    generating: boolean
    onContentChange: (value: string) => void
    onPlanningChange: (value: string) => void
}) {
    const tContinuation = useTranslations('editor.continuation')
    const { planningStyle, reasoningStyle, contentStyle } = useWriteFormatStore()
    const [expandedPlanningFor, setExpandedPlanningFor] = useState<string | null>(null)
    const [reasoningExpanded, setReasoningExpanded] = useState(false)

    const hasContent = content.trim().length > 0
    const hasPlanning = planning.trim().length > 0
    const hasReasoning = reasoning.trim().length > 0
    const planningExpanded = expandedPlanningFor === planning

    return (
        <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[13px] font-medium">
                <FileText className="h-4 w-4 text-muted-foreground" />
                <span>{tContinuation('modelOutput')}</span>
                {generating && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            </div>

            {!hasContent && !hasPlanning && !hasReasoning ? (
                <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                    {generating ? tContinuation('resultWaiting') : tContinuation('resultEmpty')}
                </div>
            ) : null}

            {hasReasoning && (
                <OutputDisclosure
                    icon={Brain}
                    label={tContinuation('reasoning')}
                    open={reasoningExpanded}
                    onToggle={() => setReasoningExpanded((current) => !current)}
                >
                    <div
                        className={cn(
                            'whitespace-pre-wrap text-sm leading-6 text-muted-foreground',
                            getDecoratedBlockClass(reasoningStyle, 'reasoning')
                        )}
                    >
                        {reasoning}
                    </div>
                </OutputDisclosure>
            )}

            {hasPlanning && (
                <OutputDisclosure
                    icon={ScrollText}
                    label={tContinuation('planning')}
                    open={planningExpanded}
                    onToggle={() => setExpandedPlanningFor((current) => (current === planning ? null : planning))}
                >
                    <div className={getDecoratedBlockClass(planningStyle, 'planning')}>
                        <AutoResizeTextarea
                            value={planning}
                            onChange={(event) => onPlanningChange(event.target.value)}
                            className={cn('min-h-12 leading-6', BARE_TEXTAREA)}
                        />
                    </div>
                </OutputDisclosure>
            )}

            {hasContent && (
                <div
                    className={cn(
                        'rounded-lg border px-3.5 pb-3 pt-2.5 transition-[background-color,border-color,box-shadow] focus-within:ring-2 focus-within:ring-ss-accent/15',
                        // The card keeps its own border and tint while it is edited; the plain block clears to the page.
                        contentStyle === 'card'
                            ? WRITE_AI_OUTPUT_CARD_CLASS.content
                            : 'border-transparent bg-foreground/[0.035] focus-within:border-ss-accent-border focus-within:bg-transparent'
                    )}
                >
                    <div className="mb-1 text-[11px] font-semibold text-muted-foreground">{tContinuation('content')}</div>
                    <AutoResizeTextarea
                        value={content}
                        onChange={(event) => onContentChange(event.target.value)}
                        className={cn('min-h-[160px] text-[15px] leading-7 md:text-[15px]', BARE_TEXTAREA)}
                    />
                </div>
            )}
        </div>
    )
}

export function ContinuationPanel({
    novelId,
    chapterId,
    chapterTitle,
    panelId,
    content,
    chapters: storedChapters,
    ensureComponentPrompts,
    termMentionMatcher = null,
    termEntries,
    onApplyContinuation,
    onOpenRightSidebar,
    onClose,
}: {
    novelId?: string
    chapterId: string
    chapterTitle?: string
    panelId?: string
    /** The chapter's prose as the editor holds it now, unsaved edits included. */
    content: string
    /** The novel's chapters as the writing page holds them: what the prompt reads of the manuscript. */
    chapters: Chapter[]
    ensureComponentPrompts: () => Promise<Prompt[]>
    termMentionMatcher?: TermMentionMatcher | null
    termEntries: TermEntry[]
    onApplyContinuation: (continuation: string) => void
    onOpenRightSidebar?: () => void
    onClose: () => void
}) {
    const [agentSessionId, setAgentSessionId] = useState<string | null>(null)
    const [lockedSnapshot, setLockedSnapshot] = useState<ContinuationPromptSnapshot | null>(null)
    const [draftLoaded, setDraftLoaded] = useState(!panelId || !novelId)
    const snapshotRef = useRef<ContinuationPromptSnapshot | null>(null)
    const savedSnapshotRef = useRef<string | null>(null)
    const discardingRef = useRef(false)
    const tCommon = useTranslations('common')
    const tPrompts = useTranslations('prompts')
    const tContinuation = useTranslations('editor.continuation')
    const [previewOpen, setPreviewOpen] = useState(false)

    const storageKey = useMemo(
        () => `${CONTINUATION_PANEL_STORAGE_PREFIX}${chapterId}${panelId ? `.${panelId}` : ''}`,
        [chapterId, panelId]
    )
    const initialPersistedState = useMemo(() => loadPersistedContinuationPanelState(storageKey), [storageKey])

    const [collapsed, setCollapsed] = useState(() => initialPersistedState?.collapsed ?? false)
    const [draft, setDraft] = useState(() => initialPersistedState?.draft ?? '')
    const [promptSelection, setPromptSelection] = useState<PromptSelection>(
        () => initialPersistedState?.promptSelection ?? { type: 'default' }
    )
    const [prompts, setPrompts] = useState<Prompt[] | null>(null)
    const [defaults, setDefaults] = useState<Partial<Record<'chapter_continuation', PromptDefaultSelection>> | null>(null)
    const [models, setModels] = useState<ModelOption[] | null>(null)
    const [componentPrompts, setComponentPrompts] = useState<Prompt[] | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [runError, setRunError] = useState<string | null>(null)
    const [generating, setGenerating] = useState(false)
    const [selectedModelKey, setSelectedModelKey] = useState(() => initialPersistedState?.selectedModelKey ?? '')
    const [outputPromptId, setOutputPromptId] = useState<string | null>(() => initialPersistedState?.outputPromptId ?? null)
    const [resultText, setResultText] = useState('')
    const [reasoningText, setReasoningText] = useState('')
    const [contentDraft, setContentDraft] = useState('')
    const [planningDraft, setPlanningDraft] = useState('')
    const [mentionPreview, setMentionPreview] = useState<{ termId: string; anchorEl: HTMLElement } | null>(null)
    const generateAbortRef = useRef<AbortController | null>(null)
    const lastSyncedOutputTextRef = useRef('')
    const [sending, setSending] = useState(false)
    const [sendError, setSendError] = useState<string | null>(null)
    const isLocked = !draftLoaded || sending || Boolean(agentSessionId)

    useEffect(() => {
        safeSetLocalStorage(
            storageKey,
            JSON.stringify({
                collapsed,
                draft,
                promptSelection,
                outputPromptId: outputPromptId ?? undefined,
                selectedModelKey,
            } satisfies PersistedContinuationPanelState)
        )
    }, [collapsed, draft, outputPromptId, promptSelection, selectedModelKey, storageKey])

    useEffect(() => {
        return () => {
            generateAbortRef.current?.abort()
        }
    }, [])

    const loadPanelData = useCallback(
        async (options?: { force?: boolean }) => {
            if (options?.force) invalidateContinuationMenuDataCache()
            setLoadError(null)
            try {
                const [menuData, components] = await Promise.all([
                    loadContinuationMenuData(),
                    options?.force
                        ? promptApi.list({ category: 'component' }).then((result) => result.prompts ?? []).catch(() => [] as Prompt[])
                        : ensureComponentPrompts().catch(() => [] as Prompt[]),
                ])

                setPrompts(menuData.prompts)
                setDefaults(menuData.defaults)
                setModels(menuData.models)
                setComponentPrompts(components)
            } catch (error) {
                console.error('Failed to load continuation panel data:', error)
                setLoadError(error instanceof Error ? error.message : String(error))
                setPrompts([])
                setDefaults({})
                setModels([])
                setComponentPrompts([])
            }
        },
        [ensureComponentPrompts]
    )

    useEffect(() => {
        let cancelled = false

        const loadIfActive = async (options?: { force?: boolean }) => {
            if (cancelled) return
            await loadPanelData(options)
        }

        void loadIfActive()

        const handlePromptsChanged = () => {
            if (cancelled) return
            void loadIfActive({ force: true })
        }

        window.addEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
        window.addEventListener(MODELS_CHANGED_EVENT, handlePromptsChanged)

        return () => {
            cancelled = true
            window.removeEventListener(PROMPTS_CHANGED_EVENT, handlePromptsChanged)
            window.removeEventListener(MODELS_CHANGED_EVENT, handlePromptsChanged)
        }
    }, [loadPanelData])

    // Read as the page holds them at each render, so what the prompt is built from (this chapter's
    // summary, labels and terms, and the chapters around it) is never older than the manuscript shown.
    const chapters = useMemo(
        () => withCurrentChapterContent(storedChapters, chapterId, content),
        [chapterId, content, storedChapters]
    )

    const termEntriesById = useMemo(() => new Map(termEntries.map((entry) => [entry.id, entry])), [termEntries])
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

    const defaultSelection = (defaults?.chapter_continuation ?? null) as PromptDefaultSelection | null
    const defaultPrompt =
        defaultSelection?.promptId && Array.isArray(prompts)
            ? prompts.find((prompt) => prompt.id === defaultSelection.promptId) ?? null
            : null

    const selectedPrompt = useMemo(() => {
        if (!Array.isArray(prompts) || prompts.length === 0) return null
        if (promptSelection.type === 'default') {
            return defaultPrompt ?? prompts[0] ?? null
        }
        return prompts.find((prompt) => prompt.id === promptSelection.promptId) ?? defaultPrompt ?? prompts[0] ?? null
    }, [defaultPrompt, promptSelection, prompts])

    const isUsingDefaultPrompt = promptSelection.type === 'default' && !!defaultPrompt
    const otherPrompts = useMemo(() => {
        if (!Array.isArray(prompts)) return []
        const excludedIds = new Set<string>()
        if (defaultSelection?.promptId) excludedIds.add(defaultSelection.promptId)
        if (promptSelection.type === 'prompt') excludedIds.add(promptSelection.promptId)
        return prompts.filter((prompt) => !excludedIds.has(prompt.id))
    }, [defaultSelection?.promptId, promptSelection, prompts])

    const promptName = lockedSnapshot?.promptName ?? selectedPrompt?.name ?? ''
    // Once handed to Agent the panel shows the snapshot's models; the first is the one picked then.
    const promptModels = useMemo(() => lockedSnapshot
        ? resolveModelRefs(lockedSnapshot.modelRefs, models ?? [])
        : getPromptModels(selectedPrompt, models), [lockedSnapshot, models, selectedPrompt])
    const selectedModel = useMemo(
        () => lockedSnapshot
            ? promptModels[0] ?? null
            : promptModels.find((model) => model.key === selectedModelKey) ?? promptModels[0] ?? null,
        [lockedSnapshot, promptModels, selectedModelKey]
    )

    useEffect(() => {
        if (!selectedPrompt || lockedSnapshot) return
        if (promptModels.some((model) => model.key === selectedModelKey)) return
        setSelectedModelKey(promptModels[0]?.key ?? '')
    }, [lockedSnapshot, promptModels, selectedModelKey, selectedPrompt])

    const previewStateStorageKey = useMemo(
        () => (selectedPrompt ? `${storageKey}.preview.${selectedPrompt.id}` : null),
        [selectedPrompt, storageKey]
    )
    const lockedPreviewState = useMemo(() => {
        if (!lockedSnapshot) return undefined
        const state: PersistedInputsEditorPreviewState = {
            customPreviewStateByInputId: {}, contentSelectionPreviewStateByInputId: {}, checkboxPreviewCheckedByInputId: {},
            previewChapterIdOverride: chapterId,
        }
        for (const input of lockedSnapshot.inputDefinitions) {
            const value = lockedSnapshot.inputValues[input.name]
            if (value?.kind === 'custom') state.customPreviewStateByInputId![input.id] = value
            else if (value?.kind === 'content_selection') state.contentSelectionPreviewStateByInputId![input.id] = value
            else if (value?.kind === 'checkbox') state.checkboxPreviewCheckedByInputId![input.id] = value.checked
        }
        return state
    }, [chapterId, lockedSnapshot])
    const instructionText = lockedSnapshot?.instruction ?? draft.trim()
    const model = useInputsEditorModel({
        inputDefinitions: lockedSnapshot?.inputDefinitions ?? selectedPrompt?.inputs ?? [],
        disabled: generating || isLocked,
        onInputDefinitionsChange: () => undefined,
        messages: lockedSnapshot ? [] : selectedPrompt?.messages ?? [],
        promptId: selectedPrompt?.id,
        promptCategory: String(selectedPrompt?.category ?? 'chapter_continuation'),
        allPrompts: componentPrompts ?? undefined,
        novelId,
        chapters,
        continuationPanelId: panelId ?? null,
        previewStateStorageKey: lockedSnapshot ? null : previewStateStorageKey,
        persistedPreviewState: lockedPreviewState,
        instructionText,
    })

    // Depend on the stable `setPreviewChapterId` callback, NOT the whole `model` object.
    // `useInputsEditorModel` returns a fresh object literal every render, so `[model, ...]`
    // re-runs this effect on every render — and because the effect itself calls setState,
    // that turns into a setState→render→setState feedback loop ("Maximum update depth exceeded").
    const { setPreviewChapterId } = model
    useEffect(() => {
        setPreviewChapterId(chapterId)
    }, [setPreviewChapterId, chapterId])

    // A message that renders to nothing is not sent; the server's compose drops it the same way.
    const renderedMessages = useMemo(
        () =>
            model.renderedMessages
                .map((message) => ({ role: message.role, content: message.content }))
                .filter((message) => message.content),
        [model.renderedMessages]
    )

    // What the preview shows: the prompt as it renders now or, once handed to Agent, as it was sent.
    // A message that renders to nothing stays in it, marked as not sent.
    const previewModel = useMemo(() => {
        if (!lockedSnapshot) return model
        return {
            ...model,
            renderedMessages: lockedSnapshot.messages.map((message, index) => ({ ...message, id: `snapshot-${index}` })),
            renderedErrors: [],
            renderedWarnings: [],
            missingRequiredInputNames: lockedSnapshot.missingInputs,
            renderedTermEntries: lockedSnapshot.termIds.flatMap((id) => termEntriesById.get(id) ?? []),
        }
    }, [lockedSnapshot, model, termEntriesById])

    const previewTitle = useMemo(
        () => promptName.trim() || tPrompts('categories.chapterContinuation'),
        [promptName, tPrompts]
    )

    useEffect(() => {
        if (resultText === lastSyncedOutputTextRef.current) return
        lastSyncedOutputTextRef.current = resultText
        const parsed = parseStructuredContinuationOutput(resultText)
        const nextPlanning = parsed.planning
        const nextContent = parsed.content || (!parsed.planning ? parsed.rawText : '')
        setPlanningDraft(nextPlanning)
        setContentDraft(nextContent)
    }, [resultText])

    // The continuation draft (content/planning) is shared with any linked Agent session, so it
    // lives in the DB rather than localStorage, and the reasoning of the run that wrote it is kept
    // with it so a reload shows the same output. Track the last value seen from/written to the DB
    // to avoid a save↔load echo.
    const lastDbDraftRef = useRef<{ content: string; planning: string; reasoning: string } | null>(null)
    const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const buildSnapshot = useCallback((): ContinuationPromptSnapshot => ({
        promptId: selectedPrompt?.id ?? '', promptName: selectedPrompt?.name ?? '', instruction: instructionText,
        inputs: continuationInputsFromValues(model.previewInputs, model.inputValues),
        inputDefinitions: model.previewInputs, inputValues: model.inputValues,
        termIds: model.renderedTermEntries.map((entry) => entry.id), messages: renderedMessages,
        modelRefs: selectedModel
            ? [
                { connectionId: selectedModel.connectionId, modelId: selectedModel.modelId },
                ...(selectedPrompt?.modelRefs ?? []).filter((ref) => !sameModelRef(ref, selectedModel)),
            ]
            : selectedPrompt?.modelRefs ?? [],
        missingInputs: model.missingRequiredInputNames,
    }), [selectedPrompt, instructionText, model.inputValues, model.previewInputs, model.renderedTermEntries, renderedMessages, selectedModel, model.missingRequiredInputNames])

    useEffect(() => {
        if (!panelId || !novelId) return
        let cancelled = false
        continuationDraftApi
            .get(panelId)
            .then((res) => {
                if (cancelled) return
                setDraftLoaded(true)
                if (res.draft) {
                    setAgentSessionId(res.draft.agentSessionId)
                    savedSnapshotRef.current = res.draft.promptSnapshotJson
                    snapshotRef.current = res.draft.promptSnapshotJson ? JSON.parse(res.draft.promptSnapshotJson) : null
                    setLockedSnapshot(res.draft.agentSessionId ? snapshotRef.current : null)
                    lastDbDraftRef.current = { content: res.draft.content, planning: res.draft.planning, reasoning: res.draft.reasoning }
                    setContentDraft(res.draft.content)
                    setPlanningDraft(res.draft.planning)
                    setReasoningText(res.draft.reasoning)
                    lastSyncedOutputTextRef.current = res.draft.content
                }
            })
            .catch((error) => { setRunError(String(error)) })
        return () => {
            cancelled = true
        }
    }, [panelId, novelId])

    const saveDraft = useCallback(async () => {
        if (!panelId || !novelId || !draftLoaded || discardingRef.current) return
        const snapshotJson = JSON.stringify(snapshotRef.current ?? buildSnapshot())
        const last = lastDbDraftRef.current
        if (last?.content === contentDraft && last.planning === planningDraft && last.reasoning === reasoningText && savedSnapshotRef.current === snapshotJson) return
        if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current)
        await continuationDraftApi.save(panelId, {
            novelId, chapterId, content: contentDraft, planning: planningDraft, reasoning: reasoningText, updatedBy: 'user',
            ...(!agentSessionId ? { promptSnapshotJson: snapshotJson } : {}),
        })
        savedSnapshotRef.current = snapshotJson
        lastDbDraftRef.current = { content: contentDraft, planning: planningDraft, reasoning: reasoningText }
    }, [panelId, novelId, chapterId, contentDraft, planningDraft, reasoningText, buildSnapshot, agentSessionId, draftLoaded])
    const saveDraftRef = useRef(saveDraft)
    saveDraftRef.current = saveDraft
    useEffect(() => {
        if (!panelId) return
        return registerContinuationPanelSave(panelId, () => saveDraftRef.current())
    }, [panelId])
    useEffect(() => {
        if (!draftLoaded) return
        const last = lastDbDraftRef.current
        if (last?.content === contentDraft && last.planning === planningDraft && last.reasoning === reasoningText) return
        if (!last && !contentDraft.trim() && !planningDraft.trim() && !reasoningText.trim()) return
        draftSaveTimerRef.current = setTimeout(() => {
            void saveDraftRef.current().catch((error) => setRunError(String(error)))
        }, 800)
        return () => { if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current) }
    }, [contentDraft, planningDraft, reasoningText, draftLoaded])
    useEffect(() => () => { void saveDraftRef.current().catch(console.error) }, [])

    // Pull Agent's draft writes into the panel. A value differing from what we last saw in the DB
    // is an external (Agent) change, so we apply it.
    const applyExternalDraft = useCallback(async () => {
        if (!panelId) return
        try {
            const res = await continuationDraftApi.get(panelId)
            if (!res.draft) return
            setAgentSessionId(res.draft.agentSessionId)
            if (!res.draft.agentSessionId) setLockedSnapshot(null)
            const last = lastDbDraftRef.current
            if (!last || res.draft.content !== last.content || res.draft.planning !== last.planning || res.draft.reasoning !== last.reasoning) {
                lastDbDraftRef.current = { content: res.draft.content, planning: res.draft.planning, reasoning: res.draft.reasoning }
                setContentDraft(res.draft.content)
                setPlanningDraft(res.draft.planning)
                setReasoningText(res.draft.reasoning)
                lastSyncedOutputTextRef.current = res.draft.content
            }
        } catch {
            // Ignore transient failures.
        }
    }, [panelId])

    // Agent writes the draft inside a session turn (via set_continuation_draft), so the turn
    // finishing is the signal to refresh — no polling. We watch the linked session's run state
    // and refetch once whenever it flips (the flip to idle delivers the result). When the session
    // sits idle there is nothing to fetch, so the panel makes no background requests.
    const sessionRunning = useEditorAgentStore((state) => {
        if (!agentSessionId || !novelId) return false
        const sessions = state.sessionsByNovel[novelId]?.sessions
        return sessions?.find((session) => session.id === agentSessionId)?.status === 'running'
    })

    const linkedSessionExists = useEditorAgentStore((state) => Boolean(state.sessionsByNovel[novelId ?? '']?.sessions.some((session) => session.id === agentSessionId)))
    useEffect(() => {
        if (!agentSessionId) return
        void applyExternalDraft()
    }, [agentSessionId, sessionRunning, linkedSessionExists, applyExternalDraft])

    const ready = !!selectedPrompt && models !== null && componentPrompts !== null && Boolean(selectedModel)
    const promptDisabledReason = getPromptRunDisabledReason(selectedPrompt, models)
    const missingRequired = previewModel.missingRequiredInputNames.length > 0
    // A template with errors renders nothing, so neither running it nor handing it to Agent is offered.
    const templateErrors = previewModel.renderedErrors
    const canGenerate =
        ready &&
        !generating &&
        !isLocked &&
        templateErrors.length === 0 &&
        !missingRequired &&
        !promptDisabledReason &&
        Boolean(selectedModel) &&
        renderedMessages.length > 0
    const showTerminateButton = generating || generateAbortRef.current !== null || Boolean(resultText.trim()) || Boolean(reasoningText.trim())
    const showWriteActions = !generating && Boolean(contentDraft.trim())
    const runHint = lockedSnapshot ? '' : templateErrors.length > 0
        ? tPrompts('templateIssues.blockedHint', {
              count: templateErrors.length,
              first: formatPromptTemplateIssue(templateErrors[0], tPrompts),
          })
        : missingRequired
        ? tPrompts('advanced.preview.missingRequiredBadge', {
              names: previewModel.missingRequiredInputNames.join(', '),
          })
        : promptDisabledReason
          ? tContinuation(`disabledReasons.${promptDisabledReason}`)
          : ''

    const handleGenerate = useCallback(async () => {
        if (!canGenerate || !selectedPrompt || !selectedModel) return

        generateAbortRef.current?.abort()
        const controller = new AbortController()
        generateAbortRef.current = controller

        snapshotRef.current = buildSnapshot()
        setGenerating(true)
        setRunError(null)
        setOutputPromptId(selectedPrompt.id)
        setResultText('')
        setReasoningText('')
        setContentDraft('')
        setPlanningDraft('')
        lastSyncedOutputTextRef.current = ''

        try {
            const result = await runModel({
                model: selectedModel,
                sessionId: `continuation:${chapterId}:${panelId ?? 'panel'}`,
                messages: renderedMessages,
                signal: controller.signal,
                onTextDelta: (delta) => {
                    setResultText((current) => `${current}${delta}`)
                },
                onReasoningDelta: (delta) => {
                    setReasoningText((current) => `${current}${delta}`)
                },
            })

            if (controller.signal.aborted || generateAbortRef.current !== controller) return
            setResultText(result.text ?? '')
            setReasoningText(result.reasoningText ?? '')
        } catch (error) {
            if (!isAbortError(error)) {
                console.error('Failed to run continuation prompt:', error)
                setRunError(error instanceof Error ? error.message : String(error))
            }
        } finally {
            if (generateAbortRef.current === controller) {
                generateAbortRef.current = null
            }
            setGenerating(false)
        }
    }, [canGenerate, renderedMessages, selectedModel, selectedPrompt, buildSnapshot, chapterId, panelId])

    const handleTerminate = useCallback(() => {
        generateAbortRef.current?.abort()
        generateAbortRef.current = null
        setGenerating(false)
        setRunError(null)
        setResultText('')
        setReasoningText('')
        setContentDraft('')
        setPlanningDraft('')
        setOutputPromptId(null)
        lastSyncedOutputTextRef.current = ''
    }, [])

    // Discard the panel only after its shared draft and paired Agent session are safely removed.
    const closeAndCleanup = useCallback(() => {
        discardingRef.current = true
        if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current)
        generateAbortRef.current?.abort()
        if (!panelId) {
            onClose()
            return
        }
        void continuationDraftApi
            .delete(panelId)
            .then((result) => {
                if (result.deletedAgentSessionId) {
                    useEditorAgentStore.getState().removeDeletedSession(novelId, result.deletedAgentSessionId, result.chapters)
                }
                onClose()
            })
            .catch((error) => {
                discardingRef.current = false
                console.error('Failed to delete continuation draft:', error)
                setRunError(error instanceof Error ? error.message : String(error))
            })
    }, [novelId, onClose, panelId])

    const handleWrite = useCallback(() => {
        if (!contentDraft.trim()) return
        onApplyContinuation(contentDraft)
    }, [contentDraft, onApplyContinuation])

    const handleWriteAndClose = useCallback(() => {
        if (!contentDraft.trim()) return
        onApplyContinuation(contentDraft)
        closeAndCleanup()
    }, [closeAndCleanup, contentDraft, onApplyContinuation])

    const continuationLabel = useMemo(() => {
        const chapterPart = chapterTitle?.trim() || tPrompts('categories.chapterContinuation')
        return `${chapterPart} · ${tPrompts('categories.chapterContinuation')}`
    }, [chapterTitle, tPrompts])

    const handleSendToAgent = useCallback(async () => {
        if (!panelId || !novelId || !selectedPrompt || isLocked || generating || templateErrors.length > 0) return
        setSending(true)
        setSendError(null)
        try {
            snapshotRef.current = buildSnapshot()
            await saveDraft()
            const sessionId = await useEditorAgentStore.getState().createContinuationSession(novelId, {
                panelId, title: continuationLabel,
            })
            if (sessionId) {
                setAgentSessionId(sessionId)
                setLockedSnapshot(snapshotRef.current)
                useEditorAgentStore.getState().selectSession(novelId, sessionId)
                onOpenRightSidebar?.()
                useInfoPanelStore.getState().setActiveTab('agent')
            }
        } catch (error) {
            setSendError(error instanceof Error ? error.message : String(error))
        } finally { setSending(false) }
    }, [panelId, novelId, selectedPrompt, isLocked, generating, templateErrors.length, buildSnapshot, saveDraft, continuationLabel, onOpenRightSidebar])

    const handleOpenSession = useCallback(() => {
        if (!agentSessionId) return
        onOpenRightSidebar?.()
        useInfoPanelStore.getState().setActiveTab('agent')
        useEditorAgentStore.getState().selectSession(novelId, agentSessionId)
    }, [agentSessionId, novelId, onOpenRightSidebar])

    const instruction = lockedSnapshot?.instruction ?? draft
    const hasPrompt = Boolean(lockedSnapshot || selectedPrompt)
    const hasDraftedContent = Boolean(contentDraft.trim())
    const hasOutput = Boolean(resultText.trim() || reasoningText.trim() || generating || hasDraftedContent || planningDraft.trim())
    const errors = [loadError, runError, sendError].filter((message): message is string => Boolean(message))
    // Under the buttons: where the panel stands with Agent, or why it cannot run yet.
    const agentHint = sending
        ? tContinuation('sendingHint')
        : agentSessionId
          ? tContinuation('sentHint')
          : ''

    return (
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm transition-[border-color,box-shadow] has-[[data-continuation-instruction]:focus]:border-ss-accent-border has-[[data-continuation-instruction]:focus]:ring-2 has-[[data-continuation-instruction]:focus]:ring-ss-accent/15">
            <div className="flex h-10 items-center gap-2 pl-3.5 pr-1.5">
                <LibraryMark icon={PenLine} tone="indigo" />
                <span className="shrink-0 text-[13px] font-medium">{tPrompts('categories.chapterContinuation')}</span>
                {collapsed && instruction.trim() && (
                    <span className="min-w-0 truncate text-[13px] text-muted-foreground">{instruction.trim()}</span>
                )}
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    <PanelAction named label={tPrompts('advanced.preview.title')} disabled={!hasPrompt} onClick={() => setPreviewOpen(true)}>
                        <Eye />
                    </PanelAction>
                    <PanelAction
                        label={collapsed ? tContinuation('expandConfig') : tContinuation('collapseConfig')}
                        onClick={() => setCollapsed((prev) => !prev)}
                    >
                        {collapsed ? <ChevronDown /> : <ChevronUp />}
                    </PanelAction>
                    <PanelAction danger label={tCommon('delete')} onClick={closeAndCleanup}>
                        <Trash2 />
                    </PanelAction>
                </div>
            </div>

            {!collapsed && (
                <div className={cn(isLocked && 'opacity-70')}>
                    <TermMentionsHighlightTextarea
                        data-continuation-instruction
                        value={instruction}
                        onChange={(event) => setDraft(event.target.value)}
                        matcher={termMentionMatcher}
                        onTermMentionClick={handleTermMentionClick}
                        readOnly={isLocked}
                        placeholder={tContinuation('instructionPlaceholder')}
                        className="min-h-[76px] resize-none px-3.5 pb-3 pt-0.5 text-base leading-7 md:text-[15px]"
                        textareaClassName="block outline-none placeholder:text-muted-foreground/70"
                    />
                    {previewModel.renderedTermEntries.length > 0 && (
                        <div className="flex flex-wrap gap-1 px-3.5 pb-3">
                            {previewModel.renderedTermEntries.map((entry) => {
                                const colorId = getTermEntryColorId(entry.color)
                                const colorClasses = getTermEntryColorClasses(colorId)
                                const hasCustomColor = colorId !== 'black'

                                return (
                                    <Badge
                                        key={entry.id}
                                        variant="outline"
                                        className={cn(
                                            'gap-1 font-medium',
                                            colorClasses.subtleBg,
                                            colorClasses.subtleBorder,
                                            entry.archived && 'opacity-60'
                                        )}
                                    >
                                        <span className={cn('leading-none', hasCustomColor && colorClasses.text)}>
                                            {entry.title}
                                        </span>
                                    </Badge>
                                )
                            })}
                        </div>
                    )}

                    {hasPrompt ? (
                        model.previewInputs.length > 0 && (
                            <div className="border-t px-3.5 py-3.5">
                                <PreviewInputList model={previewModel} bare />
                            </div>
                        )
                    ) : (
                        <div className="border-t px-3.5 py-5 text-center text-sm text-muted-foreground">
                            {prompts === null ? tPrompts('status.loading') : tPrompts('library.empty')}
                        </div>
                    )}
                </div>
            )}

            <div className="space-y-2.5 border-t bg-foreground/[0.02] px-3.5 py-3">
                {errors.map((message) => (
                    <div key={message} className="break-words rounded-md bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive">
                        {message}
                    </div>
                ))}

                <div className="flex flex-wrap items-center gap-2">
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                disabled={generating || isLocked}
                                className={cn(
                                    'inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md border bg-background pl-2.5 pr-2 text-[13px] font-medium outline-none transition-colors max-md:h-10 dark:border-input dark:bg-input/30',
                                    'hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60'
                                )}
                            >
                                {isUsingDefaultPrompt ? (
                                    <Heart className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                ) : (
                                    <ScrollText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <span className="min-w-0 max-w-[16rem] truncate">{promptName.trim() || tPrompts('status.loading')}</span>
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-[18rem] max-w-[min(26rem,calc(100vw-2rem))]">
                            <DropdownMenuItem
                                disabled={!defaultPrompt}
                                className="items-start gap-2 py-2"
                                onSelect={() => setPromptSelection({ type: 'default' })}
                            >
                                <Heart className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <span className="truncate">{tContinuation('useDefaultPrompt')}</span>
                                    <span className="truncate text-xs text-muted-foreground">
                                        {defaultPrompt?.name?.trim() || tPrompts('defaults.none')}
                                    </span>
                                </span>
                                {isUsingDefaultPrompt && <Check className="mt-0.5 h-4 w-4 shrink-0 text-ss-accent-text" />}
                            </DropdownMenuItem>

                            <DropdownMenuSeparator />

                            {prompts === null ? (
                                <DropdownMenuItem disabled>{tPrompts('status.loading')}</DropdownMenuItem>
                            ) : (
                                <>
                                    {promptSelection.type === 'prompt' && selectedPrompt && (
                                        <DropdownMenuItem
                                            key={`selected:${selectedPrompt.id}`}
                                            className="gap-2"
                                            onSelect={() => setPromptSelection({ type: 'prompt', promptId: selectedPrompt.id })}
                                        >
                                            <span className="min-w-0 flex-1 truncate">{selectedPrompt.name}</span>
                                            <Check className="h-4 w-4 shrink-0 text-ss-accent-text" />
                                        </DropdownMenuItem>
                                    )}

                                    {promptSelection.type === 'prompt' && selectedPrompt && otherPrompts.length > 0 && <DropdownMenuSeparator />}

                                    {otherPrompts.length === 0 ? (
                                        promptSelection.type === 'prompt' && selectedPrompt ? null : (
                                            <DropdownMenuItem disabled>{tPrompts('library.empty')}</DropdownMenuItem>
                                        )
                                    ) : (
                                        otherPrompts.map((prompt) => {
                                            const disabledReason = getPromptRunDisabledReason(prompt, models)
                                            return (
                                                <DropdownMenuItem
                                                    key={prompt.id}
                                                    className={cn('items-start gap-2', disabledReason && 'text-muted-foreground')}
                                                    onSelect={() => setPromptSelection({ type: 'prompt', promptId: prompt.id })}
                                                >
                                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                                        <span className="truncate">{prompt.name}</span>
                                                        {disabledReason && (
                                                            <span className="text-xs text-muted-foreground">
                                                                {tContinuation(`disabledReasons.${disabledReason}`)}
                                                            </span>
                                                        )}
                                                    </span>
                                                    {/* With no default set, the panel runs the first prompt of the list. */}
                                                    {prompt.id === selectedPrompt?.id && <Check className="mt-0.5 h-4 w-4 shrink-0 text-ss-accent-text" />}
                                                </DropdownMenuItem>
                                            )
                                        })
                                    )}
                                </>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>

                    {promptModels.length > 0 && (
                        <RunModelButtons
                            label={tContinuation('runModel')}
                            models={promptModels}
                            selectedKey={selectedModel?.key}
                            disabled={generating || isLocked}
                            onSelect={(model) => setSelectedModelKey(model.key)}
                        />
                    )}

                    <div className="ml-auto flex shrink-0 items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9 max-md:h-11"
                            title={agentSessionId ? undefined : tContinuation('sendHint')}
                            disabled={!draftLoaded || sending || generating || (!agentSessionId && (!selectedPrompt || templateErrors.length > 0))}
                            onClick={agentSessionId ? handleOpenSession : () => void handleSendToAgent()}
                        >
                            {sending ? <Loader2 className="animate-spin" /> : <Sparkles />}
                            {agentSessionId ? tContinuation('openSession') : tContinuation('sendToAgent')}
                        </Button>
                        {showTerminateButton && !agentSessionId && (
                            <Button type="button" variant="outline" size="sm" className="h-9 max-md:h-11" onClick={handleTerminate}>
                                {tContinuation('terminate')}
                            </Button>
                        )}
                        {/* Once there is a draft to write in, writing it is the main step and running again steps back. */}
                        <Button
                            type="button"
                            variant={hasDraftedContent ? 'outline' : 'default'}
                            size="sm"
                            className="h-9 min-w-[5.5rem] max-md:h-11"
                            disabled={!canGenerate}
                            onClick={() => void handleGenerate()}
                        >
                            {generating && <Loader2 className="animate-spin" />}
                            {hasDraftedContent ? tContinuation('retry') : tCommon('generate')}
                        </Button>
                    </div>
                </div>

                {agentHint ? (
                    <p className="text-xs leading-5 text-muted-foreground">{agentHint}</p>
                ) : runHint ? (
                    <p className="text-xs leading-5 text-ss-episodes-text">{runHint}</p>
                ) : null}
            </div>

            {hasOutput && (
                <div className="space-y-3 border-t px-3.5 py-3.5">
                    <ContinuationStructuredOutput
                        content={contentDraft}
                        planning={planningDraft}
                        reasoning={reasoningText}
                        generating={generating}
                        onContentChange={setContentDraft}
                        onPlanningChange={setPlanningDraft}
                    />
                    {showWriteActions && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" className="h-9 max-md:h-11" onClick={handleWrite}>
                                {tContinuation('write')}
                            </Button>
                            <Button type="button" size="sm" className="h-9 max-md:h-11" onClick={handleWriteAndClose}>
                                {tContinuation('writeAndClose')}
                            </Button>
                        </div>
                    )}
                </div>
            )}

            <PromptPreviewDialog open={previewOpen} onOpenChange={setPreviewOpen} title={previewTitle} model={previewModel} />
            <TermMentionPreviewPopover
                novelId={novelId}
                open={Boolean(mentionPreviewEntry && mentionPreview)}
                anchorEl={mentionPreview?.anchorEl ?? null}
                entry={mentionPreviewEntry}
                onClose={() => setMentionPreview(null)}
            />
        </div>
    )
}
