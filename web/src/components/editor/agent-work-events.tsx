'use client'

import { memo, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
    BookMarked,
    BookOpen,
    Check,
    ChevronRight,
    CircleAlert,
    CircleHelp,
    FilePen,
    FolderOpen,
    Globe,
    ImageIcon,
    ListTree,
    PawPrint,
    PenLine,
    ScrollText,
    Search,
    Sparkles,
    StickyNote,
    Terminal,
    Trash2,
    Waypoints,
    Wrench,
    type LucideIcon,
} from 'lucide-react'
import type { AgentSessionMessage } from '@/lib/api'
import { AGENT_TOOL_KINDS, describeWorkEvent, formatWorkEventOutput, getWorkEventBody, getWorkEventTitle, type AgentToolKind } from '@/lib/agent-work-events'
import { cn } from '@/lib/utils'
import { Collapse } from '@/components/editor/agent-motion'
import { AgentSessionIdContext } from '@/components/editor/agent-session-context'
import { useAgentWorkDetailsStore } from '@/components/editor/agent-work-details-store'
import { ImageThumbnails } from '@/components/image/image-thumbnails'

/** `expanded` shows every step of a long run, not only the latest few. */
export type WorkGroupState = { expanded: boolean; openItemId: string | null }
export type WorkGroupStates = Record<string, WorkGroupState>
export type ChangeWorkGroup = (id: string, state: WorkGroupState) => void
const closedGroup: WorkGroupState = { expanded: false, openItemId: null }
const previewSize = 4_000
/** A run of more steps than this shows its latest ones and folds the earlier ones away. */
const RECENT_STEPS = 5

const KIND_ICONS: Record<AgentToolKind, LucideIcon> = {
    read: BookOpen,
    browse: FolderOpen,
    search: Search,
    shell: Terminal,
    file: FilePen,
    web: Globe,
    ask: CircleHelp,
    manuscript: PenLine,
    outline: ListTree,
    snippet: StickyNote,
    term: BookMarked,
    story: Waypoints,
    library: ScrollText,
    image: ImageIcon,
    pet: PawPrint,
    model: Sparkles,
    remove: Trash2,
}

function DetailText({ label, value }: { label: string; value: string }) {
    const t = useTranslations('editor.agent.activity')
    const [limit, setLimit] = useState(previewSize)
    return (
        <div className="min-w-0 space-y-1.5">
            <div className="text-xs text-muted-foreground">{label}</div>
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 [overflow-wrap:anywhere]">{value.slice(0, limit)}</pre>
            {value.length > limit && (
                <button type="button" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setLimit((current) => current + 16_000)}>
                    {t('showMore', { count: value.length - limit })}
                </button>
            )}
        </div>
    )
}

const WorkEventDetails = memo(function WorkEventDetails({ message }: { message: AgentSessionMessage }) {
    const t = useTranslations('editor.agent.activity')
    const [raw, setRaw] = useState(false)
    const body = getWorkEventBody(message.content)
    const formatted = useMemo(() => raw ? body : formatWorkEventOutput(body), [body, raw])
    return (
        <div className="mb-1.5 ml-6 mt-1 min-w-0 space-y-3 rounded-lg border bg-muted/30 px-3 py-2.5 text-muted-foreground" data-work-details>
            {message.workStatus === 'failed' && (
                <div className="flex items-center gap-1.5 text-xs text-destructive">
                    <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    {t('failed')}
                </div>
            )}
            <DetailText label={t('action')} value={getWorkEventTitle(message.content)} />
            {message.toolInput && <DetailText label={t('input')} value={message.toolInput} />}
            {body && body !== message.toolInput && (
                <>
                    <DetailText key={raw ? 'raw' : 'formatted'} label={t('output')} value={formatted} />
                    <button type="button" aria-pressed={raw} className="text-xs underline underline-offset-2 hover:text-foreground" onClick={() => setRaw((current) => !current)}>
                        {t(raw ? 'formattedResult' : 'rawResult')}
                    </button>
                </>
            )}
            <ImageThumbnails urls={message.attachments} className="mt-2" />
        </div>
    )
})

function LazyWorkEventDetails({ message }: { message: AgentSessionMessage }) {
    const t = useTranslations('common')
    const sessionId = useContext(AgentSessionIdContext)
    const details = useAgentWorkDetailsStore((state) => sessionId ? state.details[sessionId]?.[message.id] : undefined)
    const load = useAgentWorkDetailsStore((state) => state.load)
    const version = message.detailVersion
    useEffect(() => {
        if (sessionId && version) void load(sessionId, message.id, version)
    }, [load, message.id, sessionId, version])
    if (!version) return <WorkEventDetails message={message} />
    if (details?.version === version && details.message) return <WorkEventDetails message={details.message} />
    return (
        <div className="mb-1.5 ml-6 mt-1 space-y-2 rounded-lg border px-3 py-2.5 text-xs text-muted-foreground" role="status">
            {details?.version === version && details.error ? <>
                <div>{details.error}</div>
                <button type="button" className="underline underline-offset-2" onClick={() => { if (sessionId) void load(sessionId, message.id, version) }}>{t('retry')}</button>
            </> : t('loading')}
        </div>
    )
}

