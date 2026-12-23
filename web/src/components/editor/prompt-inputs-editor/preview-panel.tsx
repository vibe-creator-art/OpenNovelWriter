'use client'

import { useLocale } from 'next-intl'

import { LIBRARY_MENU, LibraryEmptyBox, LibraryNotice } from '@/components/editor/library/library-frame'
import { ComponentInputsNote, formatPromptEntryNames } from '@/components/editor/prompts/prompt-template-issue-list'
import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { Button } from '@/components/ui/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { ColumnHead } from '@/components/editor/prompt-inputs-editor/components'
import { PreviewInputList } from '@/components/editor/prompt-inputs-editor/preview-input-list'
import { PreviewRenderedSection } from '@/components/editor/prompt-inputs-editor/preview-rendered-section'

export function PreviewPanel({ model, className }: { model: InputsEditorModel; className?: string }) {
    const {
        t,
        disabled,
        handleAddMissingInputs,
        missingInputNames,
        componentInputs,
        isComponentPrompt,
        previewInputs,
        previewChapterOptions,
        previewChapterId,
        setPreviewChapterId,
    } = model
    const locale = useLocale()
    // The inputs a component reads from the prompts that include it are not its own to try here; they get a line.
    const inputsFromUsers = componentInputs?.rest ?? []

    return (
        <div className={cn('min-w-0 space-y-6', className)}>
            <section className="space-y-3">
                <ColumnHead title={t('advanced.preview.title')} />

                {!isComponentPrompt && previewChapterOptions.length > 0 && (
                    <div className="flex items-center gap-2">
                        <div className="shrink-0 text-xs text-muted-foreground">{t('advanced.preview.contextChapter')}</div>
                        <Select value={previewChapterId ?? ''} disabled={disabled} onValueChange={(value) => setPreviewChapterId(value)}>
                            <SelectTrigger size="sm" className="min-w-0 flex-1" aria-label={t('advanced.preview.contextChapter')}>
                                <SelectValue placeholder={t('advanced.preview.contextChapterPlaceholder')} />
                            </SelectTrigger>
                            <SelectContent className={LIBRARY_MENU}>
                                {previewChapterOptions.map((opt) => (
                                    <SelectItem key={opt.id} value={opt.id}>
                                        {opt.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}

                {missingInputNames.length > 0 && (
                    <LibraryNotice tone="warning" title={t('advanced.preview.missingTitle')}>
                        {componentInputs ? (
                            <ul className="space-y-0.5 text-xs [overflow-wrap:anywhere]">
                                {componentInputs.missing.map((item) => (
                                    <li key={item.name}>
                                        {t('advanced.preview.missingInEntries', {
                                            name: item.name,
                                            entries: formatPromptEntryNames(item.entries, t, locale),
                                        })}
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div className="text-xs [overflow-wrap:anywhere]">{missingInputNames.join(', ')}</div>
                        )}
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="mt-1 h-7 px-2.5 text-xs text-foreground"
                            disabled={disabled}
                            onClick={handleAddMissingInputs}
                        >
                            {t(componentInputs ? 'advanced.preview.addMissingToComponent' : 'advanced.preview.addMissing')}
                        </Button>
                    </LibraryNotice>
                )}

                {componentInputs && <ComponentInputsNote inputs={inputsFromUsers} used={componentInputs.used} t={t} />}

                {previewInputs.length > 0 ? (
                    <PreviewInputList model={model} />
                ) : (
                    // "Reads no input" is said only when that is so.
                    missingInputNames.length === 0 && inputsFromUsers.length === 0 && (
                        <LibraryEmptyBox>{t('advanced.preview.empty')}</LibraryEmptyBox>
                    )
                )}
            </section>

            {!isComponentPrompt && <PreviewRenderedSection model={model} />}
        </div>
    )
}
