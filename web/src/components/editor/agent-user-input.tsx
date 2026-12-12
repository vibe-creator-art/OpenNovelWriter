'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, CircleHelp, Loader2, Pencil, X } from 'lucide-react'
import { Markdown } from '@/components/markdown/markdown'
import { Button } from '@/components/ui/button'
import type { AgentUserInputRequest, AgentUserInputResponse } from '@/lib/agent-user-input'
import { cn } from '@/lib/utils'

export function AgentUserInputPanel({ request, onAnswer, onExpired }: {
    request: AgentUserInputRequest
    onAnswer: (response: AgentUserInputResponse) => Promise<void>
    onExpired: () => Promise<void>
}) {
    const t = useTranslations('editor.agent.questions')
    const [hidden, setHidden] = useState(false)
    const [index, setIndex] = useState(0)
    const [answers, setAnswers] = useState<Record<string, { option: string | null; text: string }>>({})
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const question = request.questions[index]
    const current = answers[question.id] ?? { option: null, text: '' }
    const complete = request.questions.every((item) => answers[item.id]?.option || answers[item.id]?.text.trim())

    const submit = async (skip = false) => {
        if (submitting) return
        setSubmitting(true)
        setError(null)
        try {
            await onAnswer({ answers: skip ? {} : Object.fromEntries(request.questions.map((item) => [
                item.id, { answers: [answers[item.id].text.trim() || answers[item.id].option!] },
            ])) })
        } catch (error) {
            setError(error instanceof Error ? error.message : t('failed'))
            await onExpired().catch(() => {})
        } finally {
            setSubmitting(false)
        }
    }

    if (hidden) return (
        <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setHidden(false)} className="inline-flex h-8 items-center gap-2 rounded-full border border-ss-accent-border bg-ss-accent-soft px-3 text-sm text-ss-accent-text transition-colors hover:bg-ss-accent/15 focus-visible:outline-2 focus-visible:outline-ring max-md:h-10">
                <CircleHelp className="h-4 w-4" aria-hidden="true" />{t('reopen')}
            </button>
            <span className="text-xs text-ss-episodes-text">{t('waiting')}</span>
        </div>
    )

    return (
        <section className="mb-3 min-w-0 rounded-2xl border border-ss-accent-border bg-background p-3 shadow-sm sm:p-4" aria-label={t('title')} data-agent-question={request.id}>
            <div className="mb-2 flex h-7 items-center gap-2 text-[13px] text-muted-foreground">
                <CircleHelp className="h-4 w-4 text-ss-accent" aria-hidden="true" />
                <span className="font-medium text-foreground">{t('title')}</span>
                {request.questions.length > 1 && <span className="tabular-nums">{t('progress', { current: index + 1, total: request.questions.length })}</span>}
                <button type="button" onClick={() => setHidden(true)} disabled={submitting} className="ml-auto flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring max-md:h-10 max-md:w-10" aria-label={t('hide')} title={t('hide')}>
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
            <Markdown content={question.question} className="mb-3 text-sm leading-6" id={`question-${request.id}-${index}`} />
            <div className="max-h-64 space-y-1 overflow-y-auto" role="radiogroup" aria-labelledby={`question-${request.id}-${index}`}>
                {question.options?.map((option, optionIndex) => (
                    <button
                        key={optionIndex}
                        type="button"
                        role="radio"
                        aria-checked={current.option === option.label}
                        disabled={submitting}
                        onClick={() => setAnswers((values) => ({ ...values, [question.id]: { option: option.label, text: '' } }))}
                        className={cn(
                            'flex w-full items-start gap-3 rounded-lg border px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                            current.option === option.label ? 'border-ss-accent-border bg-ss-accent-soft' : 'border-transparent hover:bg-foreground/[0.04]'
                        )}
                    >
                        <span className={cn(
                            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums transition-colors',
                            current.option === option.label ? 'border-ss-accent-border bg-background text-ss-accent-text' : 'bg-muted/50 text-muted-foreground'
                        )}>
                            {current.option === option.label ? <Check className="agent-pop h-3.5 w-3.5" aria-hidden="true" /> : optionIndex + 1}
                        </span>
                        <span className="min-w-0">
                            <span className={cn('block break-words text-sm leading-6', current.option === option.label && 'text-ss-accent-text')}>{option.label}</span>
                            {option.description && <span className="mt-0.5 block break-words text-xs leading-5 text-muted-foreground">{option.description}</span>}
                        </span>
                    </button>
                ))}
            </div>
            <div className="mt-2 flex min-w-0 items-center gap-2 rounded-lg border border-transparent bg-foreground/[0.04] px-3 py-1.5 transition-[background-color,border-color,box-shadow] focus-within:border-ss-accent-border focus-within:bg-transparent focus-within:ring-2 focus-within:ring-ss-accent/15">
                <Pencil className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <input
                    type={question.isSecret ? 'password' : 'text'}
                    autoComplete={question.isSecret ? 'new-password' : 'off'}
                    aria-label={t('freeText')}
                    placeholder={t('freeText')}
                    value={current.text}
                    disabled={submitting}
                    className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground/70"
                    onChange={(event) => setAnswers((values) => ({ ...values, [question.id]: { option: null, text: event.target.value } }))}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                            event.preventDefault()
                            if (complete) void submit()
                            else if (current.text.trim() && index < request.questions.length - 1) setIndex(index + 1)
                        }
                    }}
                />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
                {request.questions.length > 1 && <>
                    <Button type="button" variant="outline" size="sm" className="max-md:h-10" disabled={index === 0 || submitting} onClick={() => setIndex(index - 1)}>{t('back')}</Button>
                    <Button type="button" variant="outline" size="sm" className="max-md:h-10" disabled={index === request.questions.length - 1 || submitting} onClick={() => setIndex(index + 1)}>{t('next')}</Button>
                </>}
                <Button type="button" variant="ghost" size="sm" className="ml-auto text-muted-foreground max-md:h-10" disabled={submitting} onClick={() => void submit(true)}>
                    {t('skipContinue')}
                </Button>
                <Button type="button" size="sm" className="max-md:h-10" disabled={!complete || submitting} onClick={() => void submit()}>
                    {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}{t('send')}
                </Button>
            </div>
            {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
        </section>
    )
}
