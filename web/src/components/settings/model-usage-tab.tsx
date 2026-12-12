'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'

import { DefaultModelCard } from '@/components/settings/default-model-card'
import { ModelPurposeCard } from '@/components/settings/model-purpose-card'
import { ModelSetsCard } from '@/components/settings/model-sets-card'
import { SettingsSkeleton } from '@/components/settings/settings-shell'
import { errorMessage } from '@/components/settings/settings-utils'
import type { AgentConnectionModelGroup, AgentConnectionSummary, AgentDefaultModels } from '@/lib/agent-models'
import { agentConnectionApi, aiApi, modelPurposeApi, type ModelSet } from '@/lib/api'
import { MODEL_PURPOSES, type ModelPurposeName, type ModelPurposeSetting, type ModelPurposeSettings } from '@/lib/model-purposes'

/** What the tab shows, as the settings dialog keeps it between visits to the tab. */
export type ModelUsageSnapshot = {
    connections: AgentConnectionSummary[]
    groups: AgentConnectionModelGroup[]
    defaultModels: AgentDefaultModels
    purposes: ModelPurposeSettings
    sets: ModelSet[]
}

/** What each model is used for: new Agent sessions, embedding, reranker, images, and model sets. */
export function ModelUsageTab({ snapshot, onSnapshot, onDirtyChange }: {
    /** What the tab showed when it was last open. It is painted at once, and the load that follows updates it in place. */
    snapshot: ModelUsageSnapshot | null
    /** The tab's data, each time it changes. */
    onSnapshot: (snapshot: ModelUsageSnapshot) => void
    /** Whether a purpose card has unsaved edits; the settings dialog asks before dropping them. */
    onDirtyChange?: (dirty: boolean) => void
}) {
    const t = useTranslations('settings.usage')
    const tCommon = useTranslations('common')
    const [data, setData] = useState<ModelUsageSnapshot | null>(snapshot)
    const [error, setError] = useState<string | null>(null)
    const dirtyPurposes = useRef(new Set<ModelPurposeName>())
    /** Set once something is changed here: a load already on its way is then older than what is shown. */
    const changedRef = useRef(false)

    useEffect(() => {
        let cancelled = false
        // Everything the tab shows comes in one go, so it appears whole instead of card by card.
        Promise.all([agentConnectionApi.listConnections(), agentConnectionApi.listModels(), modelPurposeApi.get(), aiApi.listModelSets()])
            .then(([connectionsResult, modelsResult, purposesResult, setsResult]) => {
                if (cancelled || changedRef.current) return
                setData({
                    connections: connectionsResult.connections,
                    groups: modelsResult.groups,
                    defaultModels: modelsResult.defaultModels,
                    purposes: purposesResult.purposes,
                    sets: setsResult.sets,
                })
            })
            .catch((nextError) => {
                if (!cancelled) setError(errorMessage(nextError, t('errors.loadFailed')))
            })
        return () => {
            cancelled = true
        }
    }, [t])

    useEffect(() => {
        if (data) onSnapshot(data)
    }, [data, onSnapshot])

    const reportPurposeDirty = useCallback((purpose: ModelPurposeName, dirty: boolean) => {
        if (dirty) dirtyPurposes.current.add(purpose)
        else dirtyPurposes.current.delete(purpose)
        onDirtyChange?.(dirtyPurposes.current.size > 0)
    }, [onDirtyChange])

    /** A change made here, already saved by the card that made it. */
    const change = useCallback((update: (current: ModelUsageSnapshot) => ModelUsageSnapshot) => {
        changedRef.current = true
        setData((current) => current && update(current))
    }, [])

    const changePurpose = (purpose: ModelPurposeName, setting: ModelPurposeSetting | null) => {
        change((current) => ({ ...current, purposes: { ...current.purposes, [purpose]: setting } }))
    }

    const changeSets = useCallback((update: (sets: ModelSet[]) => ModelSet[]) => {
        change((current) => ({ ...current, sets: update(current.sets) }))
    }, [change])

    if (!data) {
        return error
            ? <div className="text-sm text-destructive">{error}</div>
            : <SettingsSkeleton label={tCommon('loading')} blocks={['h-56', 'h-40', 'h-40', 'h-40']} />
    }

    return (
        <div className="min-w-0 space-y-4">
            {error && <div className="text-sm text-destructive">{error}</div>}
            <DefaultModelCard
                groups={data.groups}
                defaultModels={data.defaultModels}
                onDefaultModelsChange={(defaultModels) => change((current) => ({ ...current, defaultModels }))}
            />
            {MODEL_PURPOSES.map((purpose) => (
                <ModelPurposeCard
                    key={purpose}
                    purpose={purpose}
                    connections={data.connections}
                    setting={data.purposes[purpose]}
                    onChange={(setting) => changePurpose(purpose, setting)}
                    onDirtyChange={reportPurposeDirty}
                />
            ))}
            <ModelSetsCard groups={data.groups} sets={data.sets} onSetsChange={changeSets} />
        </div>
    )
}
