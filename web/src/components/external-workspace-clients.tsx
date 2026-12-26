'use client'

import { useId, useState, type KeyboardEvent } from 'react'
import { useTranslations } from 'next-intl'
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import claudeCode from '@lobehub/icons-static-svg/icons/claudecode-color.svg'
import grok from '@lobehub/icons-static-svg/icons/grok.svg'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'

import { iconStyle, type IconAsset } from '@/lib/icon-style'
import { cn } from '@/lib/utils'

type Client = {
    id: 'claude' | 'chatgpt' | 'grok' | 'antigravity'
    name: string
    icon: IconAsset
    color: boolean
}

/** The clients ONW writes settings for into a workspace. */
export const WORKSPACE_CLIENTS: Client[] = [
    { id: 'claude', name: 'Claude Code', icon: claudeCode, color: true },
    { id: 'chatgpt', name: 'ChatGPT', icon: openai, color: false },
    { id: 'grok', name: 'Grok Build', icon: grok, color: false },
    { id: 'antigravity', name: 'Antigravity', icon: antigravity, color: true },
]

export function ClientIcon({ client, className }: { client: Client; className?: string }) {
    return <span aria-hidden className={cn('inline-block size-4 shrink-0', className)} style={iconStyle(client.icon, client.color)} />
}

const STEPS = ['open', 'agree', 'say'] as const

/** How to open the workspace, for the client the author picks: each asks for consent in a way of its own. */
export function ClientSteps() {
    const t = useTranslations('externalWorkspace.clients')
    const [picked, setPicked] = useState<Client['id']>('claude')
    const id = useId()

    const move = (event: KeyboardEvent<HTMLDivElement>) => {
        const at = WORKSPACE_CLIENTS.findIndex((client) => client.id === picked)
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key]
        if (to === undefined) return
        event.preventDefault()
        const next = WORKSPACE_CLIENTS.at(to % WORKSPACE_CLIENTS.length)!
        setPicked(next.id)
        document.getElementById(`${id}-tab-${next.id}`)?.focus()
    }

    return (
        <section className="min-w-0 space-y-4">
            <div role="tablist" aria-label={t('label')} className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1" onKeyDown={move}>
                {WORKSPACE_CLIENTS.map((client) => (
                    <button
                        key={client.id}
                        id={`${id}-tab-${client.id}`}
                        type="button"
                        role="tab"
                        aria-selected={client.id === picked}
                        aria-controls={`${id}-panel-${client.id}`}
                        tabIndex={client.id === picked ? 0 : -1}
                        onClick={() => setPicked(client.id)}
                        className={cn(
                            'flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg px-0.5 py-2 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:gap-2 sm:px-1 sm:text-[13px]',
                            client.id === picked ? 'bg-background text-foreground shadow-sm dark:bg-foreground/15' : 'text-muted-foreground hover:text-foreground'
                        )}
                    >
                        <ClientIcon client={client} />
                        <span className="max-w-full truncate">{client.name}</span>
                    </button>
                ))}
            </div>
            {/* All four share one cell, so the dialog keeps its height from one client to the next. */}
            <div className="grid">
                {WORKSPACE_CLIENTS.map((client) => (
                    <ol
                        key={client.id}
                        id={`${id}-panel-${client.id}`}
                        role="tabpanel"
                        aria-labelledby={`${id}-tab-${client.id}`}
                        className={cn('col-start-1 row-start-1 min-w-0', client.id !== picked && 'invisible')}
                    >
                        {STEPS.map((step, index) => (
                            <li key={step} className="relative flex gap-3 pb-4 last:pb-0">
                                {index < STEPS.length - 1 && <span aria-hidden className="absolute top-7 bottom-1 left-3 w-px -translate-x-1/2 bg-border" />}
                                <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full border bg-background text-xs font-medium tabular-nums">
                                    {index + 1}
                                </span>
                                <div className="min-w-0 pt-0.5">
                                    <p className="text-sm leading-5 font-medium">{t(`${client.id}.${step}`)}</p>
                                    <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{t(`${client.id}.${step}Hint`)}</p>
                                </div>
                            </li>
                        ))}
                    </ol>
                ))}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{t('after')}</p>
        </section>
    )
}
