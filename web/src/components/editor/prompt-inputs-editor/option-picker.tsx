'use client'

import type { ReactNode } from 'react'
import { Ban, CheckSquare, ChevronDown } from 'lucide-react'

import type { PromptDropdownOption } from '@/lib/prompt-inputs'
import { cn } from '@/lib/utils'
import { LIBRARY_MENU } from '@/components/editor/library/library-frame'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { TranslationFn } from '@/components/editor/prompt-inputs-editor/types'
import { getOptionColorChipStyle, getOptionColorDotStyle } from '@/components/editor/prompt-inputs-editor/utils'

const CHIP =
    'inline-flex h-7 max-w-full items-center rounded-md border px-2 text-xs font-medium outline-none transition-[color,background-color,border-color,opacity] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed max-md:h-10 max-md:px-3'
const CHIP_ACTION =
    'inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground outline-none transition-colors enabled:hover:bg-foreground/[0.06] enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40 max-md:h-10 max-md:px-2.5 [&_svg]:h-3.5 [&_svg]:w-3.5'

function OptionMenuLabel({ option, t }: { option: PromptDropdownOption; t: TranslationFn }) {
    const colorStyle = getOptionColorDotStyle(option.color)
    return (
        <div className="flex min-w-0 items-start gap-2">
            {colorStyle && <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border" style={colorStyle} aria-hidden="true" />}
            <div className="min-w-0">
                <div className="truncate">{option.label.trim() || t('advanced.dropdown.untitledOption')}</div>
                {option.description?.trim() && <div className="truncate text-xs text-muted-foreground">{option.description}</div>}
            </div>
        </div>
    )
}

/**
 * Picks among an input's dropdown options, as a row of chips or as a menu. The editor sets an
 * input's default content with it; the preview cards hold the value being tried out.
 */
export function OptionPicker({ t, options, selectedIds, allowMultiple, display, disabled = false, menuLabel, onPick, onClear, onSelectAll }: {
    t: TranslationFn
    options: PromptDropdownOption[]
    selectedIds: string[]
    allowMultiple: boolean
    display: 'menu' | 'chips'
    disabled?: boolean
    /** What the menu's button reads: the selection in words. */
    menuLabel: string
    /** An option was switched; `ids` is the selection after that. */
    onPick: (ids: string[]) => void
    onClear: () => void
    onSelectAll: () => void
}) {
    const hasSelection = selectedIds.length > 0
    const toggled = (id: string, on: boolean) =>
        on ? [...new Set([...selectedIds, id])] : selectedIds.filter((selectedId) => selectedId !== id)

    if (display === 'chips') {
        return (
            <div className="flex w-full flex-wrap items-center gap-1.5">
                {options.map((option) => {
                    const selected = selectedIds.includes(option.id)
                    const colorStyle = getOptionColorChipStyle(option.color)
                    return (
                        <button
                            key={option.id}
                            type="button"
                            disabled={disabled}
                            aria-pressed={selected}
                            className={cn(
                                CHIP,
                                // A chosen chip wears the accent's border; one with a colour of its own keeps its fill.
                                selected
                                    ? cn('border-ss-accent', !colorStyle && 'bg-ss-accent-soft text-ss-accent-text')
                                    : colorStyle
                                      ? 'opacity-60 enabled:hover:opacity-90 focus-visible:opacity-100'
                                      : 'border-transparent bg-foreground/[0.06] text-muted-foreground enabled:hover:text-foreground'
                            )}
                            style={selected && colorStyle ? { ...colorStyle, borderColor: undefined } : colorStyle}
                            onClick={() => {
                                if (allowMultiple) onPick(toggled(option.id, !selected))
                                else onPick(selected ? [] : [option.id])
                            }}
                        >
                            <span className="truncate">{option.label.trim() || t('advanced.dropdown.untitledOption')}</span>
                        </button>
                    )
                })}

                <button type="button" disabled={disabled || !hasSelection} className={CHIP_ACTION} onClick={onClear}>
                    <Ban />
                    {t('advanced.preview.clearSelection')}
                </button>
                {allowMultiple && (
                    <button type="button" disabled={disabled} className={CHIP_ACTION} onClick={onSelectAll}>
                        <CheckSquare />
                        {t('advanced.preview.selectAll')}
                    </button>
                )}
            </div>
        )
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline" className="w-full justify-between gap-2 px-3 font-normal" disabled={disabled}>
                    <span className="truncate">{menuLabel}</span>
                    <ChevronDown className="opacity-50" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className={cn('min-w-[320px]', LIBRARY_MENU)}>
                {allowMultiple && (
                    <DropdownMenuItem
                        onSelect={(event) => {
                            event.preventDefault()
                            onSelectAll()
                        }}
                    >
                        {t('advanced.preview.selectAll')}
                    </DropdownMenuItem>
                )}
                <DropdownMenuItem
                    disabled={!hasSelection}
                    onSelect={(event) => {
                        event.preventDefault()
                        onClear()
                    }}
                >
                    {t('advanced.preview.clearSelection')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {allowMultiple ? (
                    options.map((option) => (
                        <DropdownMenuCheckboxItem
                            key={option.id}
                            checked={selectedIds.includes(option.id)}
                            onSelect={(event) => event.preventDefault()}
                            onCheckedChange={(next) => onPick(toggled(option.id, Boolean(next)))}
                        >
                            <OptionMenuLabel option={option} t={t} />
                        </DropdownMenuCheckboxItem>
                    ))
                ) : (
                    <DropdownMenuRadioGroup value={selectedIds[0] ?? ''} onValueChange={(next) => onPick(next ? [next] : [])}>
                        {options.map((option) => (
                            <DropdownMenuRadioItem key={option.id} value={option.id}>
                                <OptionMenuLabel option={option} t={t} />
                            </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

/**
 * Lays out the two halves of a custom input's value: the options picked and the text typed. Side
 * by side where there is room, one over the other where there is not.
 */
export function CustomValueFields({ picker, joiner, text }: {
    picker: ReactNode
    /** Between the halves when both are there: how they combine. */
    joiner: string
    text: ReactNode
}) {
    const both = Boolean(picker) && Boolean(text)
    return (
        <div className="@container min-w-0">
            <div className={cn('grid gap-2', both && '@[640px]:grid-cols-[1fr_auto_1fr] @[640px]:items-center')}>
                {picker}
                {both && (
                    <div className="flex items-center gap-2 text-[11px] font-semibold text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border @[640px]:before:hidden @[640px]:after:hidden">
                        {joiner}
                    </div>
                )}
                {text}
            </div>
        </div>
    )
}
