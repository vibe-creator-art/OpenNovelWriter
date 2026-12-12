'use client'

import { useTranslations } from 'next-intl'
import { MaterialHitSnippet } from '@/components/editor/material-hit-snippet'
import { PanelSectionHeader } from '@/components/editor/panel-list'
import type { MaterialReaderTarget } from '@/components/editor/material-reader'
import type { MaterialSearchHit, NovelMaterialSearchResult } from '@/lib/materials'
import { cn } from '@/lib/utils'

function targetOf(query: string, hit: MaterialSearchHit | undefined): MaterialReaderTarget | null {
    return hit ? { query, pageIndex: hit.pageIndex, ordinalInPage: hit.ordinalInPage } : null
}

/** One query's matches over all of a novel's materials, grouped by material. */
export function MaterialSearchResults({
    result,
    stale,
    onOpen,
}: {
    result: NovelMaterialSearchResult
    /** The results are for an earlier query and a newer one is on its way. */
    stale: boolean
    onOpen: (materialId: string, target: MaterialReaderTarget | null) => void
}) {
    const t = useTranslations('editor')
    return (
        <div className={cn('space-y-3 transition-opacity', stale && 'opacity-60')} aria-busy={stale}>
            {result.materials.map((material) => {
                const openAtFirst = () => onOpen(material.id, targetOf(result.query, material.hits[0]))
                const more = material.total - material.hits.length
                return (
                    <section key={material.id}>
                        <PanelSectionHeader
                            label={material.name || t('infoPanel.materials.untitled')}
                            count={t('infoPanel.materials.search.matchCount', { count: material.total })}
                            onLabelClick={openAtFirst}
                            title={material.name}
                        />
                        <ul>
                            {material.hits.map((hit) => (
                                <li key={`${hit.pageIndex}:${hit.ordinalInPage}`}>
                                    <button
                                        type="button"
                                        className="w-full rounded-md px-2 py-1.5 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50"
                                        onClick={() => onOpen(material.id, targetOf(result.query, hit))}
                                    >
                                        {hit.pageTitle && (
                                            <span className="block truncate text-xs leading-5 text-muted-foreground">{hit.pageTitle}</span>
                                        )}
                                        <span className="line-clamp-3 text-sm leading-relaxed">
                                            <MaterialHitSnippet hit={hit} />
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {more > 0 && (
                            <button
                                type="button"
                                className="w-full rounded-md px-2 py-1 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                onClick={openAtFirst}
                            >
                                {t('infoPanel.materials.search.more', { count: more })}
                            </button>
                        )}
                    </section>
                )
            })}
        </div>
    )
}
