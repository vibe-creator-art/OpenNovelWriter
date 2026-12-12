'use client'

import { useCallback } from 'react'
import { useTranslations } from 'next-intl'

/** How a picker names a model: "GPT-6 · Zenmux". The same model can sit on several connections. */
export function useModelLabel() {
    const t = useTranslations('common')
    return useCallback(
        (model: { name: string; connectionName: string }) => t('modelLabel', { model: model.name, connection: model.connectionName }),
        [t],
    )
}
