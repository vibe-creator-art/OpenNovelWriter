'use client'

import { Check } from 'lucide-react'
import { ModelIcon } from '@/components/ai/model-icon'
import { useModelLabel } from '@/components/ai/use-model-label'
import type { ModelOption } from '@/lib/model-refs'
import { cn } from '@/lib/utils'

/** The models a prompt can run on, one chip each; the one this run uses carries the accent. */
export function RunModelButtons({
    models,
    selectedKey,
    disabled,
    label,
    onSelect,
}: {
    models: ModelOption[]
    selectedKey: string | null | undefined
    disabled?: boolean
    /** What the group is, for a screen reader. */
    label: string
    onSelect: (model: ModelOption) => void
}) {
    const modelLabel = useModelLabel()
    return (
        <div role="radiogroup" aria-label={label} className="flex min-w-0 max-w-full flex-wrap gap-1.5">
            {models.map((model) => {
                const isSelected = model.key === selectedKey
                const name = modelLabel(model)
                return (
                    <button
                        key={model.key}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={disabled}
                        title={name}
                        className={cn(
                            'inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2.5 text-[13px] outline-none transition-colors',
                            'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 max-md:h-10',
                            isSelected
                                ? 'border-ss-accent-border bg-ss-accent-soft font-medium text-ss-accent-text'
                                : 'border-transparent bg-foreground/[0.05] text-foreground/75 enabled:hover:bg-foreground/[0.09] enabled:hover:text-foreground'
                        )}
                        onClick={() => onSelect(model)}
                    >
                        <ModelIcon modelId={model.modelId} providerType={model.providerType} label={model.name} className="h-4 w-4 shrink-0" />
                        <span className="min-w-0 truncate">{name}</span>
                        {isSelected && <Check aria-hidden className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                )
            })}
        </div>
    )
}
