/**
 * The models pickers offer, client side: every model of every ready connection, as ModelOption,
 * connections in creation order and models in their list order. Pickers show only `shown` ones.
 */

import type { AgentConnectionModelGroup } from '@/lib/agent-models'
import { agentConnectionApi } from '@/lib/api'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import { modelRefKey, type ModelOption, type ModelRef } from '@/lib/model-refs'

/** Every model of the ready connections, hidden ones included (flagged by `shown`). */
export function toModelOptions(groups: readonly AgentConnectionModelGroup[]): ModelOption[] {
    return groups.flatMap((group) => (group.ready ? group.models : []).map((model) => ({
        connectionId: group.connectionId,
        modelId: model.id,
        key: modelRefKey({ connectionId: group.connectionId, modelId: model.id }),
        name: model.name,
        connectionName: group.name,
        providerType: group.providerType,
        contextWindow: model.contextWindow,
        thinkingLevels: model.thinkingLevels,
        imageInput: model.imageInput,
        shown: model.shown,
    })))
}

/** The options the refs name, in the refs' order, leaving out models that are gone or hidden. */
export function resolveModelRefs(refs: readonly ModelRef[] | null | undefined, options: readonly ModelOption[]): ModelOption[] {
    const byKey = new Map(options.map((option) => [option.key, option]))
    const seen = new Set<string>()
    const resolved: ModelOption[] = []
    for (const ref of refs ?? []) {
        const option = byKey.get(modelRefKey(ref))
        if (!option || !option.shown || seen.has(option.key)) continue
        seen.add(option.key)
        resolved.push(option)
    }
    return resolved
}

let cachedOptions: ModelOption[] | null = null
let optionsPromise: Promise<ModelOption[]> | null = null

export function invalidateModelOptionsCache() {
    cachedOptions = null
    optionsPromise = null
}

// A change in settings reaches pickers that are not mounted now on their next load.
if (typeof window !== 'undefined') {
    window.addEventListener(MODELS_CHANGED_EVENT, invalidateModelOptionsCache)
}

/** Every model of the ready connections; loaded once and shared until invalidated or `force`d. */
export async function loadModelOptions(options: { force?: boolean } = {}): Promise<ModelOption[]> {
    if (options.force) invalidateModelOptionsCache()
    if (cachedOptions) return cachedOptions
    if (optionsPromise) return optionsPromise

    const promise = agentConnectionApi.listModels()
        .then(({ groups }) => {
            const loaded = toModelOptions(groups ?? [])
            // A newer load (after an invalidation) wins over this one.
            if (optionsPromise === promise) {
                cachedOptions = loaded
                optionsPromise = null
            }
            return loaded
        })
        .catch((error) => {
            if (optionsPromise === promise) optionsPromise = null
            throw error
        })
    optionsPromise = promise
    return promise
}