/** How a step ended, or that it is still going. A step the run left unfinished reads as stopped. */
function StepMark({ message, running, asking }: { message: AgentSessionMessage; running: boolean; asking: boolean }) {
    const t = useTranslations('editor.agent')
    if (message.workStatus === 'running') {
        if (!running) return <span className="shrink-0 text-xs">{t('activity.stopped')}</span>
        // A question waits on the author: nothing is turning.
        if (asking) {
            return (
                <span role="status" aria-label={t('status.waiting')} className="flex h-3 w-3 shrink-0 items-center justify-center">
                    <span className="h-1.5 w-1.5 rounded-full bg-ss-episodes-text" />
                </span>
            )
        }
        return <span role="status" aria-label={t('activity.running')} className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-ss-accent-border border-t-ss-accent motion-reduce:animate-none" />
    }
    if (message.workStatus === 'failed') return <CircleAlert role="img" aria-label={t('activity.failed')} className="h-3.5 w-3.5 shrink-0 text-destructive" />
    return <Check aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground/60', running && 'agent-pop')} />
}

const WorkEventRow = memo(function WorkEventRow({ message, running, open, onToggle }: {
    message: AgentSessionMessage
    running: boolean
    open: boolean
    onToggle: (id: string) => void
}) {
    const t = useTranslations('editor.agent.tools')
    const detailsId = useId()
    const { tool, detail } = describeWorkEvent(message.content)
    const Icon = tool ? KIND_ICONS[AGENT_TOOL_KINDS[tool]] : Wrench
    const asking = tool === 'request_user_input'
    const active = running && message.workStatus === 'running' && !asking
    return (
        <div className={cn('min-w-0', running && 'agent-enter')} data-work-step={message.id}>
            <button
                type="button"
                className="group flex min-h-7 w-full min-w-0 items-center gap-2 rounded-sm py-0.5 text-left text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-9"
                aria-expanded={open}
                aria-controls={open ? detailsId : undefined}
                onClick={() => onToggle(message.id)}
            >
                <span className="relative flex h-4 w-4 shrink-0 items-center justify-center bg-background">
                    <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate">
                    {tool
                        ? <span className={active ? 'agent-shimmer' : 'text-foreground/80'}>{t(tool)}</span>
                        : <span className={active ? 'agent-shimmer' : undefined}>{detail}</span>}
                    {tool && detail && <span className="ml-1.5">{detail}</span>}
                </span>
                <StepMark message={message} running={running} asking={asking} />
                <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 transition-[transform,opacity] duration-200', open ? 'rotate-90' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')} />
            </button>
            <Collapse open={open} id={detailsId}><LazyWorkEventDetails message={message} /></Collapse>
        </div>
    )
})

/** A run of tool calls, one step a line: its icon, what it did, and how it ended. */
export const AgentWorkEventGroup = memo(function AgentWorkEventGroup({ messages, running, state = closedGroup, onChange }: {
    messages: AgentSessionMessage[]
    running: boolean
    state?: WorkGroupState
    onChange: ChangeWorkGroup
}) {
    const t = useTranslations('editor.agent.activity')
    const listId = useId()
    const groupId = messages[0].id
    const earlier = messages.length > RECENT_STEPS + 1 ? messages.length - RECENT_STEPS : 0
    const shown = earlier > 0 && !state.expanded ? messages.slice(-RECENT_STEPS) : messages
    const onToggle = useCallback((id: string) => onChange(groupId, { ...state, openItemId: state.openItemId === id ? null : id }), [groupId, onChange, state])

    return (
        <div className="min-w-0" data-work-group={groupId}>
            {earlier > 0 && (
                <button
                    type="button"
                    className="flex min-h-7 items-center gap-2 rounded-sm py-0.5 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-9"
                    aria-expanded={state.expanded}
                    aria-controls={listId}
                    onClick={() => onChange(groupId, { ...state, expanded: !state.expanded })}
                >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                        <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform duration-200', state.expanded && 'rotate-90')} />
                    </span>
                    {state.expanded ? t('showRecent') : t('earlier', { count: earlier })}
                </button>
            )}
            <div id={listId} className={cn('min-w-0', state.expanded && earlier > 0 && 'max-h-96 overflow-y-auto overscroll-contain')} role="group" aria-label={t('steps')}>
                {/* The line that joins the steps runs behind their icons. */}
                <div className="relative min-w-0 before:absolute before:bottom-3.5 before:left-[7px] before:top-3.5 before:w-px before:bg-border">
                    {shown.map((message) => <WorkEventRow key={message.id} message={message} running={running} open={state.openItemId === message.id} onToggle={onToggle} />)}
                </div>
            </div>
        </div>
    )
}, (previous, next) => previous.running === next.running && previous.state === next.state && previous.onChange === next.onChange && previous.messages.length === next.messages.length && previous.messages.every((message, index) => message === next.messages[index]))
