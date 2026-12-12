'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { ModelIcon } from '@/components/ai/model-icon'
import { SearchableChecklist, type ChecklistItem } from '@/components/ui/searchable-checklist'
import type { ModelOption } from '@/lib/model-refs'

export type ModelChecklistProps = {
    options: readonly ModelOption[]
    /** `ModelOption.key`s (`connectionId:modelId`); the caller keeps their order. */
    selectedKeys: readonly string[]
    /** Kept keys in their order, then newly checked ones in list order. */
    onChange: (selectedKeys: string[]) => void
    /** Listed but cannot be toggled, e.g. models a set already has. */
    disabledKeys?: readonly string[]
    emptyText?: string
    className?: string
}

/**
 * Models to check, grouped by connection in the order of `options`. Searches model name, model id
 * and connection name. Hidden models (`shown: false`) are left out like in every picker, unless
 * they are selected: then they stay listed so they can be unchecked.
 */
export function ModelChecklist({ options, selectedKeys, onChange, disabledKeys, emptyText, className }: ModelChecklistProps) {
    const t = useTranslations('common.modelChecklist')

    // Built once per option list, so checking a box re-renders only that row. Callers often pass a
    // fresh `disabledKeys` array each render; its content is what counts.
    const disabledSignature = (disabledKeys ?? []).join('\n')
    const allItems = useMemo(() => {
        const disabled = new Set(disabledSignature.split('\n'))
        return options.map((option): ChecklistItem & { shown: boolean } => ({
            key: option.key,
            label: option.name || option.modelId,
            description: option.name && option.name !== option.modelId ? option.modelId : undefined,
            icon: <ModelIcon modelId={option.modelId} providerType={option.providerType} label={option.name} />,
            disabled: disabled.has(option.key),
            group: option.connectionName,
            shown: option.shown,
        }))
    }, [options, disabledSignature])

    const items = useMemo(() => {
        const selected = new Set(selectedKeys)
        return allItems.filter((item) => item.shown || selected.has(item.key))
    }, [allItems, selectedKeys])

    return (
        <SearchableChecklist
            items={items}
            selectedKeys={selectedKeys}
            onChange={onChange}
            label={t('label')}
            searchPlaceholder={t('search')}
            emptyText={emptyText ?? t('empty')}
            className={className}
        />
    )
}
