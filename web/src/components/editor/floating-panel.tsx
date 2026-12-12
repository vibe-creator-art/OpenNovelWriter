'use client'

import type { ComponentProps, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-is-mobile'
import { cn } from '@/lib/utils'

// The panel a row of the editor's left panel opens beside it: a term, a snippet, an outline.
// Top to bottom it is a bar (what kind of thing this is, its buttons), a title set in the
// manuscript's serif, the content, and a footer.

/** The box of the left panel: the floating panel sits against its right edge and is as tall. */
type FloatingPanelAnchor = { top: number; right: number; height: number }

type FloatingPanelProps = {
    anchorRect: FloatingPanelAnchor
    /** Names the panel for assistive technology. */
    label: string
    /** On a phone the panel covers the screen, and a bar with this label leads back to the list. */
    backLabel: string
    onClose: () => void
    children: ReactNode
} & Omit<ComponentProps<'div'>, 'children' | 'className' | 'style' | 'role'>

export function FloatingPanel({ anchorRect, label, backLabel, onClose, children, ...rest }: FloatingPanelProps) {
    const isMobile = useIsMobile()
    if (typeof window === 'undefined') return null

    return createPortal(
        <div
            {...rest}
            className="fixed z-50"
            style={isMobile ? { inset: 0 } : {
                top: Math.max(8, anchorRect.top),
                left: anchorRect.right,
                height: Math.max(200, anchorRect.height),
                width: Math.min(560, Math.max(320, window.innerWidth - anchorRect.right - 12)),
            }}
            role="dialog"
            aria-label={label}
        >
            <div className="onw-floating-panel flex h-full w-full flex-col overflow-hidden rounded-xl border bg-card max-md:rounded-none max-md:border-0 max-md:pb-[env(safe-area-inset-bottom)]">
                <div className="flex shrink-0 items-center border-b px-2 pt-[env(safe-area-inset-top)] md:hidden">
                    <Button type="button" variant="ghost" className="min-h-11 gap-1 px-2" onClick={onClose}>
                        <ChevronLeft className="size-5" />
                        {backLabel}
                    </Button>
                </div>
                {children}
            </div>
        </div>,
        document.body
    )
}

/**
 * What changes when another row is picked while the panel stays open. Give it the row's id as
 * `key`, and the new content settles in without the panel itself moving.
 */
export function FloatingPanelBody({ className, ...props }: ComponentProps<'div'>) {
    return <div {...props} className={cn('onw-floating-panel-body flex min-h-0 flex-1 flex-col', className)} />
}

/** The small vermilion line over a title that says what kind of thing is open. */
export const FLOATING_PANEL_KICKER = 'text-xs uppercase tracking-[0.3em] text-vermilion'

type FloatingPanelBarProps = {
    /** What is open: "Snippet", a term's category. Style plain text with `FLOATING_PANEL_KICKER`. */
    kicker: ReactNode
    /** A quiet note after it: a date, whether the text is saved. */
    meta?: ReactNode
    /** Icon buttons, before the close button. */
    actions?: ReactNode
    onClose: () => void
    closeLabel: string
}

export function FloatingPanelBar({ kicker, meta, actions, onClose, closeLabel }: FloatingPanelBarProps) {
    return (
        <div className="flex h-11 shrink-0 items-center gap-2 pl-5 pr-2.5 pt-1.5 max-md:pl-4">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {kicker}
                {meta !== undefined && meta !== null && (
                    <span className="min-w-0 truncate text-xs text-muted-foreground/70">{meta}</span>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
                {actions}
                <FloatingPanelBarButton label={closeLabel} className="max-md:hidden" onClick={onClose}>
                    <X className="h-4 w-4" />
                </FloatingPanelBarButton>
            </div>
        </div>
    )
}

type FloatingPanelBarButtonProps = { label: string } & Omit<ComponentProps<typeof Button>, 'variant' | 'size' | 'aria-label' | 'title'>

/** An icon button of the bar. */
export function FloatingPanelBarButton({ label, className, type = 'button', ...props }: FloatingPanelBarButtonProps) {
    return (
        <Button
            {...props}
            type={type}
            variant="ghost"
            size="icon"
            className={cn('h-8 w-8 text-muted-foreground hover:text-foreground max-md:size-11', className)}
            aria-label={label}
            title={label}
        />
    )
}

const TITLE = 'onw-title-serif text-[1.75rem] font-medium leading-tight'

/** A title that is edited in place. It reaches a little past the text on both sides, as the write view's titles do. */
export function FloatingPanelTitleInput({ className, ...props }: ComponentProps<'input'>) {
    return (
        <input
            {...props}
            className={cn(
                TITLE,
                '-mx-2 block w-[calc(100%+1rem)] min-w-0 rounded bg-transparent px-2 py-1 outline-none transition-colors',
                'placeholder:text-muted-foreground/60 hover:bg-muted/30 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring',
                className
            )}
        />
    )
}

/** A title that only reads. */
export function FloatingPanelTitle({ className, ...props }: ComponentProps<'div'>) {
    return <div {...props} className={cn(TITLE, 'truncate py-1', className)} />
}

export function FloatingPanelFooter({ info, children }: { info?: ReactNode; children?: ReactNode }) {
    return (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-1.5 text-xs text-muted-foreground max-md:flex-wrap">
            <div className="flex min-w-0 items-center gap-2 tabular-nums">{info}</div>
            <div className="flex shrink-0 items-center gap-0.5">{children}</div>
        </div>
    )
}

export function FloatingPanelFooterButton({ className, type = 'button', ...props }: Omit<ComponentProps<typeof Button>, 'variant' | 'size'>) {
    return (
        <Button
            {...props}
            type={type}
            variant="ghost"
            size="sm"
            className={cn('h-7 gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground max-md:h-9', className)}
        />
    )
}
