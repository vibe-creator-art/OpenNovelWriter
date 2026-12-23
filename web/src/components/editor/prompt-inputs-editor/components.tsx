'use client'

import { useRef, useState, type ReactNode } from 'react'
import { ChevronRight, GripVertical, Pencil, Trash2, type LucideIcon } from 'lucide-react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import type { PromptDropdownOption } from '@/lib/prompt-inputs'
import { cn } from '@/lib/utils'
import { LibrarySwitch } from '@/components/editor/library/library-frame'
import { PanelRowAction } from '@/components/editor/panel-list'
import { Input } from '@/components/ui/input'
import type { TranslationFn } from '@/components/editor/prompt-inputs-editor/types'
import { getOptionColorDotStyle } from '@/components/editor/prompt-inputs-editor/utils'

// The pieces the three columns of the inputs editor are built from. Settings sit as lines of one
// bordered list (a SettingGroup); what is on carries the accent.

/** The line a column starts with: its name, and what can be done there. */
export function ColumnHead({ title, actions }: { title: string; actions?: ReactNode }) {
    return (
        <div className="flex h-7 items-center justify-between gap-2 max-md:h-10">
            <h3 className="truncate text-sm font-semibold">{title}</h3>
            {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
        </div>
    )
}

/** A small label on a list row or a card: required, unused, collapsed. */
export function InputTag({ tone = 'neutral', children }: { tone?: 'neutral' | 'warning'; children: ReactNode }) {
    return (
        <span
            className={cn(
                'inline-flex h-5 shrink-0 items-center rounded px-1.5 text-[11px]',
                tone === 'warning' ? 'bg-ss-episodes/14 text-ss-episodes-text' : 'bg-foreground/[0.06] text-muted-foreground'
            )}
        >
            {children}
        </span>
    )
}

const LINE = 'flex min-h-11 items-center gap-2.5 px-3 py-2'
// Lines up what hangs under a line with the line's name, past its icon.
const UNDER_LINE = 'pb-3 pl-[2.375rem] pr-3'

function LineIcon({ icon: Icon, on }: { icon: LucideIcon; on: boolean }) {
    return <Icon aria-hidden className={cn('h-4 w-4 shrink-0', on ? 'text-foreground/70' : 'text-muted-foreground/50')} />
}

/** A setting that is on or off: its name on the left, its switch on the right. */
export function SwitchLine({ id, icon, label, hint, checked, disabled, onCheckedChange, control, children }: {
    id: string
    icon?: LucideIcon
    label: string
    hint?: string
    checked: boolean
    disabled?: boolean
    onCheckedChange: (checked: boolean) => void
    /** Before the switch: a choice the setting offers while it is on. */
    control?: ReactNode
    /** Under the line: what else belongs to the setting while it is on. */
    children?: ReactNode
}) {
    return (
        <div>
            <div className={LINE}>
                {icon && <LineIcon icon={icon} on={checked} />}
                <label htmlFor={id} className={cn('min-w-0 flex-1', disabled ? 'opacity-60' : 'cursor-pointer')}>
                    <span className={cn('block truncate text-sm', icon && !checked && 'text-muted-foreground')}>{label}</span>
                    {hint && <span className="block text-xs leading-5 text-muted-foreground">{hint}</span>}
                </label>
                {control}
                <LibrarySwitch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
            </div>
            {children && <div className={UNDER_LINE}>{children}</div>}
        </div>
    )
}

/** A setting that is on or off and, while on, folds its own settings open under its line. */
export function FoldLine({ icon, label, hint, meta, enabled, open, disabled, switchDisabled, onEnabledChange, onOpenChange, children }: {
    icon: LucideIcon
    label: string
    hint: string
    /** At the end of the name: a count of what is inside. */
    meta?: ReactNode
    enabled: boolean
    open: boolean
    disabled: boolean
    /** The switch alone is held: the setting cannot be turned off right now. */
    switchDisabled: boolean
    onEnabledChange: (enabled: boolean) => void
    onOpenChange: () => void
    children: ReactNode
}) {
    const unfolded = enabled && open
    return (
        <div>
            <div className={LINE}>
                <button
                    type="button"
                    disabled={disabled || !enabled}
                    aria-expanded={unfolded}
                    className="flex min-w-0 flex-1 items-center gap-2.5 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={onOpenChange}
                >
                    <LineIcon icon={icon} on={enabled} />
                    <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm', !enabled && 'text-muted-foreground')}>{label}</span>
                        <span className="block text-xs leading-5 text-muted-foreground">{hint}</span>
                    </span>
                    {meta && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{meta}</span>}
                    <ChevronRight
                        aria-hidden
                        className={cn(
                            'h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                            unfolded && 'rotate-90',
                            !enabled && 'opacity-40'
                        )}
                    />
                </button>
                <LibrarySwitch aria-label={label} checked={enabled} disabled={switchDisabled} onCheckedChange={onEnabledChange} />
            </div>
            {unfolded && <div className={cn(UNDER_LINE, 'space-y-2.5')}>{children}</div>}
        </div>
    )
}

/** A small label that is on or off: one of the kinds a setting lets through. */
export function ToggleChip({ icon: Icon, label, pressed, disabled, onPressedChange }: {
    icon?: LucideIcon
    label: string
    pressed: boolean
    disabled?: boolean
    onPressedChange: (pressed: boolean) => void
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            aria-pressed={pressed}
            className={cn(
                'inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 max-md:h-10 max-md:px-3',
                pressed ? 'bg-ss-accent-soft text-ss-accent-text' : 'bg-foreground/[0.06] text-muted-foreground enabled:hover:text-foreground'
            )}
            onClick={() => onPressedChange(!pressed)}
        >
            {Icon && <Icon aria-hidden className="h-3 w-3 shrink-0" />}
            {label}
        </button>
    )
}

export function SortableOptionRow({
    option,
    disabled,
    onEdit,
    onDelete,
    t,
}: {
    option: PromptDropdownOption
    disabled: boolean
    onEdit: () => void
    onDelete: () => void
    t: TranslationFn
}) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
        id: option.id,
        disabled,
    })

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    }

    const hasDetails = Boolean((option.description ?? '').trim() || (option.content ?? '').trim() || option.color)
    const colorStyle = getOptionColorDotStyle(option.color)

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={cn(
                'flex h-9 items-center gap-1 rounded-md pr-1 transition-colors hover:bg-foreground/[0.04] max-md:h-11 max-md:[&>button]:h-10 max-md:[&>button]:min-w-10',
                isDragging && 'relative z-10 bg-card opacity-80 shadow-sm ring-2 ring-ss-accent/30'
            )}
        >
            <button
                type="button"
                className="flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground/60 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={t('advanced.dropdown.reorder')}
                title={t('advanced.dropdown.reorder')}
                disabled={disabled}
                {...attributes}
                {...listeners}
            >
                <GripVertical className="h-4 w-4" />
            </button>

            <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={disabled}
                title={t('advanced.dropdown.editAdvanced')}
                onClick={onEdit}
            >
                {colorStyle && <span className="h-3 w-3 shrink-0 rounded-full border" style={colorStyle} aria-hidden="true" />}
                <span className="truncate text-sm">{option.label.trim() || t('advanced.dropdown.untitledOption')}</span>
            </button>

            <PanelRowAction label={t('advanced.dropdown.editAdvanced')} disabled={disabled} onClick={onEdit}>
                {/* In the accent once the option says more than its label. */}
                <Pencil className={cn(hasDetails && 'text-ss-accent')} />
            </PanelRowAction>
            <PanelRowAction label={t('advanced.dropdown.deleteOption')} danger disabled={disabled} onClick={onDelete}>
                <Trash2 />
            </PanelRowAction>
        </div>
    )
}

