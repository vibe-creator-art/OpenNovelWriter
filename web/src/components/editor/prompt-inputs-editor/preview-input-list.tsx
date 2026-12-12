'use client'

import type { InputsEditorModel } from '@/components/editor/prompt-inputs-editor/model'
import { PreviewInputCard } from '@/components/editor/prompt-inputs-editor/preview-input-card'
import { BarePreviewInputs } from '@/components/editor/prompt-inputs-editor/preview-input-card-frame'
import { cn } from '@/lib/utils'

/**
 * A prompt's inputs to fill in before a run: the open ones one under the other, then the folded
 * ones as a row of chips. `bare` is for a place that is one box already: the inputs lose their
 * own borders and stand further apart instead.
 */
export function PreviewInputList({ model, bare = false }: { model: InputsEditorModel; bare?: boolean }) {
    const regularInputs = model.previewInputs.filter((input) => !input.collapsed)
    const collapsibleInputs = model.previewInputs.filter((input) => input.collapsed)

    const list = (
        <div className={cn('min-w-0', bare ? 'space-y-4' : 'space-y-2')}>
            {regularInputs.map((input) => (
                <PreviewInputCard key={input.id} input={input} model={model} />
            ))}
            {collapsibleInputs.length > 0 && (
                <div className="flex min-w-0 flex-wrap items-start gap-2">
                    {collapsibleInputs.map((input) => (
                        <PreviewInputCard key={input.id} input={input} model={model} />
                    ))}
                </div>
            )}
        </div>
    )

    return bare ? <BarePreviewInputs>{list}</BarePreviewInputs> : list
}
