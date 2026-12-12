'use client'

import type { ComponentProps, ReactNode } from 'react'
import { ChevronDown, ChevronRight, Loader2, Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { markdownToPlainText } from '@/lib/markdown/plain-text'
import { cn } from '@/lib/utils'

// The pieces the tabs of the editor's side panels are built from: a toolbar, a scrolling list,
// section headers and rows.

/** The tone a row of these panels takes under the pointer. */
export const PANEL_HOVER = 'hover:bg-foreground/[0.04]'
const SELECTED = 'bg-foreground/[0.07]'

export function PanelToolbar({
    children,
    above,
    error,
}: {
    children: ReactNode
    /** A row of its own over the toolbar's controls. */
    above?: ReactNode
    error?: string | null
}) {
    return (
        <div className="border-b p-2">
            {above && <div className="mb-2">{above}</div>}
            <div className="flex items-center gap-1">{children}</div>
            {error && <div className="mt-2 text-xs text-destructive">{error}</div>}
        </div>
    )
}

export function PanelSearch({
    value,
    onChange,
    placeholder,
    clearLabel,
}: {
    value: string
    onChange: (value: string) => void
    placeholder: string
    /** Names a button that empties the box; without it there is no such button. */
    clearLabel?: string
}) {
    const clearable = Boolean(clearLabel) && value !== ''
    return (
        <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
                placeholder={placeholder}
                aria-label={placeholder}
                className={cn('h-8 pl-8 text-sm', clearable && 'pr-8')}
                value={value}
                onChange={(event) => onChange(event.target.value)}
            />
            {clearable && (
                <button
                    type="button"
                    className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    title={clearLabel}
                    aria-label={clearLabel}
                    onClick={() => onChange('')}
                >
                    <X className="h-3.5 w-3.5" />
                </button>
            )}
        </div>
    )
}

/**
 * The scrolling list of a tab. A scroll area wraps its content in a box as wide as the widest
 * row, so one long title would carry everything to its right out of view; here that box is the
 * panel's width and titles are cut short instead.
 */
export function PanelScroll({ children, className }: { children: ReactNode; className?: string }) {
    return (
        <ScrollArea className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
            <div className={cn('p-2', className)}>{children}</div>
        </ScrollArea>
    )
}

type PanelSectionHeaderProps = {
    label: ReactNode
    count?: ReactNode
    /** Whether the section is open. Leave out for a section that does not fold. */
    expanded?: boolean
    onToggle?: () => void
    /** What a click on the label does when that is not folding; the chevron still folds. */
    onLabelClick?: () => void
    /** Names the chevron when it is a button of its own. */
    toggleLabel?: string
    selected?: boolean
    highlighted?: boolean
    /** For a section with nothing in it. */
    dimmed?: boolean
    /** For a header that does not fold among ones that do: lines its label up with theirs. */
    inset?: boolean
    /** Buttons at the end of the header, after the count. */
    actions?: ReactNode
} & Omit<ComponentProps<'div'>, 'children' | 'onToggle'>

export function PanelSectionHeader({
    label,
    count,
    expanded,
    onToggle,
    onLabelClick,
    toggleLabel,
    selected,
    highlighted,
    dimmed,
    inset,
    actions,
    className,
    ...rest
}: PanelSectionHeaderProps) {
    const folds = expanded !== undefined && Boolean(onToggle)
    const Chevron = expanded ? ChevronDown : ChevronRight
    const shell = cn(
        'flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-xs font-medium text-muted-foreground transition-colors',
        selected && cn(SELECTED, 'text-foreground'),
        highlighted && 'ring-2 ring-ring',
        dimmed && 'opacity-60',
        className
    )
    const countMark = count !== undefined && (
        <span className="shrink-0 font-normal tabular-nums text-muted-foreground/70">{count}</span>
    )
    const actionsMark = actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>

    if (onLabelClick) {
        return (
            <div {...rest} className={cn(shell, !selected && PANEL_HOVER)}>
                {folds && (
                    <button
                        type="button"
                        className="-ml-0.5 flex h-5 w-4 shrink-0 items-center justify-center rounded hover:text-foreground"
                        aria-expanded={expanded}
                        aria-label={toggleLabel}
                        onClick={onToggle}
                    >
                        <Chevron className="h-3.5 w-3.5" />
                    </button>
                )}
                <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left hover:text-foreground"
                    onClick={onLabelClick}
                >
                    {label}
                </button>
                {countMark}
                {actionsMark}
            </div>
        )
    }

    const body = (
        <>
            {folds ? <Chevron className="h-3.5 w-3.5 shrink-0" /> : inset && <span className="w-3.5 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {countMark}
        </>
    )

    if (!folds) {
        return (
            <div {...rest} className={shell}>
                {body}
                {actionsMark}
            </div>
        )
    }

    // A button cannot hold other buttons, so with actions the header is a row and the fold is one part of it.
    if (actionsMark) {
        return (
            <div {...rest} className={cn(shell, 'pr-1', !selected && PANEL_HOVER)}>
                <button
                    type="button"
                    className="flex h-full min-w-0 flex-1 items-center gap-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-expanded={expanded}
                    onClick={onToggle}
                >
                    {body}
                </button>
                {actionsMark}
            </div>
        )
    }

    return (
        <div {...rest}>
            <button
                type="button"
                className={cn(shell, !selected && PANEL_HOVER)}
                aria-expanded={expanded}
                onClick={onToggle}
            >
                {body}
            </button>
        </div>
    )
}

// Out of sight the buttons stay in the tab order, so the Tab key can walk from a row into them.
const ROW_ACTIONS_SHOW =
    'group-hover/row:not-sr-only group-focus-visible/row:not-sr-only group-has-[:focus-visible]/row:not-sr-only group-has-[[data-state=open]]/row:not-sr-only [@media(hover:none)]:group-data-[selected=true]/row:not-sr-only'
const ROW_META_GIVES_WAY =
    'group-hover/row:hidden group-focus-visible/row:hidden group-has-[:focus-visible]/row:hidden group-has-[[data-state=open]]/row:hidden [@media(hover:none)]:group-data-[selected=true]/row:hidden'

type PanelRowProps = {
    title: ReactNode
    onSelect: () => void
    selected?: boolean
    highlighted?: boolean
    /** Before the title: a number, an avatar. */
    leading?: ReactNode
    /** Right after the title: a status mark. */
    badge?: ReactNode
    /** At the end of the first line: a date, a count. Steps aside while `actions` show. */
    meta?: ReactNode
    /**
     * The row's buttons. They show under the pointer and on keyboard focus; where there is no
     * pointer to hover with, on the selected row.
     */
    actions?: ReactNode
    /** After the row's lines, level with their middle and always in view: a switch. */
    trailing?: ReactNode
    /** A second, quieter line. */
    secondary?: ReactNode
    /** Whatever else the row holds, under those lines: text that runs on, a list of tags. */
    children?: ReactNode
    /** Lets a long title run onto more lines rather than be cut short. Not for a row with `actions`. */
    wrapTitle?: boolean
    titleClassName?: string
    tooltip?: string
} & Omit<ComponentProps<'div'>, 'title' | 'children' | 'onSelect'>

export function PanelRow({
    title,
    onSelect,
    selected,
    highlighted,
    leading,
    badge,
    meta,
    actions,
    trailing,
    secondary,
    children,
    wrapTitle,
    titleClassName,
    tooltip,
    className,
    ...rest
}: PanelRowProps) {
    return (
        <div
            {...rest}
            role="button"
            tabIndex={0}
            title={tooltip}
            data-selected={selected ? 'true' : undefined}
            className={cn(
                'group/row flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                selected ? cn(SELECTED, '[&>[data-row-number]]:text-foreground') : PANEL_HOVER,
                highlighted && 'ring-2 ring-ring',
                className
            )}
            onClick={onSelect}
            onKeyDown={(event) => {
                // A key pressed on one of the row's own buttons is that button's.
                if (event.target !== event.currentTarget) return
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                onSelect()
            }}
        >
            {leading}
            <div className="min-w-0 flex-1">
                <div className={cn('flex gap-2', wrapTitle ? 'min-h-5 items-start' : 'h-5 items-center')}>
                    <div className={cn('flex min-w-0 flex-1 gap-1.5', wrapTitle ? 'items-start' : 'items-center')}>
                        <span className={cn(wrapTitle ? 'min-w-0 break-words' : 'truncate', titleClassName)}>
                            {title}
                        </span>
                        {wrapTitle && badge ? <span className="flex h-5 shrink-0 items-center">{badge}</span> : badge}
                    </div>
                    {meta !== undefined && meta !== null && (
                        <span
                            className={cn(
                                'flex shrink-0 items-center text-xs tabular-nums text-muted-foreground',
                                wrapTitle && 'h-5',
                                actions && ROW_META_GIVES_WAY
                            )}
                        >
                            {meta}
                        </span>
                    )}
                    {actions && (
                        <div
                            className={cn('sr-only flex shrink-0 items-center gap-0.5', ROW_ACTIONS_SHOW)}
                            onClick={(event) => event.stopPropagation()}
                        >
                            {actions}
                        </div>
                    )}
                </div>
                {secondary !== undefined && secondary !== null && (
                    <div className="truncate text-xs leading-5 text-muted-foreground">{secondary}</div>
                )}
                {children}
            </div>
            {trailing && (
                <div className="flex shrink-0 items-center" onClick={(event) => event.stopPropagation()}>
                    {trailing}
                </div>
            )}
        </div>
    )
}

/** A row's number, in a column wide enough for the longest number in the list. */
export function PanelRowNumber({ value, digits }: { value: number; digits: number }) {
    return (
        <span
            data-row-number="true"
            className="shrink-0 text-right text-xs tabular-nums text-muted-foreground"
            style={{ width: `${Math.max(2, digits)}ch` }}
        >
            {value}
        </span>
    )
}

export function PanelRowAction({
    label,
    onClick,
    danger,
    disabled,
    children,
}: {
    label: string
    onClick: () => void
    danger?: boolean
    disabled?: boolean
    children: ReactNode
}) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            disabled={disabled}
            className={cn(
                'flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:h-3.5 [&_svg]:w-3.5',
                danger ? 'hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-foreground/[0.08] hover:text-foreground'
            )}
            onClick={onClick}
        >
            {children}
        </button>
    )
}

