'use client'

import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import type { PromptCustomInputDefinition, PromptDropdownOption } from '@/lib/prompt-inputs'
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea'
import { buildMultiSelectionLabel, buildSingleSelectionLabel } from '@/components/editor/prompt-inputs-editor/utils'
import { CustomValueFields, OptionPicker } from '@/components/editor/prompt-inputs-editor/option-picker'
import { PreviewInputCardFrame } from '@/components/editor/prompt-inputs-editor/preview-input-card-frame'

const EMPTY_OPTIONS: PromptDropdownOption[] = []

export function PreviewCustomInputCard({
    input,
    model,
}: {
    input: PromptCustomInputDefinition
    model: InputsEditorModel
}) {
    const { t, customPreviewStateByInputId, handleUpdateCustomPreviewState } = model
    const title = input.name.trim() || t('advanced.inputs.untitled')
    const description = input.description?.trim() ? input.description : null

    const pDropdownEnabled = input.custom.dropdown.enabled
    const pTextEnabled = input.custom.text.enabled
    const pAllowMultiple = input.custom.dropdown.allowMultiple
    const options = input.custom.dropdown.options ?? EMPTY_OPTIONS
    const dropdownSelectable = pDropdownEnabled && options.length > 0
    const state = customPreviewStateByInputId[input.id] ?? input.custom.defaultContent
    const selectedIds = pAllowMultiple ? state.dropdownOptionIds : state.dropdownOptionIds.slice(0, 1)
    const selectionLabel = pAllowMultiple
        ? buildMultiSelectionLabel({ selectedIds, options, t })
        : buildSingleSelectionLabel({
            selectedId: selectedIds[0] ?? null,
            options,
            placeholder: t('advanced.preview.noneSelected'),
        })

    const setOptionIds = (dropdownOptionIds: string[]) =>
        handleUpdateCustomPreviewState(input.id, input.custom.defaultContent, (prev) => ({ ...prev, dropdownOptionIds }))

    return (
        <PreviewInputCardFrame
            key={`${input.id}:${input.collapsed ? 'collapsed' : 'expanded'}`}
            title={title}
            description={description}
            required={input.required}
            requiredLabel={t('advanced.inputs.requiredBadge')}
            collapsible={input.collapsed}
            expandLabel={t('advanced.inputs.expand')}
            collapseLabel={t('advanced.inputs.collapse')}
            disabled={model.disabled}
        >
            <CustomValueFields
                picker={
                    dropdownSelectable && (
                        <OptionPicker
                            t={t}
                            options={options}
                            selectedIds={selectedIds}
                            allowMultiple={pAllowMultiple}
                            display={input.custom.dropdown.display === 'menu' ? 'menu' : 'chips'}
                            menuLabel={selectionLabel}
                            onPick={(dropdownOptionIds) =>
                                handleUpdateCustomPreviewState(input.id, input.custom.defaultContent, (prev) => ({
                                    ...prev,
                                    dropdownOptionIds,
                                    // Where only one of the two may be given, picking an option takes the text's place.
                                    text: !pAllowMultiple && pTextEnabled ? '' : prev.text,
                                }))
                            }
                            onClear={() => setOptionIds([])}
                            onSelectAll={() => setOptionIds(options.map((option) => option.id))}
                        />
                    )
                }
                joiner={pAllowMultiple ? t('advanced.defaultContent.and') : t('advanced.defaultContent.or')}
                text={
                    pTextEnabled && (
                        <AutoResizeTextarea
                            value={state.text}
                            rows={1}
                            onChange={(e) => {
                                const nextText = e.target.value
                                handleUpdateCustomPreviewState(input.id, input.custom.defaultContent, (prev) => ({
                                    ...prev,
                                    text: nextText,
                                    dropdownOptionIds: !pAllowMultiple && dropdownSelectable ? [] : prev.dropdownOptionIds,
                                }))
                            }}
                            className="min-h-9 py-[7px]"
                            placeholder={input.custom.text.placeholder.trim() || t('advanced.preview.textPlaceholder')}
                        />
                    )
                }
            />
        </PreviewInputCardFrame>
    )
}
