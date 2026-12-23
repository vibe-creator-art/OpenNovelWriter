'use client'

import { createContext, useContext, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpCircle, Check, ChevronLeft, Loader2, Lock, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-is-mobile'
import { useStartAtTop } from '@/hooks/use-start-at-top'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { NoteEditor } from '@/components/editor/note-editor/note-editor'
import { PanelEmpty, PanelRow, PanelScroll, PanelSectionHeader, PanelToolbar } from '@/components/editor/panel-list'

// The frame the Prompts, Skills and Agent tabs share: the library's list on the left, the open
// item on the right under its name; on a phone, one or the other. Colour is kept for what is
// selected, switched on or current, and for telling the categories apart.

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

type LibraryLayoutProps = {
    /** Whether a phone shows the open item. Without it, the list. */
    itemOpen?: boolean
    /** On a phone, the way from the item back to the list. */
    backLabel?: string
    onBack?: () => void
    /** What went wrong last, as the list's toolbar has it: a phone says it over the item as well. */
    error?: string | null
    /** From useItemKey: the item side starts at its top whenever this changes. */
    itemKey?: number
}

const LibraryLayoutContext = createContext<LibraryLayoutProps>({})

/**
 * The list, and the open item beside it. A phone has room for only one of them. Both stay in the
 * page all the same, so the list keeps its place and an edit goes on being saved.
 */
export function LibraryLayout({ children, ...props }: LibraryLayoutProps & { children: ReactNode }) {
    return (
        <LibraryLayoutContext.Provider value={props}>
            <div
                className={cn(
                    'flex h-full min-h-0 w-full min-w-0 overflow-hidden max-md:[&>section]:w-full max-md:[&>section]:border-r-0',
                    props.itemOpen ? 'max-md:[&>section:first-child]:hidden' : 'max-md:[&>section:last-child]:hidden'
                )}
            >
                {children}
            </div>
        </LibraryLayoutContext.Provider>
    )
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
function LibraryCollapse({ open, children }: { open: boolean; children: ReactNode }) {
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
                className="max-md:h-10"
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
            className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground/70 outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 max-md:size-10 [&_svg]:h-3.5 [&_svg]:w-3.5 max-md:[&_svg]:size-4"
            onClick={onClick}
        >
            {children}
        </button>
    )
}

/** What the open row of a list wears, on a row that is `relative`: the accent's tint and a bar at its left edge. */
export const LIBRARY_ROW_SELECTED =
    'bg-ss-accent-soft before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-ss-accent'

/**
 * A row of the library's list. The open one carries the accent. On a phone a long title is shown in
 * full, for there is no pointer to rest on it, and the row's buttons are left to the item's own page.
 */
export function LibraryRow({ selected, className, actions, ...props }: ComponentProps<typeof PanelRow>) {
    const isMobile = useIsMobile()
    return (
        <PanelRow
            {...props}
            selected={selected}
            wrapTitle={isMobile}
            actions={isMobile ? undefined : actions}
            className={cn('relative max-md:min-h-11', selected && LIBRARY_ROW_SELECTED, className)}
        />
    )
}

/** A mark after a row's title that says the item came from an official preset and cannot be edited. */
export function LibraryLockMark({ label }: { label: string }) {
    return (
        <span title={label} aria-label={label} className="flex shrink-0 text-muted-foreground/60">
            <Lock className="h-3 w-3" />
        </span>
    )
}

/** On/off for one item, in the accent when on. On a phone it is the large one, and a tap just beside it counts. */
export function LibrarySwitch({ checked, size = 'sm', className, ...props }: ComponentProps<typeof Switch>) {
    const isMobile = useIsMobile()
    return (
        <Switch
            {...props}
            checked={checked}
            size={isMobile ? 'default' : size}
            className={cn('max-md:relative max-md:after:absolute max-md:after:-inset-2.5', checked && 'bg-ss-accent', className)}
        />
    )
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
                            'max-md:h-10 max-md:min-w-10',
                            fill && 'flex-auto max-md:gap-1 max-md:px-1',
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

// On a phone every button, menu and field of the item side is large enough to tap, whatever size it
// has for a mouse. A Button and a SelectTrigger both say their size in `data-size`.
const TAP_SIZE =
    'max-md:[&_:is([data-size],[data-slot=input])]:min-h-10 max-md:[&_[data-size^=icon]]:min-w-10'

/** For a menu opened from these tabs, which lies outside them: on a phone its lines are large enough to tap. */
export const LIBRARY_MENU = 'max-md:[&_:is([role^=menuitem],[role=option])]:min-h-10'

/** The item side. A phone scrolls it as one page, header and all, under the header's bar. */
export function LibraryDetail({ itemId, children }: {
    /** Where one item can lead to another: tells them apart, so that the other one starts at its top too. */
    itemId?: string
    children: ReactNode
}) {
    const { itemOpen } = useContext(LibraryLayoutContext)
    const ref = useRef<HTMLElement>(null)

    // On a phone an item starts at its top, wherever the one before it was left.
    useLayoutEffect(() => {
        if (itemOpen) ref.current?.scrollTo(0, 0)
    }, [itemId, itemOpen])

    return (
        <section
            ref={ref}
            className={cn(
                'onw-editor-scrollbar flex min-w-0 flex-1 flex-col max-md:scroll-pt-14 max-md:overflow-y-auto max-md:overscroll-contain max-md:pb-[env(safe-area-inset-bottom)]',
                TAP_SIZE
            )}
        >
            {children}
        </section>
    )
}

/** How wide the item's column runs: `doc` for a page of text, `wide` for a workbench of panels. */
type LibraryWidth = 'doc' | 'wide'

/** The `doc` column in pixels: a line of about 45 Chinese characters, or 90 of English. */
const DOC_COLUMN = 720

const WIDTH_CLASS: Record<LibraryWidth, string> = {
    doc: 'max-w-[720px]',
    wide: 'max-w-[1280px]',
}

/** The centred column the header and the body both sit in, so a title lines up with what is under it. */
function LibraryColumn({ width, className, children }: {
    width: LibraryWidth
    className?: string
    children: ReactNode
}) {
    return <div className={cn('mx-auto w-full px-6 max-md:max-w-none max-md:px-4', WIDTH_CLASS[width], className)}>{children}</div>
}

// A strip that does not scroll keeps room for a scrollbar all the same; otherwise its column
// would sit a few pixels to the right of the scrolling body's. The room is as wide as the body's
// own scrollbar, so the strip takes that scrollbar's class too. On a phone the strip scrolls with
// the body, and there is nothing to line up.
const STILL_STRIP = 'onw-editor-scrollbar shrink-0 overflow-hidden [scrollbar-gutter:stable] max-md:[scrollbar-gutter:auto]'

/**
 * On a phone, over an item that scrolls away under it: the way back to the list, and what the
 * header has at its right end elsewhere. LibraryDocEditor's toolbar stops right below, at this height.
 */
function LibraryPhoneBar({ children }: { children: ReactNode }) {
    const { backLabel, onBack } = useContext(LibraryLayoutContext)
    return (
        <div className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background px-2">
            <Button type="button" variant="ghost" className="min-w-0 shrink gap-1 px-2 has-[>svg]:px-2" onClick={onBack}>
                <ChevronLeft className="size-5" />
                <span className="truncate">{backLabel}</span>
            </Button>
            <div className="flex shrink-0 items-center gap-2">{children}</div>
        </div>
    )
}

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
    const isMobile = useIsMobile()
    const { error } = useContext(LibraryLayoutContext)
    const end = (
        <>
            {status}
            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </>
    )

    return (
        <>
            {isMobile && <LibraryPhoneBar>{end}</LibraryPhoneBar>}
            <header className={cn(STILL_STRIP, 'shadow-[inset_0_-1px_0_var(--border)]')}>
                <LibraryColumn width={width} className={cn('pt-4 max-md:pt-3', tabs ? 'pb-0' : 'pb-3.5')}>
                    {isMobile && error && <div className="mb-1 text-xs text-destructive">{error}</div>}
                    <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">{title}</div>
                        {!isMobile && end}
                    </div>
                    {description}
                    {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5 max-md:gap-y-3">{meta}</div>}
                    {tabs && <div className="mt-3 max-md:mt-2">{tabs}</div>}
                </LibraryColumn>
            </header>
        </>
    )
}

const FIELD_AS_TEXT =
    '-ml-2 block w-[calc(100%+0.5rem)] min-w-0 rounded-md bg-transparent px-2 outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground/60 enabled:hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-default disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor]'

type LibraryFieldProps = {
    value: string
    onChange: (event: { target: { value: string } }) => void
    onFocus?: () => void
    onBlur?: () => void
    disabled?: boolean
    placeholder?: string
    'aria-label': string
}

const onOneLine = (text: string) => text.replace(/\s*\n\s*/g, ' ')

/**
 * A line of text, edited in place. A phone breaks a long one into lines instead of cutting it off
 * at the edge; it is one line of text all the same, and the return key ends the edit.
 */
function LibraryField({ className, value, onChange, ...props }: LibraryFieldProps & { className: string }) {
    const isMobile = useIsMobile()
    const text = onOneLine(value)
    if (!isMobile) return <input {...props} value={text} onChange={onChange} className={cn(FIELD_AS_TEXT, className)} />
    return (
        <textarea
            {...props}
            value={text}
            rows={1}
            enterKeyHint="done"
            className={cn(FIELD_AS_TEXT, 'field-sizing-content resize-none overflow-hidden', className)}
            onChange={(event) => onChange({ target: { value: onOneLine(event.target.value) } })}
            onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                event.currentTarget.blur()
            }}
        />
    )
}

