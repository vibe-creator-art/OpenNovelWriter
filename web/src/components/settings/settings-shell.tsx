'use client'

import type { ReactNode } from 'react'

import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export type SettingsTabItem<Tab extends string> = {
    id: Tab
    label: string
    icon: ReactNode
}

/**
 * The frame both settings dialogs share: a title, a row of tabs, and room below for the open tab.
 * Its height is fixed, because tabs differ in length and a frame that followed its content would
 * resize and re-centre on every switch. The open tab fills the room with a SettingsBody, plus a
 * SettingsFooter when it has actions; `className` sets the dialog's width and height.
 */
export function SettingsDialogShell<Tab extends string>({ title, tabs, activeTab, onTabChange, className, children }: {
    title: string
    tabs: SettingsTabItem<Tab>[]
    activeTab: Tab
    onTabChange: (tab: Tab) => void
    className?: string
    children: ReactNode
}) {
    return (
        <DialogContent className={cn('flex flex-col gap-0 overflow-hidden p-0 md:overflow-hidden', className)}>
            <DialogHeader className="shrink-0 px-4 pt-6 pb-4 pr-12 text-left md:px-6">
                <DialogTitle className="text-xl font-semibold">{title}</DialogTitle>
            </DialogHeader>

            <div className="min-w-0 shrink-0 overflow-x-auto border-b px-4 md:px-6">
                <div role="tablist" className="flex min-w-max gap-1">
                    {tabs.map((tab) => {
                        const active = tab.id === activeTab
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => onTabChange(tab.id)}
                                className={cn(
                                    'flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors md:px-4 [&_svg]:size-4',
                                    active
                                        ? 'border-primary text-primary'
                                        : 'border-transparent text-muted-foreground hover:border-muted-foreground/30 hover:text-foreground'
                                )}
                            >
                                {tab.icon}
                                {tab.label}
                            </button>
                        )
                    })}
                </div>
            </div>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
        </DialogContent>
    )
}

/** Where a tab's content scrolls, so the title and tabs stay put. Key it by tab to start each one at the top. */
export function SettingsBody({ className, children }: { className?: string; children: ReactNode }) {
    return (
        <div
            role="tabpanel"
            className={cn(
                'min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4 [scrollbar-gutter:stable] md:px-6 md:py-5',
                className
            )}
        >
            {children}
        </div>
    )
}

/** A tab's actions, pinned under the body. `status` sits on the left: unsaved changes, or what went wrong. */
export function SettingsFooter({ status, children }: { status?: ReactNode; children: ReactNode }) {
    return (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t px-4 py-3 md:px-6">
            {status && <div className="mr-auto min-w-0 text-sm">{status}</div>}
            {children}
        </div>
    )
}

/** A titled run of settings. */
export function SettingSection({ title, description, action, className, children }: {
    title: string
    description?: ReactNode
    /** At the end of the title's line: the section's own button. */
    action?: ReactNode
    className?: string
    children: ReactNode
}) {
    return (
        <section className={cn('space-y-3', className)}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="text-sm font-semibold">{title}</h3>
                    {description && <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>}
                </div>
                {action && <div className="shrink-0">{action}</div>}
            </div>
            {children}
        </section>
    )
}

/** One bordered list of rows, split by hairlines: rows never wear a box of their own. */
export function SettingGroup({ className, children }: { className?: string; children: ReactNode }) {
    return <div className={cn('divide-y rounded-lg border', className)}>{children}</div>
}

/**
 * One setting: its name and what it does on the left, its control on the right (below, where the
 * dialog is too narrow for both). `children` go under the row, for what belongs to the setting.
 */
export function SettingRow({ label, htmlFor, description, control, dimmed, children }: {
    label: ReactNode
    /** The control's id, so clicking the name reaches it. */
    htmlFor?: string
    description?: ReactNode
    control?: ReactNode
    /** Greyed out: the setting has no effect right now. */
    dimmed?: boolean
    children?: ReactNode
}) {
    return (
        <div className={cn('px-3 py-3', dimmed && 'opacity-50')}>
            {/* A name on its own sits level with its control; with a description under it, the two start at the top. */}
            <div className={cn('flex flex-wrap justify-between gap-x-4 gap-y-2', description ? 'items-start' : 'items-center')}>
                <div className="min-w-[12rem] flex-1 space-y-1">
                    <Label htmlFor={htmlFor} className="text-sm leading-5 font-medium">{label}</Label>
                    {description && <div className="space-y-1 text-xs leading-5 text-muted-foreground">{description}</div>}
                </div>
                {control && <div className="flex shrink-0 items-center">{control}</div>}
            </div>
            {children}
        </div>
    )
}

/** Stands in for a tab's content while it loads for the first time: same footprint, nothing to read yet. */
export function SettingsSkeleton({ label, blocks, className }: {
    /** Read out in place of the blocks. */
    label: string
    /** One Tailwind height class per block. */
    blocks: string[]
    className?: string
}) {
    return (
        <div role="status" className={cn('space-y-4', className)}>
            <span className="sr-only">{label}</span>
            {blocks.map((height, index) => (
                <div key={index} aria-hidden className={cn('animate-pulse rounded-xl bg-muted/60 motion-reduce:animate-none', height)} />
            ))}
        </div>
    )
}