// Reads as a text field: the same box as an Input, holding the name in use.
const FIELD_BUTTON =
    'flex h-9 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 max-md:h-10 dark:bg-input/30'

export function DisplayNameEditor({
    id,
    disabled,
    baseName,
    storedDisplayName,
    untitledLabel,
    onCommit,
}: {
    id: string
    disabled: boolean
    baseName: string
    storedDisplayName: string
    untitledLabel: string
    onCommit: (raw: string) => void
}) {
    const [isEditing, setIsEditing] = useState(false)
    const [draft, setDraft] = useState('')
    const skipNextBlurRef = useRef(false)

    const isDefault = storedDisplayName.trim().length === 0 || (baseName && storedDisplayName.trim() === baseName)
    const effective = isDefault ? baseName : storedDisplayName
    const displayText = effective || baseName || untitledLabel
    const placeholder = baseName || untitledLabel

    const commitAndClose = (raw: string) => {
        onCommit(raw)
        setIsEditing(false)
        setDraft('')
    }

    if (!isEditing) {
        return (
            <button
                type="button"
                id={id}
                disabled={disabled}
                className={FIELD_BUTTON}
                onClick={() => {
                    if (disabled) return
                    setDraft(isDefault ? '' : storedDisplayName)
                    setIsEditing(true)
                }}
            >
                <span className={cn('block truncate', isDefault ? 'text-muted-foreground' : 'text-foreground')}>
                    {displayText}
                </span>
            </button>
        )
    }

    return (
        <Input
            id={id}
            disabled={disabled}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            onKeyDown={(e) => {
                if (e.key === 'Enter') {
                    e.preventDefault()
                    skipNextBlurRef.current = true
                    commitAndClose(draft)
                }
            }}
            onBlur={() => {
                if (skipNextBlurRef.current) {
                    skipNextBlurRef.current = false
                    return
                }
                commitAndClose(draft)
            }}
            autoFocus
        />
    )
}
