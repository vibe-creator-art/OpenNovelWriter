'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { CircleHelp } from 'lucide-react'
import type { AgentSessionMessage } from '@/lib/api'
import { describeWorkEvent } from '@/lib/agent-work-events'
import type { PetSprite } from '@/lib/pets'
import { cn } from '@/lib/utils'
import { AgentPetSprite } from '@/components/editor/agent-pet-sprite'

export type AgentLiveStatus =
    | { kind: 'thinking' | 'writing' | 'waiting' | 'compacting' }
    | { kind: 'tool'; content: string }

/** What Agent is doing right now, read from the turn so far. `waiting` is a question left for the author. */
export function getAgentLiveStatus(messages: AgentSessionMessage[], waiting: boolean): AgentLiveStatus {
    if (waiting) return { kind: 'waiting' }
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (message.kind === 'tool' && message.workStatus === 'running') return { kind: 'tool', content: message.content }
    }
    const last = messages.at(-1)
    if (last?.kind === 'context_compaction' && last.content.trim() === 'running') return { kind: 'compacting' }
    if (last?.role === 'assistant') return { kind: 'writing' }
    return { kind: 'thinking' }
}

export function formatDuration(milliseconds: number) {
    const totalSeconds = Math.max(0, Math.round(milliseconds / 1000))
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
    if (minutes > 0) return `${minutes}m ${seconds}s`
    return `${seconds}s`
}

function Elapsed({ startedAt }: { startedAt: number }) {
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000)
        return () => window.clearInterval(timer)
    }, [])
    return <span aria-hidden="true" className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground/70">{formatDuration(now - startedAt)}</span>
}

/**
 * The one moving thing while Agent works: what it is doing now and for how long. It sits at the
 * end of the turn, where the next piece of work will appear. A question left for the author
 * stops the motion, because then nothing is running.
 */
export function AgentStatusLine({ status, startedAt, petSprite, maxThinking = false }: {
    status: AgentLiveStatus
    startedAt: number | null
    /** The novel's pet, when it has one: it runs here in place of the spinner. */
    petSprite?: PetSprite | null
    /** The session thinks at its model's top level: the label takes that level's colours. */
    maxThinking?: boolean
}) {
    const t = useTranslations('editor.agent')
    const waiting = status.kind === 'waiting'
    const tool = status.kind === 'tool' ? describeWorkEvent(status.content).tool : null
    const label = status.kind !== 'tool'
        ? t(`status.${status.kind}`)
        : tool ? t('status.tool', { label: t(`tools.${tool}`) }) : t('status.otherTool')

    return (
        <div
            role="status"
            data-agent-status={status.kind}
            className={cn('agent-enter flex min-h-7 min-w-0 items-center gap-2 text-[13px]', waiting ? 'text-ss-episodes-text' : 'text-muted-foreground', maxThinking && 'onw-thinking-bar')}
        >
            {petSprite
                ? <AgentPetSprite sprite={petSprite} animation={waiting ? 'waiting' : 'running-right'} width={30} className="-my-1.5 shrink-0" />
                : waiting
                    ? <CircleHelp aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    : <span aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-ss-accent-border border-t-ss-accent motion-reduce:animate-none" />}
            <span className="min-w-0 truncate">
                <span className={waiting ? undefined : maxThinking ? 'onw-thinking-max-label' : 'agent-shimmer'}>{label}</span>
            </span>
            {startedAt !== null && <Elapsed startedAt={startedAt} />}
        </div>
    )
}
