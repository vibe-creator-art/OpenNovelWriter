'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
    AlertTriangle,
    Braces,
    Check,
    ChevronDown,
    ChevronRight,
    Clipboard,
    Copy,
    FileJson,
    History as HistoryIcon,
    Link2,
    MoreVertical,
    Plus,
    ScrollText,
    Sparkles,
    Trash2,
    Upload,
    type LucideIcon,
} from 'lucide-react'
import { DndContext, closestCenter, type DragEndEvent, useSensors } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'

import type { ModelSet, Prompt } from '@/lib/api'
import type { ModelOption, ModelRef } from '@/lib/model-refs'
import type { PromptMessage } from '@/lib/prompts'
import { hasPromptTemplateErrors, type PromptLibraryIssues } from '@/lib/prompt-validation'
import { cn } from '@/lib/utils'
import { InputsEditor } from '@/components/editor/inputs-editor'
import {
    LIBRARY_CATEGORY_TONE,
    LIBRARY_MENU,
    LibraryBody,
    LibraryChip,
    LibraryDetail,
    LibraryEmptyDetail,
    LibraryHeader,
    LibraryMark,
    LibraryPresetSource,
    LibrarySaveStatus,
    LibraryTabs,
    LibraryTitleInput,
    type LibrarySaveState,
} from '@/components/editor/library/library-frame'
import { PanelEmpty } from '@/components/editor/panel-list'
import { SettingGroup, SettingSection } from '@/components/settings/settings-shell'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PromptHistoryDialog } from '@/components/editor/prompts/prompt-history-dialog'
import { PromptModelBindings } from '@/components/editor/prompts/prompt-model-bindings'
import { PromptTemplateEditor } from '@/components/editor/prompts/prompt-template-editor'
import { ComponentInputsNote, PromptTemplateIssueList } from '@/components/editor/prompts/prompt-template-issue-list'
import { SortableMessageCard } from '@/components/editor/prompts/prompt-message-card'
import {
    coerceCategory,
    type PromptDraft,
    type PromptEditorTab,
    type PromptTranslateFn,
} from '@/components/editor/prompts/middle-panel-prompts-shared'

const SECTION_ACTION = 'h-7 gap-1.5 px-2 text-xs text-muted-foreground [&_svg]:size-3.5'
const SETTING_LINE = 'flex min-h-12 items-center justify-between gap-3 px-3 py-2'
// Marks the editor a click in the template reference writes into.
const ACTIVE_EDITOR = 'border-ss-accent-border ring-2 ring-ss-accent/15'

/** Holds what a prompt cloned from a preset may not change: every control inside is switched off. */
function Locked({ locked, className, children }: { locked: boolean; className?: string; children: ReactNode }) {
    return (
        <fieldset disabled={locked} className={cn('m-0 min-w-0 border-0 p-0', className)}>
            {children}
        </fieldset>
    )
}

