'use client'

import { memo, useId } from 'react'
import { useTranslations } from 'next-intl'
import { Brain, ChevronRight } from 'lucide-react'
import type { AgentSessionMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Collapse } from '@/components/editor/agent-motion'
import { Markdown } from '@/components/markdown/markdown'

export const AgentReasoningBlock = memo(function AgentReasoningBlock({ message, running, expanded, onExpandedChange }: {
    message: AgentSessionMessage
    running: boolean
    expanded: boolean | undefined
    onExpandedChange: (id: string, expanded: boolean) => void
}) {
    const t = useTranslations('editor.agent.reasoningBlock')
    const detailsId = useId()
    const active = running && message.workStatus === 'running'
    const open = expanded ?? active
    if (!message.content.trim()) return null
    return (
        <div className="min-w-0 rounded-lg border bg-muted/20" data-agent-reasoning={message.id}>
            <button
                type="button"
                className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                aria-expanded={open}
                aria-controls={open ? detailsId : undefined}
                onClick={() => onExpandedChange(message.id, !open)}
            >
                <Brain className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="flex-1"><span className={active ? 'agent-shimmer' : undefined}>{t(active ? 'thinking' : 'label')}</span></span>
                <ChevronRight className={cn('h-3.5 w-3.5 transition-transform duration-200', open && 'rotate-90')} aria-hidden="true" />
            </button>
            <Collapse open={open} id={detailsId}>
                <Markdown content={message.content} streaming={active} className="max-h-80 overflow-auto border-t px-3 py-2 text-sm leading-relaxed text-muted-foreground" />
            </Collapse>
        </div>
    )
})
