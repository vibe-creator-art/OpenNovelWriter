'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

import { cn } from '@/lib/utils'
import { InputTag } from '@/components/editor/prompt-inputs-editor/components'

const BareFrameContext = createContext(false)

/** The inputs under it sit in a box that is already theirs, so each one drops its own border. */
export function BarePreviewInputs({ children }: { children: ReactNode }) {
    return <BareFrameContext.Provider value={true}>{children}</BareFrameContext.Provider>
}

export function PreviewInputCardFrame({
    title,
    description,
    required,
    requiredLabel,
    collapsible,
    expandLabel,
    collapseLabel,
    disabled = false,
    children,
}: {
    title: string
    description?: string | null
    required: boolean
    requiredLabel: string
    collapsible: boolean
    expandLabel: string
    collapseLabel: string
    disabled?: boolean
    children: ReactNode
}) {
    const [expanded, setExpanded] = useState(() => !collapsible)
    const bare = useContext(BareFrameContext)

    if (collapsible && !expanded) {
        return (
            <button
                type="button"
                className="inline-flex h-8 max-w-full min-w-0 items-center gap-1 rounded-md bg-foreground/[0.06] pl-2.5 pr-1.5 text-left outline-none transition-colors hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-11"
                onClick={() => setExpanded(true)}
                aria-expanded={false}
                aria-label={`${expandLabel} ${title}`}
                title={`${expandLabel} ${title}`}
            >
                <span className="min-w-0 truncate text-sm">{title}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
        )
    }

    return (
        <div className={cn('w-full min-w-0', bare ? 'space-y-2' : 'space-y-2.5 rounded-lg border bg-background p-3')}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                        <div className="min-w-0 truncate text-sm font-medium">{title}</div>
                        {required && <InputTag>{requiredLabel}</InputTag>}
                    </div>
                    {description && <div className="text-xs leading-5 text-muted-foreground">{description}</div>}
                </div>

                {collapsible && (
                    <button
                        type="button"
                        className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:size-10"
                        onClick={() => setExpanded(false)}
                        aria-expanded={true}
                        aria-label={`${collapseLabel} ${title}`}
                        title={`${collapseLabel} ${title}`}
                    >
                        <ChevronDown className="h-4 w-4" />
                    </button>
                )}
            </div>

            <fieldset disabled={disabled} className="min-w-0">{children}</fieldset>
        </div>
    )
}