export function PromptEditorPanel({
    t,
    draft,
    editorTab,
    tabs,
    saveLabel,
    saveState,
    isComponent,
    templateIssues,
    includeUsages,
    categoryLabelById,
    categoryIconById,
    novelId,
    allPrompts,
    modelOptions,
    modelSets,
    modelOptionsLoading,
    modelSetsLoading,
    modelOptionsError,
    modelSetsError,
    systemMessage,
    additionalMessages,
    historyEnabled,
    historyOpen,
    historyCurrentValue,
    includeCallCopied,
    sensors,
    onSelectPrompt,
    onEditorTabChange,
    onClone,
    onDeletePrompt,
    onCopyPromptToClipboard,
    onExportPromptToJson,
    canPublishPresets,
    onOpenPublishDialog,
    readOnly,
    presetSourceRevision,
    presetNewerRevision,
    onClonePresetUpdate,
    onStartDraftNameEditing,
    onEndDraftNameEditing,
    onUpdateDraftName,
    onUpdateDraftDescription,
    onUpdateDraftNsfw,
    onUpdateDraftInputs,
    onAttachModelRefs,
    onDetachModelRefs,
    onSetPrimaryModelRef,
    onAttachModelSet,
    onDetachModelSet,
    onUpdateSystemMessage,
    onCopySystemMessage,
    onUpdateComponentMessage,
    onCopyComponentMessage,
    onCopyIncludeCall,
    onSetHistoryOpen,
    onRestoreHistory,
    onAddMessage,
    onUpdateAdditionalMessage,
    onCopyMessage,
    onDeleteAdditionalMessage,
    onDragEnd,
}: {
    t: PromptTranslateFn
    draft: PromptDraft | null
    editorTab: PromptEditorTab
    tabs: Array<{ id: PromptEditorTab; label: string; count?: number }>
    saveLabel: string
    saveState: LibrarySaveState
    isComponent: boolean
    templateIssues: PromptLibraryIssues
    includeUsages: { totalCalls: number; items: Array<{ prompt: Prompt; calls: number }> }
    categoryLabelById: Record<string, string>
    categoryIconById: Record<string, LucideIcon>
    novelId?: string
    allPrompts: Prompt[]
    modelOptions: ModelOption[] | null
    modelSets: ModelSet[]
    modelOptionsLoading: boolean
    modelSetsLoading: boolean
    modelOptionsError: string | null
    modelSetsError: string | null
    systemMessage: PromptMessage | null
    additionalMessages: PromptMessage[]
    historyEnabled: boolean
    historyOpen: boolean
    historyCurrentValue: string
    includeCallCopied: boolean
    sensors: ReturnType<typeof useSensors>
    /** Resolves to whether the prompt opened: one that cannot be saved stays open. */
    onSelectPrompt: (id: string) => Promise<boolean>
    onEditorTabChange: (tab: PromptEditorTab) => void
    onClone: () => void | Promise<void>
    onDeletePrompt: () => void | Promise<void>
    onCopyPromptToClipboard: () => void | Promise<void>
    onExportPromptToJson: () => void | Promise<void>
    canPublishPresets: boolean
    onOpenPublishDialog: (mode: 'create' | 'overwrite') => void | Promise<void>
    readOnly: boolean
    presetSourceRevision: number | null
    /** The official preset's revision when it is ahead of the one this prompt was cloned from. */
    presetNewerRevision: number | null
    onClonePresetUpdate: () => void | Promise<void>
    onStartDraftNameEditing: () => void
    onEndDraftNameEditing: () => void
    onUpdateDraftName: (value: string) => void
    onUpdateDraftDescription: (value: string) => void
    onUpdateDraftNsfw: (isNsfw: boolean) => void
    onUpdateDraftAgentCallMode: (agentCallMode: Prompt['agentCallMode']) => void
    onUpdateDraftInputs: (inputs: Prompt['inputs']) => void
    onAttachModelRefs: (refs: ModelRef[]) => void
    onDetachModelRefs: (refs: ModelRef[]) => void
    onSetPrimaryModelRef: (ref: ModelRef) => void
    onAttachModelSet: (setId: string) => void
    onDetachModelSet: (setId: string) => void
    onUpdateSystemMessage: (content: string) => void
    onCopySystemMessage: () => void | Promise<void>
    onUpdateComponentMessage: (content: string) => void
    onCopyComponentMessage: () => void | Promise<void>
    onCopyIncludeCall: () => void | Promise<void>
    onSetHistoryOpen: (open: boolean) => void
    onRestoreHistory: (value: string) => void
    onAddMessage: () => void
    onUpdateAdditionalMessage: (messageId: string, updates: Partial<Pick<PromptMessage, 'role' | 'content'>>) => void
    onCopyMessage: (messageId: string) => void | Promise<void>
    onDeleteAdditionalMessage: (messageId: string) => void
    onDragEnd: (event: DragEndEvent) => void
}) {
    const [activeEditorId, setActiveEditorId] = useState<string | null>(null)
    const [insertion, setInsertion] = useState<{ targetId: string; text: string } | null>(null)
    const [templateReferenceExpanded, setTemplateReferenceExpanded] = useState(false)
    const hasRestoredTemplateReferenceRef = useRef(false)
    const fallbackTargetId = isComponent ? 'component' : 'system'
    const validEditorIds = useMemo(() => {
        const ids = new Set<string>([fallbackTargetId])
        for (const message of additionalMessages) ids.add(message.id)
        return ids
    }, [additionalMessages, fallbackTargetId])
    const activeEditorIdCandidate = activeEditorId && validEditorIds.has(activeEditorId) ? activeEditorId : null
    const resolvedActiveEditorId = activeEditorIdCandidate ?? fallbackTargetId
    const templateReferenceStorageKey = useMemo(
        () => `editor_prompt_template_reference_expanded_${draft?.id ?? draft?.category ?? 'global'}`,
        [draft?.category, draft?.id]
    )

    useEffect(() => {
        if (typeof window === 'undefined') return
        hasRestoredTemplateReferenceRef.current = false
        try {
            const raw = window.localStorage.getItem(templateReferenceStorageKey)
            if (raw != null) setTemplateReferenceExpanded(raw === 'true')
        } catch {
            // Ignore invalid persisted state.
        } finally {
            hasRestoredTemplateReferenceRef.current = true
        }
    }, [templateReferenceStorageKey])

    useEffect(() => {
        if (typeof window === 'undefined') return
        if (!hasRestoredTemplateReferenceRef.current) return
        window.localStorage.setItem(templateReferenceStorageKey, String(templateReferenceExpanded))
    }, [templateReferenceExpanded, templateReferenceStorageKey])

    /**
     * What the editor of a message is to put in. Taken back once that is done: the next editor in its
     * place, after a look at another tab or in another prompt, would put it in again.
     */
    const insertionFor = (targetId: string) => ({
        insertText: insertion?.targetId === targetId ? insertion.text : null,
        onInserted: () => setInsertion(null),
    })

    const templateReferenceItems = [
        { key: '{{ novel.language }}', description: t('editor.templateReference.novelLanguage') },
        { key: '{{ novel.storySoFar }}', description: t('editor.templateReference.novelStorySoFar') },
        { key: '{{ novel.fullSummary }}', description: t('editor.templateReference.novelFullSummary') },
        { key: '{{ chapter.textBefore }}', description: t('editor.templateReference.chapterTextBefore') },
        { key: '{{ chapter.textAfter }}', description: t('editor.templateReference.chapterTextAfter') },
        { key: '{{ chapter.outline }}', description: t('editor.templateReference.chapterOutline') },
        { key: '{{ act.outline }}', description: t('editor.templateReference.actOutline') },
        { key: '{{ instruction }}', description: t('editor.templateReference.instruction') },
        { key: '{{ inputs.目标字数 }}', description: t('editor.templateReference.inputText') },
        { key: '{% if inputs.启用planning %}…{% endif %}', description: t('editor.templateReference.inputCheckbox') },
        { key: '{{ inputs.额外信息.all }}', description: t('editor.templateReference.contentAll') },
        { key: '{{ inputs.额外信息.manuscript }}', description: t('editor.templateReference.contentManuscript') },
        { key: '{{ inputs.额外信息.snippets }}', description: t('editor.templateReference.contentSnippets') },
        { key: '{{ inputs.额外信息.actOutlines }}', description: t('editor.templateReference.contentActOutlines') },
        { key: '{{ inputs.额外信息.chapterOutlines }}', description: t('editor.templateReference.contentChapterOutlines') },
        { key: '{{ terms(instruction, inputs.额外信息, chapter.outline) }}', description: t('editor.templateReference.terms') },
        { key: '{% if chapter.textAfter %}…{% elif act.outline %}…{% else %}…{% endif %}', description: t('editor.templateReference.condition') },
        { key: '{{ chapter.outline or "暂无细纲" }}', description: t('editor.templateReference.fallback') },
        { key: '{% set style = "冷峻克制" %}', description: t('editor.templateReference.setVariable') },
        { key: '{% set rules %}…{% endset %}', description: t('editor.templateReference.setCapture') },
        { key: '{% include "组件名" %}', description: t('editor.templateReference.includeComponent') },
        { key: '{% from "组件名" import 变量名 %}', description: t('editor.templateReference.fromImport') },
        { key: '{{ ["甲", "乙", "丙"] | random }}', description: t('editor.templateReference.filters') },
        { key: '{{ range(1, 7) | random }}', description: t('editor.templateReference.range') },
        { key: '{# 注释 #}', description: t('editor.templateReference.comment') },
        { key: '{% raw %}…{% endraw %}', description: t('editor.templateReference.raw') },
    ]
    const handleNavigateToPromptAdvanced = async ({ promptId, inputId }: { promptId: string; inputId?: string }) => {
        if (!(await onSelectPrompt(promptId))) return
        window.localStorage.setItem(
            'editor_prompt_input_navigation',
            JSON.stringify({
                promptId,
                inputId: inputId?.trim() || null,
            })
        )
        onEditorTabChange('advanced')
    }

    const draftCategory = draft ? coerceCategory(String(draft.category)) : null
    const DraftCategoryIcon = draftCategory ? categoryIconById[draftCategory] : null
    const historyButton = historyEnabled && (
        <Button variant="ghost" size="sm" className={SECTION_ACTION} disabled={readOnly} onClick={() => onSetHistoryOpen(true)}>
            <HistoryIcon />
            {t('actions.history')}
        </Button>
    )

    if (!draft) {
        return (
            <LibraryDetail>
                <LibraryEmptyDetail icon={<ScrollText />} description={t('editor.emptyState')} />
            </LibraryDetail>
        )
    }

    return (
        <LibraryDetail itemId={draft.id}>
            <LibraryHeader
                width="wide"
                title={
                    <LibraryTitleInput
                        value={draft.name}
                        disabled={readOnly}
                        placeholder={t('library.untitled')}
                        aria-label={t('editor.name')}
                        onFocus={onStartDraftNameEditing}
                        onBlur={onEndDraftNameEditing}
                        onChange={(event) => onUpdateDraftName(event.target.value)}
                    />
                }
                status={
                    <>
                        {hasPromptTemplateErrors(templateIssues) && (
                            <button
                                type="button"
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive outline-none transition-colors hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-ring/50 max-md:size-10"
                                title={t('templateIssues.errorsTitle')}
                                aria-label={t('templateIssues.errorsTitle')}
                                onClick={() => onEditorTabChange('instructions')}
                            >
                                <AlertTriangle className="h-3.5 w-3.5" />
                            </button>
                        )}
                        <LibrarySaveStatus state={saveState} label={saveLabel} />
                    </>
                }
                actions={
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                title={t('actions.more')}
                                aria-label={t('actions.more')}
                            >
                                <MoreVertical className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className={LIBRARY_MENU}>
                            {canPublishPresets && (
                                <>
                                    <DropdownMenuItem onClick={() => void onOpenPublishDialog('create')}>
                                        <Upload />
                                        {t('presets.publish.createMenu')}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem onClick={() => void onOpenPublishDialog('overwrite')}>
                                        <Upload />
                                        {t('presets.publish.overwriteMenu')}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                </>
                            )}
                            <DropdownMenuItem onClick={() => void onClone()}>
                                <Copy />
                                {t('actions.clonePrompt')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void onCopyPromptToClipboard()}>
                                <Clipboard />
                                {t('actions.copyToClipboard')}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void onExportPromptToJson()}>
                                <FileJson />
                                {t('actions.exportToJson')}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onClick={() => void onDeletePrompt()}>
                                <Trash2 />
                                {t('actions.deletePrompt')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                }
                meta={
                    <>
                        {draftCategory && DraftCategoryIcon && (
                            <LibraryChip tone={LIBRARY_CATEGORY_TONE[draftCategory]}>
                                <DraftCategoryIcon />
                                {categoryLabelById[draftCategory]}
                            </LibraryChip>
                        )}
                        {draft.isNsfw && (
                            <LibraryChip className="bg-destructive/10 text-destructive">{t('badges.nsfw')}</LibraryChip>
                        )}
                        {readOnly && (
                            <LibraryPresetSource
                                label={
                                    presetSourceRevision != null
                                        ? t('editor.presetChipVersioned', { revision: presetSourceRevision.toFixed(1) })
                                        : t('editor.presetChip')
                                }
                                hint={t('editor.presetReadOnlyNotice')}
                                cloneLabel={t('editor.cloneToEdit')}
                                onClone={() => void onClone()}
                                updateLabel={
                                    presetNewerRevision != null
                                        ? t('editor.presetUpdate', { revision: presetNewerRevision.toFixed(1) })
                                        : undefined
                                }
                                onUpdate={() => void onClonePresetUpdate()}
                            />
                        )}
                    </>
                }
                tabs={<LibraryTabs tabs={tabs} value={editorTab} onChange={onEditorTabChange} />}
            />

            {/* Keyed by tab, so each one opens at its top. */}
            <LibraryBody key={editorTab} width="wide">
                {editorTab === 'general' && (
                    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
                        {/* Which models a prompt runs on is the user's own choice, not part of a preset,
                            so it stays open on a prompt that is otherwise read-only. */}
                        <PromptModelBindings
                            t={t}
                            modelRefs={draft.modelRefs}
                            modelSetIds={draft.modelSetIds}
                            modelOptions={modelOptions}
                            modelSets={modelSets}
                            modelOptionsLoading={modelOptionsLoading}
                            modelSetsLoading={modelSetsLoading}
                            modelOptionsError={modelOptionsError}
                            modelSetsError={modelSetsError}
                            onAttachModelRefs={onAttachModelRefs}
                            onDetachModelRefs={onDetachModelRefs}
                            onSetPrimaryModelRef={onSetPrimaryModelRef}
                            onAttachModelSet={onAttachModelSet}
                            onDetachModelSet={onDetachModelSet}
                        />

                        <Locked locked={readOnly}>
                            <SettingSection title={t('general.settings.title')}>
                                <SettingGroup>
                                    <div className={SETTING_LINE}>
                                        <div className="shrink-0 text-sm">{t('general.settings.moderation')}</div>
                                        <Select
                                            value={draft.isNsfw ? 'nsfw' : 'sfw'}
                                            onValueChange={(value) => onUpdateDraftNsfw(value === 'nsfw')}
                                        >
                                            <SelectTrigger size="sm" className="min-w-[9rem] max-w-full" aria-label={t('general.settings.moderation')}>
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent align="end" className={LIBRARY_MENU}>
                                                <SelectItem value="sfw">{t('general.settings.sfw')}</SelectItem>
                                                <SelectItem value="nsfw">{t('general.settings.nsfw')}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </SettingGroup>
                            </SettingSection>
                        </Locked>
                    </div>
                )}

                {editorTab === 'advanced' && (
                    <Locked locked={readOnly}>
                        <InputsEditor
                            inputDefinitions={draft.inputs ?? []}
                            disabled={false}
                            onInputDefinitionsChange={onUpdateDraftInputs}
                            messages={draft.messages}
                            promptId={draft.id}
                            promptCategory={String(draft.category)}
                            libraryIssues={templateIssues}
                            allPrompts={allPrompts}
                            novelId={novelId}
                            onNavigateToPromptAdvanced={handleNavigateToPromptAdvanced}
                        />
                    </Locked>
                )}

                {editorTab === 'usages' && (
                    includeUsages.items.length === 0 ? (
                        <PanelEmpty icon={<Link2 />} description={t('usages.empty')} />
                    ) : (
                        <div className="max-w-3xl space-y-3">
                            <p className="text-sm text-muted-foreground">{t('usages.intro')}</p>
                            <SettingGroup>
                                {includeUsages.items.map(({ prompt, calls }) => {
                                    const category = coerceCategory(String(prompt.category))
                                    const label = category ? categoryLabelById[category] ?? String(prompt.category) : String(prompt.category)
                                    const Icon = category ? categoryIconById[category] ?? Sparkles : Sparkles

                                    return (
                                        <button
                                            key={prompt.id}
                                            type="button"
                                            className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none transition-colors first:rounded-t-lg last:rounded-b-lg hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                                            onClick={() => void onSelectPrompt(prompt.id)}
                                        >
                                            <LibraryMark icon={Icon} tone={category ? LIBRARY_CATEGORY_TONE[category] : undefined} size="md" />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium">{prompt.name}</span>
                                                <span className="block truncate text-xs text-muted-foreground">{label}</span>
                                            </span>
                                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                                {t('usages.calls', { count: calls })}
                                            </span>
                                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                                        </button>
                                    )
                                })}
                            </SettingGroup>
                        </div>
                    )
                )}

                {editorTab === 'description' && (
                    <Locked locked={readOnly}>
                        <Textarea
                            value={draft.description ?? ''}
                            onChange={(event) => onUpdateDraftDescription(event.target.value)}
                            className="min-h-[240px] max-w-3xl text-sm leading-6"
                            placeholder={t('editor.descriptionPlaceholder')}
                            aria-label={t('editor.description')}
                        />
                    </Locked>
                )}

                {editorTab === 'instructions' && (
                    <div className="space-y-6">
                        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
                            {isComponent ? t('editor.componentIntro') : t('editor.multiMessageIntro')}
                        </p>

                        <div className="rounded-lg border">
                            <button
                                type="button"
                                aria-expanded={templateReferenceExpanded}
                                className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring/50 max-md:flex-wrap"
                                onClick={() => setTemplateReferenceExpanded((prev) => !prev)}
                            >
                                {templateReferenceExpanded
                                    ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                                    : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
                                <Braces className="h-4 w-4 shrink-0 text-ss-accent" />
                                <span className="shrink-0 text-sm font-medium">{t('editor.templateReference.title')}</span>
                                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground max-md:basis-full max-md:whitespace-normal max-md:leading-5">
                                    {t('editor.templateReference.intro')}
                                </span>
                            </button>

                            {templateReferenceExpanded && (
                                <Locked
                                    locked={readOnly}
                                    // Kept short, so the editor a click writes into stays in view.
                                    className="onw-editor-scrollbar grid max-h-[340px] gap-1.5 overflow-y-auto overscroll-contain border-t p-2 md:grid-cols-2 xl:grid-cols-3"
                                >
                                    <p className="col-span-full px-2.5 py-1 text-xs leading-5 text-muted-foreground">
                                        {t('editor.templateReference.whitespace')}
                                    </p>
                                    {templateReferenceItems.map((item) => (
                                        <button
                                            key={item.key}
                                            type="button"
                                            className="rounded-md px-2.5 py-2 text-left outline-none transition-colors enabled:hover:bg-ss-accent-soft focus-visible:ring-2 focus-visible:ring-ring/50"
                                            onClick={() => setInsertion({ targetId: resolvedActiveEditorId, text: item.key })}
                                        >
                                            <div className="break-all font-mono text-xs text-ss-accent-text">{item.key}</div>
                                            <div className="mt-1 text-xs leading-5 text-muted-foreground">{item.description}</div>
                                        </button>
                                    ))}
                                </Locked>
                            )}
                        </div>

                        <PromptTemplateIssueList
                            issues={templateIssues}
                            inEntries={templateIssues.inEntries}
                            component={isComponent}
                            t={t}
                        />
                        {isComponent && templateIssues.users.length === 0 && (
                            <ComponentInputsNote inputs={templateIssues.unprovidedInputs} used={false} t={t} />
                        )}

                        {isComponent ? (
                            <section className="space-y-2">
                                <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
                                    <h3 className="text-sm font-semibold">{t('editor.message')}</h3>
                                    <div className="flex items-center gap-1">
                                        {historyButton}
                                        <Button variant="ghost" size="sm" className={SECTION_ACTION} onClick={() => void onCopyComponentMessage()}>
                                            <Copy />
                                            {t('actions.copy')}
                                        </Button>
                                        <Button variant="outline" size="sm" className="ml-1 h-7 gap-1.5 px-2.5 text-xs" onClick={() => void onCopyIncludeCall()}>
                                            {includeCallCopied ? <Check className="size-3.5 text-ss-starts" /> : <Copy className="size-3.5" />}
                                            {t('actions.copyIncludeCall')}
                                        </Button>
                                    </div>
                                </div>
                                <Locked locked={readOnly}>
                                    <PromptTemplateEditor
                                        value={draft.messages[0]?.content ?? ''}
                                        onChange={onUpdateComponentMessage}
                                        className={cn('h-[630px] max-md:h-[480px]', resolvedActiveEditorId === 'component' && ACTIVE_EDITOR)}
                                        placeholder={t('editor.instructionsPlaceholder')}
                                        onEditorFocus={() => setActiveEditorId('component')}
                                        {...insertionFor('component')}
                                    />
                                </Locked>
                            </section>
                        ) : (
                            <>
                                <section className="space-y-2">
                                    <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
                                        <h3 className="text-sm font-semibold">{t('editor.systemMessage')}</h3>
                                        <div className="flex items-center gap-1">
                                            {historyButton}
                                            <Button variant="ghost" size="sm" className={SECTION_ACTION} onClick={() => void onCopySystemMessage()}>
                                                <Copy />
                                                {t('actions.copy')}
                                            </Button>
                                        </div>
                                    </div>
                                    <Locked locked={readOnly}>
                                        <PromptTemplateEditor
                                            value={systemMessage?.content ?? ''}
                                            onChange={onUpdateSystemMessage}
                                            className={cn('h-[480px]', resolvedActiveEditorId === 'system' && ACTIVE_EDITOR)}
                                            placeholder={t('editor.instructionsPlaceholder')}
                                            onEditorFocus={() => setActiveEditorId('system')}
                                            {...insertionFor('system')}
                                        />
                                    </Locked>
                                </section>

                                <Locked locked={readOnly} className="space-y-3">
                                    <div className="flex min-h-7 items-center justify-between gap-2">
                                        <h3 className="text-sm font-semibold">{t('editor.messages')}</h3>
                                        <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={onAddMessage}>
                                            <Plus className="size-3.5" />
                                            {t('actions.addMessage')}
                                        </Button>
                                    </div>

                                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                                        <SortableContext items={additionalMessages.map((message) => message.id)} strategy={verticalListSortingStrategy}>
                                            <div className="space-y-3">
                                                {additionalMessages.map((message) => (
                                                    <SortableMessageCard
                                                        key={message.id}
                                                        message={message}
                                                        active={resolvedActiveEditorId === message.id}
                                                        onRoleChange={(role) => onUpdateAdditionalMessage(message.id, { role })}
                                                        onContentChange={(content) => onUpdateAdditionalMessage(message.id, { content })}
                                                        onCopy={() => void onCopyMessage(message.id)}
                                                        onDelete={() => onDeleteAdditionalMessage(message.id)}
                                                        t={t}
                                                        onEditorFocus={() => setActiveEditorId(message.id)}
                                                        {...insertionFor(message.id)}
                                                    />
                                                ))}
                                            </div>
                                        </SortableContext>
                                    </DndContext>
                                </Locked>
                            </>
                        )}
                    </div>
                )}
            </LibraryBody>

            {historyEnabled && (
                <PromptHistoryDialog
                    open={historyOpen}
                    onOpenChange={onSetHistoryOpen}
                    currentValue={historyCurrentValue}
                    historyItems={draft.history ?? []}
                    onRestore={onRestoreHistory}
                />
            )}
        </LibraryDetail>
    )
}
