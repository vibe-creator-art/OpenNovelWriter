'use client'

import { memo, type ReactNode, type Ref } from 'react'

import { LIBRARY_ROW_SELECTED } from '@/components/editor/library/library-frame'
import type { PreviewMessage } from '@/components/editor/prompt-preview/prompt-preview-document'
import { cn } from '@/lib/utils'

// The preview's table of contents: each message, and under it the sections it holds.

function NavItem({ id, active, depth, title, dimmed, onNavigate, children }: {
    id: string
    active: boolean
    depth: 0 | 1
    title?: string
    dimmed?: boolean
    onNavigate: (id: string) => void
    children: ReactNode
}) {
    return (
        <button
            type="button"
            data-nav-item={id}
            title={title}
            aria-current={active ? 'location' : undefined}
            className={cn(
                'relative flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-10',
                depth === 0 ? 'pl-2.5 font-medium' : 'pl-5',
                active
                    ? cn(LIBRARY_ROW_SELECTED, 'text-foreground')
                    : cn('hover:bg-foreground/[0.04] hover:text-foreground', depth === 0 ? 'text-foreground' : 'text-muted-foreground'),
                dimmed && !active && 'text-muted-foreground'
            )}
            onClick={() => onNavigate(id)}
        >
            {children}
        </button>
    )
}

export const PromptPreviewNav = memo(function PromptPreviewNav({ navRef, messages, activeId, label, roleLabel, emptyLabel, onNavigate }: {
    navRef?: Ref<HTMLElement>
    messages: PreviewMessage[]
    activeId: string | null
    label: string
    roleLabel: (role: string) => string
    emptyLabel: string
    onNavigate: (id: string) => void
}) {
    return (
        <nav
            ref={navRef}
            aria-label={label}
            className="onw-editor-scrollbar hidden w-[220px] shrink-0 overflow-y-auto overscroll-contain border-r bg-muted/30 px-2 py-3 @[46rem]:block"
        >
            <ol className="space-y-2.5">
                {messages.map((message) => (
                    <li key={message.key}>
                        <NavItem id={message.key} active={activeId === message.key} depth={0} dimmed={message.empty} onNavigate={onNavigate}>
                            <span className="min-w-0 flex-1 truncate">{roleLabel(message.role)}</span>
                            <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
                                {message.empty ? emptyLabel : message.count.toLocaleString()}
                            </span>
                        </NavItem>
                        {message.sections.length > 0 && (
                            <ol className="mt-px space-y-px">
                                {message.sections.map((section) => (
                                    <li key={section.key}>
                                        <NavItem
                                            id={section.key}
                                            active={activeId === section.key}
                                            depth={1}
                                            title={section.name}
                                            onNavigate={onNavigate}
                                        >
                                            <span className="min-w-0 flex-1 truncate">{section.name}</span>
                                            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/70">
                                                {section.count.toLocaleString()}
                                            </span>
                                        </NavItem>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </li>
                ))}
            </ol>
        </nav>
    )
})
