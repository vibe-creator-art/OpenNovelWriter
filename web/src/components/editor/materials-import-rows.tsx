'use client'

import { useTranslations } from 'next-intl'
import { CircleAlert, FileText, Loader2, RotateCw, X } from 'lucide-react'
import { PanelRowAction } from '@/components/editor/panel-list'
import {
    MATERIAL_MAX_MEGABYTES,
    canRetryMaterialImport,
    dismissMaterialImport,
    retryMaterialImport,
    type MaterialImportItem,
} from '@/components/editor/materials-import'

/** The files of one novel that are being imported or failed to, one row each. */
export function MaterialImportRows({ items }: { items: MaterialImportItem[] }) {
    if (items.length === 0) return null
    return (
        <ul className="mb-2 space-y-1">
            {items.map((item) => (
                <MaterialImportRow key={item.id} item={item} />
            ))}
        </ul>
    )
}

function MaterialImportRow({ item }: { item: MaterialImportItem }) {
    const t = useTranslations('editor')
    const failed = item.stage === 'failed'
    const active = item.stage === 'reading' || item.stage === 'uploading'
    const percent = Math.round(item.progress * 100)
    // Once the upload is all sent, the server still has to split the text into pages.
    const processing = item.stage === 'uploading' && item.progress >= 1

    let status: string
    if (failed) {
        status = t(`infoPanel.materials.import.failure.${item.failure ?? 'failed'}`, { limit: MATERIAL_MAX_MEGABYTES })
    } else if (item.stage === 'waiting') {
        status = t('infoPanel.materials.import.waiting')
    } else if (item.stage === 'reading') {
        status = t('infoPanel.materials.import.reading')
    } else if (processing) {
        status = t('infoPanel.materials.import.processing')
    } else {
        status = t('infoPanel.materials.import.uploading', { percent })
    }

    return (
        <li
            className={failed ? 'rounded-md border border-destructive/30 bg-destructive/[0.04] px-2 py-1.5' : 'rounded-md bg-foreground/[0.03] px-2 py-1.5'}
            role={failed ? 'alert' : undefined}
        >
            <div className="flex items-start gap-2">
                <span className="flex h-5 shrink-0 items-center">
                    {failed ? (
                        <CircleAlert className="h-4 w-4 text-destructive" />
                    ) : active ? (
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    ) : (
                        <FileText className="h-4 w-4 text-muted-foreground" />
                    )}
                </span>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-sm leading-5" title={item.fileName}>
                        {item.fileName}
                    </div>
                    <div className={failed ? 'text-xs leading-5 text-destructive' : 'text-xs leading-5 tabular-nums text-muted-foreground'}>
                        {status}
                    </div>
                    {item.stage === 'uploading' && !processing && (
                        <div
                            className="mt-1 h-1 overflow-hidden rounded-full bg-foreground/[0.08]"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percent}
                            aria-label={item.fileName}
                        >
                            <div className="h-full rounded-full bg-ss-accent transition-[width] duration-200" style={{ width: `${percent}%` }} />
                        </div>
                    )}
                </div>
                {(failed || item.stage === 'waiting') && (
                    <div className="flex shrink-0 items-center gap-0.5">
                        {failed && canRetryMaterialImport(item.failure) && (
                            <PanelRowAction label={t('infoPanel.materials.import.retry')} onClick={() => retryMaterialImport(item.id)}>
                                <RotateCw />
                            </PanelRowAction>
                        )}
                        <PanelRowAction
                            label={t(failed ? 'infoPanel.materials.import.dismiss' : 'infoPanel.materials.import.cancel')}
                            onClick={() => dismissMaterialImport(item.id)}
                        >
                            <X />
                        </PanelRowAction>
                    </div>
                )}
            </div>
        </li>
    )
}
