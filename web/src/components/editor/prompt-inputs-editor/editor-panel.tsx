'use client'

import { useState } from 'react'
import { DndContext, closestCenter } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import {
    AlignLeft,
    ArrowDownAZ,
    ArrowUpRight,
    BookOpen,
    BookText,
    Bookmark,
    CheckSquare,
    ClipboardList,
    FileText,
    Folder,
    LayoutGrid,
    List,
    ListChecks,
    Lock,
    MapPin,
    MoreHorizontal,
    Plus,
    Shapes,
    SlidersHorizontal,
    StickyNote,
    Tag,
    Trash2,
    UserRound,
} from 'lucide-react'

import type {
    ContentSelectionTreatAs,
    PromptContentSelectionInputDefinition,
    PromptInputDefinition,
} from '@/lib/prompt-inputs'
import {
    LibraryEmptyBox,
    LibraryNotice,
    LibrarySegment,
    type LibrarySegmentOption,
} from '@/components/editor/library/library-frame'
import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import {
    ColumnHead,
    DisplayNameEditor,
    FoldLine,
    SortableOptionRow,
    SwitchLine,
    ToggleChip,
} from '@/components/editor/prompt-inputs-editor/components'
import { CustomValueFields, OptionPicker } from '@/components/editor/prompt-inputs-editor/option-picker'
import type { CustomPreviewState } from '@/components/editor/prompt-inputs-editor/types'
import { SettingGroup, SettingSection } from '@/components/settings/settings-shell'
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type ContentOptions = PromptContentSelectionInputDefinition['contentSelection']['options']

const FIELD = 'space-y-1.5'
const FIELD_HINT = 'text-xs leading-5 text-muted-foreground'

