'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Maximize2 } from 'lucide-react'

import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { PromptPreviewDialog } from '@/components/editor/prompt-preview/prompt-preview-dialog'
import { isEmptyPromptMessage } from '@/components/editor/prompt-preview/prompt-preview-document'
import { PromptTemplateIssueList } from '@/components/editor/prompts/prompt-template-issue-list'
import { buttonVariants } from '@/components/ui/button'
import { countWordsByLanguage } from '@/lib/word-count'
import { cn } from '@/lib/utils'

/**
 * Opens the preview. Not a <button>: the prompt editor locks an official preset's tab in a disabled
 * fieldset, and reading what a preset sends stays allowed there.
 */
function OpenPreview({ className, onOpen, children }: { className?: string; onOpen: () => void; children: ReactNode }) {
    return (
        <div
            role="button"
            tabIndex={0}
            className={className}
            onClick={onOpen}
            onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                onOpen()
            }}
        >
            {children}
        </div>
    )
}

/**
 * The rendered prompt in brief, beside the inputs that shape it: what is wrong with the template,
 * and each message with its length. The text itself opens in the preview dialog.
 */
export function PreviewRenderedSection({ model }: { model: InputsEditorModel }) {
    const { t, renderedMessages, renderedErrors, renderedWarnings, missingRequiredInputNames, novelLanguage, promptName } = model
    const tCommon = useTranslations('common')
    const [dialog, setDialog] = useState<{ open: boolean; target: string | null }>({ open: false, target: null })

    const rows = useMemo(() => renderedMessages.map((message, index) => ({
        key: `m${index}`,
        role: message.role,
        empty: isEmptyPromptMessage(message.content),
        count: countWordsByLanguage(message.content, novelLanguage),
    })), [novelLanguage, renderedMessages])

    const countLabel = (count: number) => `${count.toLocaleString()} ${tCommon(count === 1 ? 'word' : 'words')}`
    const total = rows.reduce((sum, row) => sum + row.count, 0)
    const roleLabel = (role: string) => (role === 'system' ? t('badges.system') : role === 'assistant' ? t('roles.ai') : t('roles.user'))
    const openAt = (target: string | null) => setDialog({ open: true, target })

    return (
        <section className="min-w-0 space-y-3">
            <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-sm font-semibold">{t('advanced.preview.renderedTitle')}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">
                    {t('advanced.preview.totalWordCountLabel', { count: total.toLocaleString(), unit: tCommon(total === 1 ? 'word' : 'words') })}
                </span>
                <OpenPreview
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'ml-auto h-7 cursor-pointer gap-1.5 px-2.5 text-xs max-md:h-10 [&_svg]:size-3.5')}
                    onOpen={() => openAt(null)}
                >
                    <Maximize2 />
                    {t('advanced.preview.dialog.open')}
                </OpenPreview>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{t('advanced.preview.renderedHint')}</p>

            {missingRequiredInputNames.length > 0 && (
                <p className="text-xs leading-5 text-ss-episodes-text [overflow-wrap:anywhere]">
                    {t('advanced.preview.missingRequiredBadge', { names: missingRequiredInputNames.join(', ') })}
                </p>
            )}

            <PromptTemplateIssueList issues={{ errors: renderedErrors, warnings: renderedWarnings }} t={t} />

            {rows.length > 0 && (
                <ul className="divide-y overflow-hidden rounded-lg border">
                    {rows.map((row) => (
                        <li key={row.key}>
                            <OpenPreview
                                className="flex h-9 cursor-pointer items-center gap-2 px-3 text-[13px] outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 max-md:h-11"
                                onOpen={() => openAt(row.key)}
                            >
                                <span className={cn('font-medium', row.empty && 'text-muted-foreground')}>{roleLabel(row.role)}</span>
                                <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                                    {row.empty ? t('advanced.preview.dialog.emptyMessage') : countLabel(row.count)}
                                </span>
                            </OpenPreview>
                        </li>
                    ))}
                </ul>
            )}

            <PromptPreviewDialog
                open={dialog.open}
                onOpenChange={(open) => setDialog((prev) => ({ ...prev, open }))}
                title={promptName ?? t('advanced.preview.renderedTitle')}
                model={model}
                initialTarget={dialog.target}
            />
        </section>
    )
}
