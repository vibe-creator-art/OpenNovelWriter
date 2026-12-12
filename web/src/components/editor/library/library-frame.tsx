'use client'

import type { ComponentProps, ReactNode } from 'react'
import { AlertTriangle, ArrowUpCircle, Check, Loader2, Lock, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'
import { NoteEditor } from '@/components/editor/note-editor/note-editor'
import { PanelEmpty, PanelRow, PanelScroll, PanelSectionHeader, PanelToolbar } from '@/components/editor/panel-list'

// The frame the Prompts, Skills and Agent tabs share: the library's list on the left, the open
// item on the right under its name. Colour is kept for what is selected, switched on or current,
// and for telling the categories apart.

export type LibraryTone = 'indigo' | 'cyan' | 'green' | 'amber' | 'neutral'

const TONE_CLASS: Record<LibraryTone, string> = {
    indigo: 'bg-ss-accent/12 text-ss-accent',
    cyan: 'bg-ss-accent-2/12 text-ss-accent-2',
    green: 'bg-ss-starts/12 text-ss-starts',
    amber: 'bg-ss-episodes/14 text-ss-episodes',
    neutral: 'bg-foreground/[0.06] text-muted-foreground',
}

/** The colour each kind of prompt and skill is marked with, the same in both libraries. */
export const LIBRARY_CATEGORY_TONE: Record<string, LibraryTone> = {
    chapter_continuation: 'indigo',
    chapter_action: 'cyan',
    ai_chat: 'green',
    component: 'amber',
}

/** A category's icon on a tile of the category's colour. */
export function LibraryMark({ icon: Icon, tone = 'neutral', size = 'sm' }: {
    icon: LucideIcon
    tone?: LibraryTone
    size?: 'sm' | 'md'
}) {
    return (
        <span
            aria-hidden
            className={cn(
                'flex shrink-0 items-center justify-center',
                size === 'sm' ? 'h-[18px] w-[18px] rounded-[5px]' : 'h-7 w-7 rounded-md',
                TONE_CLASS[tone]
            )}
        >
            <Icon className={size === 'sm' ? 'h-3 w-3' : 'h-4 w-4'} />
        </span>
    )
}

export function LibraryLayout({ children }: { children: ReactNode }) {
    return <div className="flex h-full min-h-0 w-full min-w-0 overflow-hidden">{children}</div>
}

/** The list side: a toolbar, the list, and room at the foot for what the library can take in from outside. */
export function LibrarySidebar({ toolbar, error, footer, children }: {
    toolbar: ReactNode
    error?: string | null
    footer?: ReactNode
    children: ReactNode
}) {
    return (
        <section className="flex w-[320px] min-w-0 shrink-0 flex-col border-r bg-card">
            <PanelToolbar error={error}>{toolbar}</PanelToolbar>
            <PanelScroll className="space-y-2">{children}</PanelScroll>
            {footer && (
                <div className="onw-editor-scrollbar max-h-[50%] shrink-0 space-y-0.5 overflow-y-auto border-t p-2">
                    {footer}
                </div>
            )}
        </section>
    )
}

/**
 * Folds its content away with a short slide. The content stays in the page while folded, so it is
 * made inert there: nothing in it can be reached by Tab.
 */
export function LibraryCollapse({ open, children }: { open: boolean; children: ReactNode }) {
    return (
        <div
            inert={!open}
            className={cn(
                'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
                open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            )}
        >
            {/* The side padding leaves a row's focus ring room inside the clipping box. */}
            <div className="-mx-1 min-h-0 overflow-hidden px-1">
                <div className="space-y-px py-0.5">{children}</div>
            </div>
        </div>
    )
}

/** One folding group of the list: a category, the presets on offer. */
export function LibrarySection({ icon, tone, label, count, expanded, onToggle, actions, children }: {
    icon: LucideIcon
    tone?: LibraryTone
    label: string
    count?: ReactNode
    expanded: boolean
    onToggle: () => void
    actions?: ReactNode
    children: ReactNode
}) {
    return (
        <section>
            <PanelSectionHeader
                label={
                    <span className="flex min-w-0 items-center gap-1.5">
                        <LibraryMark icon={icon} tone={tone} />
                        <span className="truncate">{label}</span>
                    </span>
                }
                count={count}
                expanded={expanded}
                onToggle={onToggle}
                actions={actions}
            />
            <LibraryCollapse open={expanded}>{children}</LibraryCollapse>
        </section>
    )
}

export function LibrarySectionEmpty({ children }: { children: ReactNode }) {
    return <div className="px-2 py-1.5 text-xs text-muted-foreground/70">{children}</div>
}

/** A small button in a section header. */
export function LibraryHeaderAction({ label, onClick, disabled, children }: {
    label: string
    onClick?: () => void
    disabled?: boolean
    children: ReactNode
}) {
    return (
        <button
            type="button"
            title={label}
            aria-label={label}
            disabled={disabled}
            className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground/70 outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:h-3.5 [&_svg]:w-3.5"
            onClick={onClick}
        >
            {children}
        </button>
    )
}

/** What the open row of a list wears, on a row that is `relative`: the accent's tint and a bar at its left edge. */
export const LIBRARY_ROW_SELECTED =
    'bg-ss-accent-soft before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-ss-accent'

/** A row of the library's list. The open one carries the accent. */
export function LibraryRow({ selected, className, ...props }: ComponentProps<typeof PanelRow>) {
    return <PanelRow {...props} selected={selected} className={cn('relative', selected && LIBRARY_ROW_SELECTED, className)} />
}

/** A mark after a row's title that says the item came from an official preset and cannot be edited. */
export function LibraryLockMark({ label }: { label: string }) {
    return (
        <span title={label} aria-label={label} className="flex shrink-0 text-muted-foreground/60">
            <Lock className="h-3 w-3" />
        </span>
    )
}

/** On/off for one item, in the accent when on. */
export function LibrarySwitch({ checked, size = 'sm', className, ...props }: ComponentProps<typeof Switch>) {
    return <Switch {...props} checked={checked} size={size} className={cn(checked && 'bg-ss-accent', className)} />
}

export type LibrarySegmentOption<Value extends string> = {
    value: Value
    label: string
    icon?: LucideIcon
}

/** A choice among a few options that are all in view: the chosen one sits raised on the track. */
export function LibrarySegment<Value extends string>({ options, value, onChange, disabled, size = 'sm', fill, className, 'aria-label': ariaLabel }: {
    options: readonly LibrarySegmentOption<Value>[]
    value: Value
    onChange: (value: Value) => void
    disabled?: boolean
    /** `md` for a control that stands on a line of its own. */
    size?: 'sm' | 'md'
    /** Takes the full width: each option gets what its label needs, and an equal share of what is left. */
    fill?: boolean
    className?: string
    'aria-label'?: string
}) {
    return (
        <div
            role="group"
            aria-label={ariaLabel}
            className={cn('rounded-md bg-foreground/[0.06] p-0.5', fill ? 'flex w-full' : 'inline-flex shrink-0', disabled && 'opacity-60', className)}
        >
            {options.map((option) => {
                const Icon = option.icon
                const active = option.value === value
                return (
                    <button
                        key={option.value}
                        type="button"
                        disabled={disabled}
                        aria-pressed={active}
                        className={cn(
                            'flex min-w-0 items-center justify-center gap-1.5 rounded text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                            size === 'sm' ? 'h-6 px-2.5' : 'h-7 px-3',
                            fill && 'flex-auto',
                            active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground enabled:hover:text-foreground'
                        )}
                        onClick={() => onChange(option.value)}
                    >
                        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
                        <span className="truncate">{option.label}</span>
                    </button>
                )
            })}
        </div>
    )
}

/** The item side. */
export function LibraryDetail({ children }: { children: ReactNode }) {
    return <section className="flex min-w-0 flex-1 flex-col">{children}</section>
}

/** How wide the item's column runs: `doc` for a page of text, `wide` for a workbench of panels. */
export type LibraryWidth = 'doc' | 'wide'

/** The `doc` column in pixels: a line of about 45 Chinese characters, or 90 of English. */
const DOC_COLUMN = 720

const WIDTH_CLASS: Record<LibraryWidth, string> = {
    doc: 'max-w-[720px]',
    wide: 'max-w-[1280px]',
}

/** The centred column the header and the body both sit in, so a title lines up with what is under it. */
export function LibraryColumn({ width, className, children }: {
    width: LibraryWidth
    className?: string
    children: ReactNode
}) {
    return <div className={cn('mx-auto w-full px-6', WIDTH_CLASS[width], className)}>{children}</div>
}

// A strip that does not scroll keeps room for a scrollbar all the same; otherwise its column
// would sit a few pixels to the right of the scrolling body's. The room is as wide as the body's
// own scrollbar, so the strip takes that scrollbar's class too.
const STILL_STRIP = 'onw-editor-scrollbar shrink-0 overflow-hidden [scrollbar-gutter:stable]'

/**
 * The item's header: its name, what state it is in, what can be done with it. The bottom line is
 * drawn inside the box so that a tab's underline can lie on top of it.
 */
export function LibraryHeader({ width, title, status, actions, description, meta, tabs }: {
    width: LibraryWidth
    title: ReactNode
    /** Right of the title: whether the last change is saved. */
    status?: ReactNode
    /** After the status: the item's switch and menu. */
    actions?: ReactNode
    /** Under the title: one line about the item. */
    description?: ReactNode
    /** Under those: small labels for the item's category and origin. */
    meta?: ReactNode
    tabs?: ReactNode
}) {
    return (
        <header className={cn(STILL_STRIP, 'shadow-[inset_0_-1px_0_var(--border)]')}>
            <LibraryColumn width={width} className={cn('pt-4', tabs ? 'pb-0' : 'pb-3.5')}>
                <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">{title}</div>
                    {status}
                    {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
                </div>
                {description}
                {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5">{meta}</div>}
                {tabs && <div className="mt-3">{tabs}</div>}
            </LibraryColumn>
        </header>
    )
}

const FIELD_AS_TEXT =
    '-ml-2 block w-[calc(100%+0.5rem)] min-w-0 rounded-md bg-transparent px-2 outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground/60 enabled:hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor]'

/** The item's name, set as a heading and edited in place. */
export function LibraryTitleInput({ className, ...props }: ComponentProps<'input'>) {
    return <input {...props} className={cn(FIELD_AS_TEXT, 'h-9 text-lg font-semibold', className)} />
}

/** A heading for a page that has no name to edit. */
export function LibraryTitle({ children }: { children: ReactNode }) {
    return <h2 className="flex h-9 items-center truncate text-lg font-semibold">{children}</h2>
}

/** The line under the name, edited in place. */
export function LibraryDescriptionInput({ className, ...props }: ComponentProps<'input'>) {
    return <input {...props} className={cn(FIELD_AS_TEXT, 'mt-0.5 h-7 text-sm text-muted-foreground', className)} />
}

export type LibrarySaveState = 'idle' | 'saving' | 'saved' | 'error'

export function LibrarySaveStatus({ state, label }: { state: LibrarySaveState; label: string }) {
    if (!label) return null
    return (
        <span
            role="status"
            className={cn(
                'flex shrink-0 items-center gap-1 text-xs',
                state === 'error' ? 'text-destructive' : 'text-muted-foreground'
            )}
        >
            {state === 'saving' && <Loader2 className="h-3 w-3 animate-spin" />}
            {state === 'saved' && <Check className="h-3 w-3" />}
            {state === 'error' && <AlertTriangle className="h-3 w-3" />}
            {label}
        </span>
    )
}

const CHIP = 'inline-flex h-6 max-w-full shrink-0 items-center gap-1 rounded-md px-2 text-xs [&_svg]:h-3 [&_svg]:w-3 [&_svg]:shrink-0'

/** A small label in the header's meta line. */
export function LibraryChip({ tone = 'neutral', className, children, ...props }: ComponentProps<'span'> & {
    tone?: LibraryTone
}) {
    return (
        <span {...props} className={cn(CHIP, TONE_CLASS[tone], className)}>
            {children}
        </span>
    )
}

/** A label of the meta line that does something when pressed. */
export function LibraryChipButton({ tone = 'neutral', className, children, ...props }: ComponentProps<'button'> & {
    tone?: LibraryTone
}) {
    return (
        <button
            type="button"
            {...props}
            className={cn(
                CHIP,
                TONE_CLASS[tone],
                'outline-none transition-[filter,box-shadow] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60 dark:hover:brightness-125',
                className
            )}
        >
            {children}
        </button>
    )
}

/**
 * For an item cloned from an official preset, which cannot be edited: where it came from, the way
 * to an editable copy, and the newer version when the preset has moved on.
 */
export function LibraryPresetSource({ label, hint, cloneLabel, onClone, updateLabel, onUpdate }: {
    label: string
    /** The longer explanation, shown on hover. */
    hint: string
    cloneLabel: string
    onClone: () => void
    /** Leave out when the preset has no newer version. */
    updateLabel?: string
    onUpdate?: () => void
}) {
    return (
        <>
            <LibraryChip title={hint}>
                <Lock />
                {label}
            </LibraryChip>
            <LibraryChipButton onClick={onClone}>{cloneLabel}</LibraryChipButton>
            {updateLabel && onUpdate && (
                <LibraryChipButton tone="indigo" onClick={onUpdate}>
                    <ArrowUpCircle />
                    {updateLabel}
                </LibraryChipButton>
            )}
        </>
    )
}

export type LibraryTabItem<Tab extends string> = {
    id: Tab
    label: string
    count?: number
}

/** The header's tabs. Each underline is as wide as its label and lies on the header's bottom line. */
export function LibraryTabs<Tab extends string>({ tabs, value, onChange }: {
    tabs: LibraryTabItem<Tab>[]
    value: Tab
    onChange: (tab: Tab) => void
}) {
    return (
        <div role="tablist" className="flex gap-5">
            {tabs.map((tab) => {
                const active = tab.id === value
                return (
                    <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => onChange(tab.id)}
                        className={cn(
                            'flex items-center gap-1.5 border-b-2 px-0.5 pb-2.5 pt-1 text-sm font-medium outline-none transition-colors focus-visible:text-foreground',
                            active
                                ? 'border-ss-accent text-foreground'
                                : 'border-transparent text-muted-foreground hover:border-foreground/20 hover:text-foreground focus-visible:border-foreground/20'
                        )}
                    >
                        {tab.label}
                        {tab.count ? (
                            <span className="text-xs font-normal tabular-nums text-muted-foreground">{tab.count}</span>
                        ) : null}
                    </button>
                )
            })}
        </div>
    )
}

/** Where the item's content scrolls, under the header. */
export function LibraryBody({ width, className, children }: {
    width: LibraryWidth
    className?: string
    children: ReactNode
}) {
    return (
        <div className="onw-editor-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
            <LibraryColumn width={width} className={cn('py-5', className)}>
                {children}
            </LibraryColumn>
        </div>
    )
}

const NOTICE_CLASS = {
    warning: 'border-ss-episodes/30 bg-ss-episodes/10 text-ss-episodes-text',
    danger: 'border-destructive/30 bg-destructive/5 text-destructive',
}

/** A boxed message in the body: something is missing, something failed. */
export function LibraryNotice({ tone, title, className, children }: {
    tone: keyof typeof NOTICE_CLASS
    title?: ReactNode
    className?: string
    children?: ReactNode
}) {
    return (
        <div className={cn('space-y-1.5 rounded-lg border px-3 py-2.5 text-sm', NOTICE_CLASS[tone], className)}>
            {title && <div className="font-medium">{title}</div>}
            {children}
        </div>
    )
}

/** Stands in the body where a list would be when it has nothing in it. */
export function LibraryEmptyBox({ children }: { children: ReactNode }) {
    return (
        <div className="rounded-lg border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">{children}</div>
    )
}

/**
 * The body of an item that is one Markdown file, shown formatted and edited that way. It is as
 * wide as the pane, so its scrollbar is the pane's, and it keeps its text in the header's column.
 * The file's name and size ride at the end of the editor's toolbar.
 */
export function LibraryDocEditor({ fileName, countLabel, value, onChange, readOnly, placeholder }: {
    fileName: string
    countLabel: string
    /** The file's Markdown. */
    value: string
    onChange: (value: string) => void
    readOnly?: boolean
    placeholder?: string
}) {
    return (
        <NoteEditor
            bare
            column={DOC_COLUMN}
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            placeholder={placeholder}
            className="min-h-0 flex-1"
            toolbarEnd={
                <span className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground/80">
                    <span className="font-mono">{fileName}</span>
                    <span className="tabular-nums">{countLabel}</span>
                </span>
            }
        />
    )
}

/** Fills the item side when nothing is open. */
export function LibraryEmptyDetail(props: ComponentProps<typeof PanelEmpty>) {
    return (
        <div className="flex flex-1 items-center justify-center">
            <PanelEmpty {...props} />
        </div>
    )
}

const SKELETON = 'animate-pulse rounded-md bg-muted/60 motion-reduce:animate-none'

/** Stands in for the whole tab while its library loads: same layout, nothing to read yet. */
export function LibrarySkeleton({ label, width }: { label: string; width: LibraryWidth }) {
    return (
        <LibraryLayout>
            <section role="status" className="flex w-[320px] shrink-0 flex-col border-r bg-card">
                <span className="sr-only">{label}</span>
                <div aria-hidden className="border-b p-2">
                    <div className={cn(SKELETON, 'h-8')} />
                </div>
                <div aria-hidden className="space-y-2 p-2">
                    {['w-24', 'w-full', 'w-full', 'w-20', 'w-full', 'w-full', 'w-full'].map((rowWidth, index) => (
                        <div key={index} className={cn(SKELETON, rowWidth, rowWidth === 'w-full' ? 'h-9' : 'h-5')} />
                    ))}
                </div>
            </section>
            <section aria-hidden className="min-w-0 flex-1">
                <div className="shadow-[inset_0_-1px_0_var(--border)]">
                    <LibraryColumn width={width} className="space-y-3 pb-4 pt-5">
                        <div className={cn(SKELETON, 'h-7 w-64')} />
                        <div className={cn(SKELETON, 'h-4 w-96 max-w-full')} />
                    </LibraryColumn>
                </div>
                <LibraryColumn width={width} className="space-y-3 py-6">
                    <div className={cn(SKELETON, 'h-4 w-full')} />
                    <div className={cn(SKELETON, 'h-4 w-11/12')} />
                    <div className={cn(SKELETON, 'h-4 w-4/5')} />
                    <div className={cn(SKELETON, 'h-4 w-2/3')} />
                </LibraryColumn>
            </section>
        </LibraryLayout>
    )
}