export function EditorPanel({ model }: { model: InputsEditorModel }) {
    const {
        t, tTerms, disabled: promptDisabled, selectedInputReadOnly, selectedInputSourcePrompt, selectedInput, checkboxInput,
        contentSelectionInput, customAllowMultiple, customInput, defaultContent, defaultContentLayout, defaultDropdownLabel,
        defaultTextPlaceholder, dropdownDisplay, dropdownEnabled, dropdownOptions, dropdownSettingsOpen, handleAddOption,
        handleDefaultDropdownOptionIdsChange, handleDefaultTextChange, handleDeleteOption, handleDeleteSelectedInput, handleDragEnd, handleSetSelectedInputType,
        handleSortOptions, handleToggleDropdownAllowed, handleToggleTextAllowed, handleUpdateContentSelectionPreviewState, sensors,
        setCheckboxPreviewCheckedByInputId, setCustomPreviewStateByInputId, setEditingOptionId, textEnabled, textSettingsOpen,
        updateAllowedSettingsOpen, updateSelectedInput, usedInputIds, commitInputName, canNavigateToSelectedInputSource, handleNavigateToSelectedInputSource,
    } = model

    const disabled = promptDisabled || selectedInputReadOnly
    const [duplicateNameNoticeInputId, setDuplicateNameNoticeInputId] = useState<string | null>(null)

    if (!selectedInput) {
        return (
            <section className="min-w-0 space-y-3">
                <ColumnHead title={t('advanced.inputs.detailsTitle')} />
                <LibraryEmptyBox>{t('advanced.inputs.selectPrompt')}</LibraryEmptyBox>
            </section>
        )
    }

    const fieldId = (name: string) => `prompt-input-${name}-${selectedInput.id}`

    const commitName = (field: HTMLInputElement) => {
        const committed = commitInputName(selectedInput.id, field.value)
        if (!committed) {
            setDuplicateNameNoticeInputId(selectedInput.id)
            field.value = selectedInput.name
        } else if (duplicateNameNoticeInputId === selectedInput.id) {
            setDuplicateNameNoticeInputId(null)
        }
    }

    const handleAllowMultipleChange = (nextAllowMultiple: boolean) => {
        if (selectedInput.type === 'custom') {
            const inputId = selectedInput.id
            let nextDefault: CustomPreviewState | null = null
            updateSelectedInput((prev) => {
                if (prev.type !== 'custom') return prev
                const updatedDefault: CustomPreviewState = {
                    ...prev.custom.defaultContent,
                    dropdownOptionIds: nextAllowMultiple
                        ? prev.custom.defaultContent.dropdownOptionIds
                        : prev.custom.defaultContent.dropdownOptionIds.slice(0, 1),
                }
                nextDefault = updatedDefault
                return {
                    ...prev,
                    custom: {
                        ...prev.custom,
                        dropdown: {
                            ...prev.custom.dropdown,
                            allowMultiple: nextAllowMultiple,
                        },
                        defaultContent: updatedDefault,
                    },
                }
            })
            if (nextDefault) {
                const defaultToStore = nextDefault
                setCustomPreviewStateByInputId((prev) => ({
                    ...prev,
                    [inputId]: defaultToStore,
                }))
            }
            return
        }

        if (selectedInput.type !== 'content_selection') return
        const inputId = selectedInput.id
        updateSelectedInput((prev) => {
            if (prev.type !== 'content_selection') return prev
            return {
                ...prev,
                contentSelection: {
                    ...prev.contentSelection,
                    allowMultiple: nextAllowMultiple,
                },
            }
        })
        if (!nextAllowMultiple) {
            handleUpdateContentSelectionPreviewState(inputId, { selections: [] }, (prev) => ({
                ...prev,
                selections: prev.selections.slice(0, 1),
            }))
        }
    }

    const updateContentOptions = (update: (options: ContentOptions) => ContentOptions) =>
        updateSelectedInput((prev) => {
            if (prev.type !== 'content_selection') return prev
            return {
                ...prev,
                contentSelection: {
                    ...prev.contentSelection,
                    options: update(prev.contentSelection.options),
                },
            }
        })

    const typeOptions: LibrarySegmentOption<PromptInputDefinition['type']>[] = [
        { value: 'custom', label: t('advanced.allowedContent.customTitle'), icon: SlidersHorizontal },
        { value: 'content_selection', label: t('advanced.allowedContent.contentSelectionTitle'), icon: ListChecks },
        { value: 'checkbox', label: t('advanced.allowedContent.checkboxTitle'), icon: CheckSquare },
    ]
    const typeHint =
        selectedInput.type === 'custom'
            ? t('advanced.allowedContent.customHint')
            : selectedInput.type === 'content_selection'
                ? t('advanced.allowedContent.contentSelectionHint')
                : t('advanced.allowedContent.checkboxHint')

    const treatAsOptions: LibrarySegmentOption<ContentSelectionTreatAs>[] = [
        { value: 'full_text', label: t('advanced.contentSelection.fullText') },
        { value: 'summary', label: t('advanced.contentSelection.summary') },
    ]
    // The parts of the manuscript, each handed over as its full text or as its summary.
    const manuscriptParts = [
        { key: 'fullNovel', icon: BookOpen, label: t('advanced.contentSelection.fullNovel') },
        { key: 'act', icon: Folder, label: t('advanced.contentSelection.act') },
        { key: 'chapter', icon: FileText, label: t('advanced.contentSelection.chapter') },
    ] as const
    const termTypes = [
        { key: 'characters', icon: UserRound, label: tTerms('categories.characters') },
        { key: 'locations', icon: MapPin, label: tTerms('categories.locations') },
        { key: 'items', icon: Shapes, label: tTerms('categories.items') },
        { key: 'lore', icon: BookText, label: tTerms('categories.lore') },
        { key: 'others', icon: MoreHorizontal, label: t('advanced.contentSelection.termOtherTypes') },
    ] as const
    const labelParts = [
        { key: 'actTreatAs', label: t('advanced.contentSelection.act') },
        { key: 'chapterTreatAs', label: t('advanced.contentSelection.chapter') },
    ] as const
    const outlineParts = [
        { key: 'act', label: t('advanced.contentSelection.actOutline') },
        { key: 'chapter', label: t('advanced.contentSelection.chapterOutline') },
    ] as const

    const defaultPicker =
        customInput && customInput.custom.dropdown.enabled && dropdownOptions.length > 0 ? (
            <OptionPicker
                t={t}
                options={dropdownOptions}
                selectedIds={defaultContent.dropdownOptionIds}
                allowMultiple={customAllowMultiple}
                display={dropdownDisplay === 'menu' ? 'menu' : 'chips'}
                disabled={disabled}
                menuLabel={defaultDropdownLabel}
                onPick={handleDefaultDropdownOptionIdsChange}
                onClear={() => handleDefaultDropdownOptionIdsChange([])}
                onSelectAll={() => handleDefaultDropdownOptionIdsChange(dropdownOptions.map((option) => option.id))}
            />
        ) : null

    return (
        <section className="@container min-w-0 space-y-3">
            <ColumnHead
                title={t('advanced.inputs.detailsTitle')}
                actions={
                    <>
                        {selectedInputReadOnly && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 gap-1.5 px-2 text-xs text-muted-foreground [&_svg]:size-3.5"
                                disabled={!canNavigateToSelectedInputSource}
                                onClick={handleNavigateToSelectedInputSource}
                            >
                                <ArrowUpRight />
                                {t('advanced.inputs.jumpToSourceButton')}
                            </Button>
                        )}
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            title={t('advanced.inputs.delete')}
                            aria-label={t('advanced.inputs.delete')}
                            disabled={disabled}
                            onClick={handleDeleteSelectedInput}
                        >
                            <Trash2 className="size-3.5" />
                        </Button>
                    </>
                }
            />

            <div className="space-y-6">
                <div className="space-y-3">
                    {!usedInputIds.has(selectedInput.id) && (
                        <LibraryNotice tone="warning">{t('advanced.inputs.unusedNotice')}</LibraryNotice>
                    )}

                    {selectedInputReadOnly && (
                        <div className="flex items-start gap-2 rounded-lg bg-foreground/[0.04] px-3 py-2.5 text-sm text-muted-foreground">
                            <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                                {selectedInputSourcePrompt?.name
                                    ? t('advanced.inputs.includedNoticeWithSource', { name: selectedInputSourcePrompt.name })
                                    : t('advanced.inputs.includedNotice')}
                            </span>
                        </div>
                    )}

                    <div className="grid gap-3 @[440px]:grid-cols-2">
                        <div className={FIELD}>
                            <Label htmlFor="prompt-input-name">{t('advanced.inputs.name')}</Label>
                            <Input
                                key={`${selectedInput.id}:${selectedInput.name}`}
                                id="prompt-input-name"
                                disabled={disabled}
                                defaultValue={selectedInput.name}
                                onChange={() => {
                                    if (duplicateNameNoticeInputId === selectedInput.id) {
                                        setDuplicateNameNoticeInputId(null)
                                    }
                                }}
                                onBlur={(e) => commitName(e.currentTarget)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault()
                                        commitName(e.currentTarget)
                                        e.currentTarget.blur()
                                    }
                                    if (e.key === 'Escape') {
                                        e.preventDefault()
                                        if (duplicateNameNoticeInputId === selectedInput.id) {
                                            setDuplicateNameNoticeInputId(null)
                                        }
                                        e.currentTarget.value = selectedInput.name
                                        e.currentTarget.blur()
                                    }
                                }}
                            />
                            {duplicateNameNoticeInputId === selectedInput.id && (
                                <div className="text-xs text-destructive">{t('advanced.inputs.duplicateNameNotice')}</div>
                            )}
                        </div>

                        <div className={FIELD}>
                            <Label htmlFor="prompt-input-desc">{t('advanced.inputs.description')}</Label>
                            <Input
                                id="prompt-input-desc"
                                disabled={disabled}
                                value={selectedInput.description ?? ''}
                                onChange={(e) =>
                                    updateSelectedInput((prev) => ({
                                        ...prev,
                                        description: e.target.value.trim() ? e.target.value : null,
                                    }))
                                }
                                placeholder={t('advanced.inputs.descriptionPlaceholder')}
                            />
                        </div>
                    </div>

                    <SettingGroup>
                        <SwitchLine
                            id={fieldId('required')}
                            label={t('advanced.inputs.required')}
                            checked={selectedInput.required}
                            disabled={disabled}
                            onCheckedChange={(required) => updateSelectedInput((prev) => ({ ...prev, required }))}
                        />
                        <SwitchLine
                            id={fieldId('multiple')}
                            label={t('advanced.inputs.allowMultiple')}
                            checked={
                                selectedInput.type === 'custom'
                                    ? selectedInput.custom.dropdown.allowMultiple
                                    : selectedInput.type === 'content_selection'
                                        ? selectedInput.contentSelection.allowMultiple
                                        : false
                            }
                            disabled={disabled || selectedInput.type === 'checkbox'}
                            onCheckedChange={handleAllowMultipleChange}
                        />
                        <SwitchLine
                            id={fieldId('collapsed')}
                            label={t('advanced.inputs.collapsed')}
                            checked={selectedInput.collapsed}
                            disabled={disabled}
                            onCheckedChange={(collapsed) => updateSelectedInput((prev) => ({ ...prev, collapsed }))}
                        />
                    </SettingGroup>
                </div>

                <SettingSection title={t('advanced.allowedContent.title')} description={t('advanced.allowedContent.help')}>
                    <div className="space-y-1.5">
                        <LibrarySegment
                            aria-label={t('advanced.allowedContent.title')}
                            options={typeOptions}
                            value={selectedInput.type}
                            disabled={disabled}
                            size="md"
                            fill
                            onChange={handleSetSelectedInputType}
                        />
                        <p className={FIELD_HINT}>{typeHint}</p>
                    </div>

                    {checkboxInput && (
                        <>
                            <div className={FIELD}>
                                <Label htmlFor={fieldId('checkbox-display-name')}>{t('advanced.contentSelection.displayNameLabel')}</Label>
                                <DisplayNameEditor
                                    key={selectedInput.id}
                                    id={fieldId('checkbox-display-name')}
                                    disabled={disabled}
                                    baseName={checkboxInput.name.trim()}
                                    storedDisplayName={checkboxInput.checkbox.displayName}
                                    untitledLabel={t('advanced.inputs.untitled')}
                                    onCommit={(raw) =>
                                        updateSelectedInput((prev) => {
                                            if (prev.type !== 'checkbox') return prev
                                            const trimmed = raw.trim()
                                            const base = prev.name.trim()
                                            const next = trimmed.length === 0 || (base && trimmed === base) ? '' : raw
                                            return { ...prev, checkbox: { ...prev.checkbox, displayName: next } }
                                        })
                                    }
                                />
                                <p className={FIELD_HINT}>{t('advanced.contentSelection.displayNameHint')}</p>
                            </div>

                            <SettingGroup>
                                <SwitchLine
                                    id={fieldId('checkbox-default')}
                                    label={t('advanced.checkbox.defaultChecked')}
                                    hint={t('advanced.checkbox.defaultContentHint')}
                                    checked={checkboxInput.checkbox.defaultChecked}
                                    disabled={disabled}
                                    onCheckedChange={(nextChecked) => {
                                        const inputId = checkboxInput.id
                                        updateSelectedInput((prev) => {
                                            if (prev.type !== 'checkbox') return prev
                                            return {
                                                ...prev,
                                                checkbox: { ...prev.checkbox, defaultChecked: nextChecked },
                                            }
                                        })
                                        setCheckboxPreviewCheckedByInputId((prev) => ({
                                            ...prev,
                                            [inputId]: nextChecked,
                                        }))
                                    }}
                                />
                            </SettingGroup>
                        </>
                    )}

                    {customInput && (
                        <SettingGroup>
                            <FoldLine
                                icon={AlignLeft}
                                label={t('advanced.allowedContent.text')}
                                hint={t('advanced.allowedContent.textHint')}
                                enabled={textEnabled}
                                open={textSettingsOpen}
                                disabled={disabled}
                                // One of the two stays on: an input that takes nothing is no input.
                                switchDisabled={disabled || (textEnabled && !dropdownEnabled)}
                                onEnabledChange={(nextEnabled) => {
                                    handleToggleTextAllowed(nextEnabled)
                                    if (nextEnabled) {
                                        updateAllowedSettingsOpen((prev) => ({ ...prev, text: true }))
                                    } else if (dropdownEnabled) {
                                        updateAllowedSettingsOpen((prev) => ({ ...prev, text: false }))
                                    }
                                }}
                                onOpenChange={() => updateAllowedSettingsOpen((prev) => ({ ...prev, text: !prev.text }))}
                            >
                                <div className={FIELD}>
                                    <Label htmlFor={fieldId('text-placeholder')}>{t('advanced.allowedContent.textPlaceholderLabel')}</Label>
                                    <Input
                                        id={fieldId('text-placeholder')}
                                        disabled={disabled}
                                        value={customInput.custom.text.placeholder ?? ''}
                                        onChange={(e) =>
                                            updateSelectedInput((prev) => {
                                                if (prev.type !== 'custom') return prev
                                                return {
                                                    ...prev,
                                                    custom: {
                                                        ...prev.custom,
                                                        text: {
                                                            ...prev.custom.text,
                                                            placeholder: e.target.value,
                                                        },
                                                    },
                                                }
                                            })
                                        }
                                        placeholder={t('advanced.allowedContent.textPlaceholderPlaceholder')}
                                    />
                                    <p className={FIELD_HINT}>{t('advanced.allowedContent.textPlaceholderHint')}</p>
                                </div>
                            </FoldLine>

                            <FoldLine
                                icon={List}
                                label={t('advanced.allowedContent.dropdown')}
                                hint={t('advanced.allowedContent.dropdownHint')}
                                meta={t('advanced.dropdown.optionCount', { count: dropdownOptions.length })}
                                enabled={dropdownEnabled}
                                open={dropdownSettingsOpen}
                                disabled={disabled}
                                switchDisabled={disabled || (dropdownEnabled && !textEnabled)}
                                onEnabledChange={(nextEnabled) => {
                                    handleToggleDropdownAllowed(nextEnabled)
                                    if (nextEnabled) {
                                        updateAllowedSettingsOpen((prev) => ({ ...prev, dropdown: true }))
                                    } else if (textEnabled) {
                                        updateAllowedSettingsOpen((prev) => ({ ...prev, dropdown: false }))
                                    }
                                }}
                                onOpenChange={() => updateAllowedSettingsOpen((prev) => ({ ...prev, dropdown: !prev.dropdown }))}
                            >
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <LibrarySegment
                                        aria-label={t('advanced.dropdown.title')}
                                        options={[
                                            { value: 'menu', label: t('advanced.dropdown.displayModeMenu'), icon: List },
                                            { value: 'chips', label: t('advanced.dropdown.displayModeChips'), icon: LayoutGrid },
                                        ]}
                                        value={dropdownDisplay === 'menu' ? 'menu' : 'chips'}
                                        disabled={disabled}
                                        onChange={(display) =>
                                            updateSelectedInput((prev) => {
                                                if (prev.type !== 'custom') return prev
                                                return {
                                                    ...prev,
                                                    custom: {
                                                        ...prev.custom,
                                                        dropdown: { ...prev.custom.dropdown, display },
                                                    },
                                                }
                                            })
                                        }
                                    />
                                    <div className="ml-auto flex items-center gap-1">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 text-muted-foreground"
                                            title={t('advanced.dropdown.sort')}
                                            aria-label={t('advanced.dropdown.sort')}
                                            disabled={disabled || dropdownOptions.length < 2}
                                            onClick={handleSortOptions}
                                        >
                                            <ArrowDownAZ className="size-3.5" />
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-7 gap-1.5 px-2.5 text-xs"
                                            disabled={disabled}
                                            onClick={handleAddOption}
                                        >
                                            <Plus className="size-3.5" />
                                            {t('advanced.dropdown.add')}
                                        </Button>
                                    </div>
                                </div>

                                {/* A wrapper of its own: dnd-kit adds hidden helper nodes beside the list, which would otherwise be spaced as lines. */}
                                <div>
                                    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                                        <SortableContext items={dropdownOptions.map((option) => option.id)} strategy={verticalListSortingStrategy}>
                                            {dropdownOptions.length === 0 ? (
                                                <LibraryEmptyBox>{t('advanced.dropdown.empty')}</LibraryEmptyBox>
                                            ) : (
                                                // Pulled left, so the handles hang in the margin and the labels line up with the line's name.
                                                <div className="-ml-7 -mr-1">
                                                    {dropdownOptions.map((option) => (
                                                        <SortableOptionRow
                                                            key={option.id}
                                                            option={option}
                                                            disabled={disabled}
                                                            onEdit={() => setEditingOptionId(option.id)}
                                                            onDelete={() => handleDeleteOption(option.id)}
                                                            t={t}
                                                        />
                                                    ))}
                                                </div>
                                            )}
                                        </SortableContext>
                                    </DndContext>
                                </div>
                            </FoldLine>
                        </SettingGroup>
                    )}
                </SettingSection>

                {contentSelectionInput && (
                    <SettingSection title={t('advanced.contentSelection.title')} description={t('advanced.contentSelection.hint')}>
                        <SettingGroup>
                            {manuscriptParts.map(({ key, icon, label }) => {
                                const option = contentSelectionInput.contentSelection.options[key]
                                return (
                                    <SwitchLine
                                        key={key}
                                        id={fieldId(key)}
                                        icon={icon}
                                        label={label}
                                        checked={option.enabled}
                                        disabled={disabled}
                                        onCheckedChange={(enabled) => {
                                            updateContentOptions((options) => ({ ...options, [key]: { ...options[key], enabled } }))
                                            if (key === 'fullNovel' && !enabled) {
                                                handleUpdateContentSelectionPreviewState(
                                                    contentSelectionInput.id,
                                                    { selections: [] },
                                                    (prev) => ({
                                                        ...prev,
                                                        selections: prev.selections.filter((selection) => selection.kind !== 'full_novel'),
                                                    })
                                                )
                                            }
                                        }}
                                        control={
                                            option.enabled && (
                                                <LibrarySegment
                                                    aria-label={label}
                                                    options={treatAsOptions}
                                                    value={option.treatAs}
                                                    disabled={disabled}
                                                    onChange={(treatAs) =>
                                                        updateContentOptions((options) => ({ ...options, [key]: { ...options[key], treatAs } }))
                                                    }
                                                />
                                            )
                                        }
                                    />
                                )
                            })}

                            <SwitchLine
                                id={fieldId('snippet')}
                                icon={StickyNote}
                                label={t('advanced.contentSelection.snippet')}
                                checked={contentSelectionInput.contentSelection.options.snippet.enabled}
                                disabled={disabled}
                                onCheckedChange={(enabled) =>
                                    updateContentOptions((options) => ({ ...options, snippet: { ...options.snippet, enabled } }))
                                }
                            />

                            <SwitchLine
                                id={fieldId('term')}
                                icon={BookText}
                                label={t('advanced.contentSelection.term')}
                                checked={contentSelectionInput.contentSelection.options.term.enabled}
                                disabled={disabled}
                                onCheckedChange={(enabled) =>
                                    updateContentOptions((options) => ({ ...options, term: { ...options.term, enabled } }))
                                }
                            >
                                {contentSelectionInput.contentSelection.options.term.enabled && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {termTypes.map(({ key, icon, label }) => (
                                            <ToggleChip
                                                key={key}
                                                icon={icon}
                                                label={label}
                                                pressed={contentSelectionInput.contentSelection.options.term.allowedTypes[key]}
                                                disabled={disabled}
                                                onPressedChange={(pressed) =>
                                                    updateContentOptions((options) => ({
                                                        ...options,
                                                        term: {
                                                            ...options.term,
                                                            allowedTypes: { ...options.term.allowedTypes, [key]: pressed },
                                                        },
                                                    }))
                                                }
                                            />
                                        ))}
                                    </div>
                                )}
                            </SwitchLine>

                            <SwitchLine
                                id={fieldId('label')}
                                icon={Tag}
                                label={t('advanced.contentSelection.label')}
                                checked={contentSelectionInput.contentSelection.options.label.enabled}
                                disabled={disabled}
                                onCheckedChange={(enabled) =>
                                    updateContentOptions((options) => ({ ...options, label: { ...options.label, enabled } }))
                                }
                            >
                                {contentSelectionInput.contentSelection.options.label.enabled && (
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                                        {labelParts.map(({ key, label }) => (
                                            <div key={key} className="flex items-center gap-2">
                                                <span className="text-xs text-muted-foreground">{label}</span>
                                                <LibrarySegment
                                                    aria-label={label}
                                                    options={treatAsOptions}
                                                    value={contentSelectionInput.contentSelection.options.label[key]}
                                                    disabled={disabled}
                                                    onChange={(treatAs) =>
                                                        updateContentOptions((options) => ({
                                                            ...options,
                                                            label: { ...options.label, [key]: treatAs },
                                                        }))
                                                    }
                                                />
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </SwitchLine>

                            <SwitchLine
                                id={fieldId('outline')}
                                icon={ClipboardList}
                                label={t('advanced.contentSelection.outline')}
                                checked={contentSelectionInput.contentSelection.options.outline.enabled}
                                disabled={disabled}
                                onCheckedChange={(enabled) =>
                                    updateContentOptions((options) => ({ ...options, outline: { ...options.outline, enabled } }))
                                }
                            >
                                {contentSelectionInput.contentSelection.options.outline.enabled && (
                                    <div className="flex flex-wrap gap-1.5">
                                        {outlineParts.map(({ key, label }) => (
                                            <ToggleChip
                                                key={key}
                                                label={label}
                                                pressed={contentSelectionInput.contentSelection.options.outline[key].enabled}
                                                disabled={disabled}
                                                onPressedChange={(enabled) =>
                                                    updateContentOptions((options) => ({
                                                        ...options,
                                                        outline: {
                                                            ...options.outline,
                                                            [key]: { ...options.outline[key], enabled },
                                                        },
                                                    }))
                                                }
                                            />
                                        ))}
                                    </div>
                                )}
                            </SwitchLine>

                            <SwitchLine
                                id={fieldId('term-tag')}
                                icon={Bookmark}
                                label={t('advanced.contentSelection.termTag')}
                                checked={contentSelectionInput.contentSelection.options.termTag.enabled}
                                disabled={disabled}
                                onCheckedChange={(enabled) =>
                                    updateContentOptions((options) => ({ ...options, termTag: { ...options.termTag, enabled } }))
                                }
                            />
                        </SettingGroup>

                        <div className={FIELD}>
                            <Label htmlFor={fieldId('display-name')}>{t('advanced.contentSelection.displayNameLabel')}</Label>
                            <DisplayNameEditor
                                key={selectedInput.id}
                                id={fieldId('display-name')}
                                disabled={disabled}
                                baseName={contentSelectionInput.name.trim()}
                                storedDisplayName={contentSelectionInput.contentSelection.displayName}
                                untitledLabel={t('advanced.inputs.untitled')}
                                onCommit={(raw) =>
                                    updateSelectedInput((prev) => {
                                        if (prev.type !== 'content_selection') return prev
                                        const trimmed = raw.trim()
                                        const base = prev.name.trim()
                                        const next = trimmed.length === 0 || (base && trimmed === base) ? '' : raw
                                        return {
                                            ...prev,
                                            contentSelection: { ...prev.contentSelection, displayName: next },
                                        }
                                    })
                                }
                            />
                            <p className={FIELD_HINT}>{t('advanced.contentSelection.displayNameHint')}</p>
                        </div>
                    </SettingSection>
                )}

                {customInput && (
                    <SettingSection title={t('advanced.defaultContent.title')} description={t('advanced.defaultContent.hint')}>
                        {defaultContentLayout === 'none' ? (
                            <p className="text-sm text-muted-foreground">{t('advanced.defaultContent.empty')}</p>
                        ) : (
                            <CustomValueFields
                                picker={defaultPicker}
                                joiner={defaultContentLayout === 'and' ? t('advanced.defaultContent.and') : t('advanced.defaultContent.or')}
                                text={
                                    textEnabled && (
                                        <AutoResizeTextarea
                                            disabled={disabled}
                                            value={defaultContent.text}
                                            rows={1}
                                            onChange={(e) => handleDefaultTextChange(e.target.value)}
                                            placeholder={defaultTextPlaceholder}
                                            className="min-h-9 break-words py-[7px]"
                                        />
                                    )
                                }
                            />
                        )}
                    </SettingSection>
                )}
            </div>
        </section>
    )
}