export function PanelLoading({ label }: { label: string }) {
    return (
        <div role="status" className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {label}
        </div>
    )
}

export function PanelEmpty({
    icon,
    title,
    description,
    action,
}: {
    icon?: ReactNode
    title?: ReactNode
    description?: ReactNode
    action?: ReactNode
}) {
    return (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            {icon && (
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-foreground/[0.05] text-muted-foreground [&_svg]:h-5 [&_svg]:w-5">
                    {icon}
                </div>
            )}
            {title && <div className="text-sm font-medium">{title}</div>}
            {description && <div className="text-xs leading-5 text-muted-foreground">{description}</div>}
            {action && <div className="mt-1">{action}</div>}
        </div>
    )
}

/** A row's date: the time for today, month and day within this year, the full date before that. */
export function formatPanelDate(value: string | Date | null | undefined, locale?: string) {
    if (!value) return ''
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''

    const now = new Date()
    const options: Intl.DateTimeFormatOptions =
        date.toDateString() === now.toDateString()
            ? { hour: '2-digit', minute: '2-digit' }
            : date.getFullYear() === now.getFullYear()
                ? { month: 'numeric', day: 'numeric' }
                : { year: 'numeric', month: 'numeric', day: 'numeric' }
    return new Intl.DateTimeFormat(locale, options).format(date)
}

const PREVIEW_SOURCE_LENGTH = 400
const PREVIEW_LENGTH = 120

/** The start of some Markdown as one line of plain text, for the line under a row's title. */
export function toPreviewLine(markdown: string | null | undefined) {
    if (!markdown) return ''
    return markdownToPlainText(markdown.slice(0, PREVIEW_SOURCE_LENGTH))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, PREVIEW_LENGTH)
}
