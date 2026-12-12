import { promptApi, promptDefaultsApi, type DefaultPromptSelectionCategory, type Prompt, type PromptDefaultSelection } from '@/lib/api'
import { loadModelOptions } from '@/lib/model-catalog'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import type { ModelOption } from '@/lib/model-refs'
import { PROMPTS_CHANGED_EVENT } from '@/lib/prompt-events'

type DefaultsState = Partial<Record<DefaultPromptSelectionCategory, PromptDefaultSelection>>

export type ContinuationMenuData = {
    prompts: Prompt[]
    defaults: DefaultsState
    /** Every model of the ready connections; a prompt's own are picked with getPromptModels. */
    models: ModelOption[]
}

let cachedContinuationMenuData: ContinuationMenuData | null = null
let continuationMenuDataPromise: Promise<ContinuationMenuData> | null = null

export function invalidateContinuationMenuDataCache() {
    cachedContinuationMenuData = null
    continuationMenuDataPromise = null
}

// A prompt or model change reaches panels that are not mounted now on their next load.
if (typeof window !== 'undefined') {
    window.addEventListener(PROMPTS_CHANGED_EVENT, invalidateContinuationMenuDataCache)
    window.addEventListener(MODELS_CHANGED_EVENT, invalidateContinuationMenuDataCache)
}

export async function loadContinuationMenuData(): Promise<ContinuationMenuData> {
    if (cachedContinuationMenuData) return cachedContinuationMenuData
    if (continuationMenuDataPromise) return continuationMenuDataPromise

    continuationMenuDataPromise = Promise.all([
        promptApi.list({ category: 'chapter_continuation' }),
        promptDefaultsApi.get(),
        loadModelOptions(),
    ])
        .then(([promptResult, defaultsResult, models]) => ({
            prompts: promptResult.prompts ?? [],
            defaults: defaultsResult.defaults ?? {},
            models,
        }))
        .then((data) => {
            cachedContinuationMenuData = data
            continuationMenuDataPromise = null
            return data
        })
        .catch((error) => {
            continuationMenuDataPromise = null
            throw error
        })

    return continuationMenuDataPromise
}
