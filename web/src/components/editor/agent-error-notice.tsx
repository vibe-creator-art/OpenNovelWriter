'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlertCircle, RotateCw, X } from 'lucide-react'
import { classifyAgentError, type AgentErrorCode } from '@/lib/agent-errors'
import { cn } from '@/lib/utils'

export type AgentErrorAction = 'retry' | 'edit' | 'model' | 'connections' | 'compact' | 'newSession' | 'refresh'
export type AgentErrorHandlers = Partial<Record<AgentErrorAction, () => void>>

/** What helps for each kind of failure, the most useful first. */
export function agentErrorActions(code: AgentErrorCode): AgentErrorAction[] {
    switch (code) {
        case 'busy':
            return ['refresh']
        case 'quota':
        case 'model_unavailable':
            return ['model', 'connections', 'retry']
        case 'auth':
            return ['connections', 'model', 'retry']
        case 'context_overflow':
            return ['compact', 'newSession', 'edit']
        default:
            return ['retry', 'edit']
    }
}

/**
 * A failure, said in the author's language with what to do about it. `detail` is the text the
 * server or the browser gave; it is kept one click away, since the title already says what it means.
 * A notice that is not about a run (`classify={false}`) shows its text as it is.
 */
export function AgentErrorNotice({
    detail,
    classify = true,
    handlers,
    onDismiss,
    dismissLabel,
    className,
}: {
    detail: string
    classify?: boolean
    handlers?: AgentErrorHandlers
    onDismiss?: () => void
    dismissLabel?: string
    className?: string
}) {
    const t = useTranslations('editor.agent.errors')
    const [showDetail, setShowDetail] = useState(false)
    const code = classify ? classifyAgentError(detail) : null
    const actions = code ? agentErrorActions(code).filter((action) => handlers?.[action]) : []
    // An unknown failure has nothing but its own text to go by.
    const detailInline = code === null || code === 'unknown'

    return (
        <div
            role="alert"
            data-agent-error={code ?? 'notice'}
            className={cn('agent-enter flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-5', className)}
        >
            <AlertCircle className="mt-[3px] h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                {code && <div className="font-medium text-destructive">{t(`${code}.title`)}</div>}
                {code && code !== 'unknown' && <div className="text-muted-foreground">{t(`${code}.hint`)}</div>}
                {detailInline ? (
                    <div className={cn('max-h-32 overflow-y-auto whitespace-pre-wrap break-words', code ? 'text-muted-foreground' : 'text-destructive')}>{detail}</div>
                ) : showDetail && (
                    <div className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded bg-background/60 px-2 py-1 font-mono text-[11px] text-muted-foreground">{detail}</div>
                )}
                {(actions.length > 0 || !detailInline) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {actions.map((action, index) => (
                            <button
                                key={action}
                                type="button"
                                className={cn(
                                    'inline-flex h-7 items-center rounded-md border px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring max-md:h-9 max-md:px-3',
                                    index === 0
                                        ? 'border-destructive/40 bg-background text-destructive hover:bg-destructive/10'
                                        : 'border-border bg-background text-foreground/80 hover:bg-muted'
                                )}
                                onClick={handlers?.[action]}
                            >
                                {t(`actions.${action}`)}
                            </button>
                        ))}
                        {!detailInline && (
                            <button
                                type="button"
                                className="inline-flex h-7 items-center rounded-md px-1.5 text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring max-md:h-9"
                                aria-expanded={showDetail}
                                onClick={() => setShowDetail((current) => !current)}
                            >
                                {t(showDetail ? 'hideDetail' : 'showDetail')}
                            </button>
                        )}
                    </div>
                )}
            </div>
            {onDismiss && (
                <button
                    type="button"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-destructive/70 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring max-md:h-8 max-md:w-8"
                    title={dismissLabel}
                    aria-label={dismissLabel}
                    onClick={onDismiss}
                >
                    <X className="h-3.5 w-3.5" />
                </button>
            )}
        </div>
    )
}

export type AgentRetryNoticeValue = { attempt: number; maxAttempts: number; retryAt: number; detail: string }

/** The provider refused a request and the run is waiting to try again: say why and count down. */
export function AgentRetryNotice({ notice }: { notice: AgentRetryNoticeValue }) {
    const t = useTranslations('editor.agent.retryNotice')
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 500)
        return () => clearInterval(timer)
    }, [])
    const code = classifyAgentError(notice.detail)
    const reasons: Partial<Record<AgentErrorCode, string>> = {
        rate_limited: 'rateLimited',
        overloaded: 'overloaded',
        stream_interrupted: 'streamInterrupted',
        network: 'network',
    }
    const reason = t(`reasons.${reasons[code] ?? 'other'}`)
    const seconds = Math.max(0, Math.ceil((notice.retryAt - now) / 1000))
    const values = { reason, attempt: notice.attempt, max: notice.maxAttempts }

    return (
        <div role="status" data-agent-retry className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" title={notice.detail}>
            <RotateCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
                {seconds > 0 ? t('waiting', { ...values, seconds }) : t('retrying', values)}
            </span>
        </div>
    )
}
