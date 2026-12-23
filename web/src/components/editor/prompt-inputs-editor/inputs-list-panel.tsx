'use client'

import { useRef, useState } from 'react'
import { ArrowUpRight, GripVertical, Plus } from 'lucide-react'

import { cn } from '@/lib/utils'
import { LIBRARY_ROW_SELECTED, LibraryEmptyBox } from '@/components/editor/library/library-frame'
import { PanelRowAction } from '@/components/editor/panel-list'
import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { ColumnHead, InputTag } from '@/components/editor/prompt-inputs-editor/components'
import { SettingGroup } from '@/components/settings/settings-shell'
import { Button } from '@/components/ui/button'

const ROW =
    'relative flex w-full items-center gap-2 px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 max-md:min-h-11'
const ROW_HOVER = 'hover:bg-foreground/[0.04]'

export function InputsListPanel({ model }: { model: InputsEditorModel }) {
    const {
        t,
        disabled,
        handleAddInput,
        handleReorderInputs,
        value,
        importedInputs,
        effectiveSelectedInputId,
        usedInputIds,
        selectInput,
        navigateToPromptAdvanced,
    } = model
    const hasAnyInputs = value.length > 0 || importedInputs.length > 0
    const [draggedInputId, setDraggedInputId] = useState<string | null>(null)
    const [dropTargetInputId, setDropTargetInputId] = useState<string | null>(null)
    const justDraggedRef = useRef(false)

    const tags = (input: { id: string; collapsed: boolean; required: boolean }) => (
        <span className="flex shrink-0 items-center gap-1">
            {!usedInputIds.has(input.id) && <InputTag tone="warning">{t('advanced.inputs.unusedBadge')}</InputTag>}
            {input.collapsed && <InputTag>{t('advanced.inputs.collapsed')}</InputTag>}
            {input.required && <InputTag>{t('advanced.inputs.requiredBadge')}</InputTag>}
        </span>
    )

    return (
        <section className="min-w-0 space-y-3">
            <ColumnHead
                title={t('advanced.inputs.title')}
                actions={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1.5 px-2.5 text-xs"
                        disabled={disabled}
                        onClick={handleAddInput}
                    >
                        <Plus className="size-3.5" />
                        {t('advanced.inputs.add')}
                    </Button>
                }
            />

            {!hasAnyInputs && <LibraryEmptyBox>{t('advanced.inputs.empty')}</LibraryEmptyBox>}

            {value.length > 0 && (
                <SettingGroup className="overflow-hidden">
                    {value.map((item) => {
                        const isSelected = item.id === effectiveSelectedInputId
                        const isDropTarget = dropTargetInputId === item.id && draggedInputId !== item.id
                        return (
                            <div
                                key={item.id}
                                draggable={!disabled}
                                className={cn(draggedInputId === item.id && 'opacity-50')}
                                onDragStart={(event) => {
                                    if (disabled) {
                                        event.preventDefault()
                                        return
                                    }
                                    event.dataTransfer.effectAllowed = 'move'
                                    event.dataTransfer.setData('text/plain', item.id)
                                    setDraggedInputId(item.id)
                                    setDropTargetInputId(null)
                                }}
                                onDragOver={(event) => {
                                    if (disabled || draggedInputId === item.id) return
                                    event.preventDefault()
                                    event.dataTransfer.dropEffect = 'move'
                                    setDropTargetInputId(item.id)
                                }}
                                onDragLeave={() => setDropTargetInputId(null)}
                                onDrop={(event) => {
                                    event.preventDefault()
                                    const activeId = draggedInputId
                                    if (!activeId || activeId === item.id) {
                                        setDropTargetInputId(null)
                                        return
                                    }
                                    handleReorderInputs(activeId, item.id)
                                    selectInput(activeId)
                                    setDropTargetInputId(null)
                                    justDraggedRef.current = true
                                    requestAnimationFrame(() => {
                                        justDraggedRef.current = false
                                    })
                                }}
                                onDragEnd={() => {
                                    setDraggedInputId(null)
                                    setDropTargetInputId(null)
                                }}
                            >
                                <button
                                    type="button"
                                    aria-current={isSelected ? 'true' : undefined}
                                    className={cn(
                                        ROW,
                                        isSelected ? LIBRARY_ROW_SELECTED : ROW_HOVER,
                                        isDropTarget && 'ring-2 ring-inset ring-ss-accent/50'
                                    )}
                                    onClick={() => {
                                        if (justDraggedRef.current) return
                                        selectInput(item.id)
                                    }}
                                >
                                    <GripVertical
                                        aria-hidden
                                        className={cn('h-4 w-4 shrink-0 text-muted-foreground/50', disabled ? 'opacity-40' : 'cursor-grab')}
                                    />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-medium">
                                            {item.name.trim() || t('advanced.inputs.untitled')}
                                        </span>
                                        {item.description?.trim() && (
                                            <span className="block truncate text-xs leading-5 text-muted-foreground">{item.description}</span>
                                        )}
                                    </span>
                                    {tags(item)}
                                </button>
                            </div>
                        )
                    })}
                </SettingGroup>
            )}

            {importedInputs.length > 0 && (
                <div className="space-y-1.5 pt-1">
                    <div className="px-0.5 text-xs font-medium text-muted-foreground">{t('advanced.inputs.includedTitle')}</div>
                    <SettingGroup className="overflow-hidden">
                        {importedInputs.map((item) => {
                            const input = item.input
                            const isSelected = input.id === effectiveSelectedInputId
                            return (
                                <div
                                    key={`${item.sourcePrompt.id}:${input.id}`}
                                    role="button"
                                    tabIndex={0}
                                    aria-current={isSelected ? 'true' : undefined}
                                    className={cn(ROW, 'cursor-pointer pr-1.5', isSelected ? LIBRARY_ROW_SELECTED : ROW_HOVER)}
                                    onClick={() => selectInput(input.id)}
                                    onKeyDown={(event) => {
                                        // A key pressed on the row's own button is that button's.
                                        if (event.target !== event.currentTarget) return
                                        if (event.key !== 'Enter' && event.key !== ' ') return
                                        event.preventDefault()
                                        selectInput(input.id)
                                    }}
                                >
                                    {/* Quieter than the prompt's own inputs: these are edited elsewhere. */}
                                    <span className="min-w-0 flex-1 opacity-70">
                                        <span className="block truncate text-sm font-medium">
                                            {input.name.trim() || t('advanced.inputs.untitled')}
                                        </span>
                                        <span className="block truncate text-xs leading-5 text-muted-foreground">
                                            {t('advanced.inputs.includedFrom', { name: item.sourcePrompt.name })}
                                        </span>
                                    </span>
                                    {tags(input)}
                                    <span className="flex shrink-0 max-md:[&>button]:size-10" onClick={(event) => event.stopPropagation()}>
                                        <PanelRowAction
                                            label={t('advanced.inputs.jumpToSourceButton')}
                                            onClick={() =>
                                                navigateToPromptAdvanced({
                                                    promptId: item.sourcePrompt.id,
                                                    inputId: input.id,
                                                })
                                            }
                                        >
                                            <ArrowUpRight />
                                        </PanelRowAction>
                                    </span>
                                </div>
                            )
                        })}
                    </SettingGroup>
                </div>
            )}
        </section>
    )
}
