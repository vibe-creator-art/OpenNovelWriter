/**
 * Which models a prompt runs on, for chapter continuation: the models it binds that exist and are
 * shown, in binding order.
 */

import type { Prompt } from '@/lib/api'
import { resolveModelRefs } from '@/lib/model-catalog'
import type { ModelOption } from '@/lib/model-refs'

export type PromptRunDisabledReason = 'missingPrompt' | 'noModelBinding' | 'missingModel'

export function getPromptModels(
    prompt: Pick<Prompt, 'modelRefs'> | null | undefined,
    models: readonly ModelOption[] | null | undefined
): ModelOption[] {
    if (!prompt || !models) return []
    return resolveModelRefs(prompt.modelRefs, models)
}

/** Why the prompt cannot run now, or null. */
export function getPromptRunDisabledReason(
    prompt: Pick<Prompt, 'modelRefs'> | null | undefined,
    models: readonly ModelOption[] | null | undefined
): PromptRunDisabledReason | null {
    if (!prompt) return 'missingPrompt'
    if ((prompt.modelRefs ?? []).length === 0) return 'noModelBinding'
    if (getPromptModels(prompt, models).length === 0) return 'missingModel'
    return null
}