/** The item's name, set as a heading and edited in place. */
export function LibraryTitleInput(props: LibraryFieldProps) {
    return <LibraryField {...props} className="h-9 text-lg font-semibold max-md:h-auto max-md:min-h-10 max-md:py-1.5" />
}

/** A heading for a page that has no name to edit. */
export function LibraryTitle({ children }: { children: ReactNode }) {
    return <h2 className="flex h-9 items-center truncate text-lg font-semibold">{children}</h2>
}

/** The line under the name, edited in place. */
export function LibraryDescriptionInput(props: LibraryFieldProps) {
    return <LibraryField {...props} className="mt-0.5 h-7 text-sm text-muted-foreground max-md:mt-0 max-md:h-auto max-md:min-h-10 max-md:py-2" />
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
            {/* A phone has the icon speak for what goes well, and keeps the room for the bar's other parts. */}
            <span className={cn(state !== 'error' && 'max-md:sr-only')}>{label}</span>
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

/** A label of the meta line that does something when pressed. On a phone a tap just above or below it counts too. */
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
                'outline-none transition-[filter,box-shadow] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60 max-md:relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2 dark:hover:brightness-125',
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

type LibraryTabItem<Tab extends string> = {
    id: Tab
    label: string
    count?: number
}

/**
 * The header's tabs. Each underline is as wide as its label and lies on the header's bottom line.
 * On a phone they share the width of the screen, and scroll sideways where that is too little.
 */
export function LibraryTabs<Tab extends string>({ tabs, value, onChange }: {
    tabs: LibraryTabItem<Tab>[]
    value: Tab
    onChange: (tab: Tab) => void
}) {
    return (
        <div role="tablist" className="flex gap-5 max-md:gap-2 max-md:overflow-x-auto max-md:[scrollbar-width:none]">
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
                            'flex items-center gap-1.5 border-b-2 px-0.5 pb-2.5 pt-1 text-sm font-medium outline-none transition-colors focus-visible:text-foreground max-md:min-h-11 max-md:flex-auto max-md:justify-center max-md:whitespace-nowrap',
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

/** Where the item's content scrolls, under the header. On a phone the whole item does. */
export function LibraryBody({ width, className, children }: {
    width: LibraryWidth
    className?: string
    children: ReactNode
}) {
    const { itemKey } = useContext(LibraryLayoutContext)
    const ref = useStartAtTop<HTMLDivElement>(itemKey)

    return (
        <div ref={ref} className="onw-editor-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] max-md:flex-none max-md:overflow-visible">
            <LibraryColumn width={width} className={cn('py-5 max-md:py-4', className)}>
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
 * The file's name and size ride at the end of the editor's toolbar, or above it where that is full.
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
    const { itemKey } = useContext(LibraryLayoutContext)
    const isMobile = useIsMobile()
    const file = (
        <span className="flex items-center gap-2 whitespace-nowrap text-xs text-muted-foreground/80">
            <span className="font-mono">{fileName}</span>
            <span className="tabular-nums">{countLabel}</span>
        </span>
    )
    // The formatting buttons take a phone's whole width.
    const fileAbove = isMobile && !readOnly

    return (
        <>
            {fileAbove && <div className="shrink-0 px-4 pt-3">{file}</div>}
            <NoteEditor
                bare
                column={DOC_COLUMN}
                noteKey={itemKey}
                value={value}
                onChange={onChange}
                readOnly={readOnly}
                placeholder={placeholder}
                // On a phone the text runs to its full length in the item's page, and the toolbar stops under the bar.
                className="min-h-0 flex-1 max-md:flex-[1_0_auto]"
                toolbarClassName="max-md:sticky max-md:top-12 max-md:z-10 max-md:bg-background"
                contentClassName="max-md:overflow-visible"
                toolbarEnd={fileAbove ? undefined : file}
            />
        </>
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
