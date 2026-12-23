import type { Prompt } from '@/lib/api'
import { modelRefKey, normalizeModelRefs } from '@/lib/model-refs'
import type { PromptCategory } from '@/lib/prompts'
import type { PromptDraft } from '@/components/editor/prompts/middle-panel-prompts-shared'

/** The editor's copy of a stored prompt. */
export function toPromptDraft(prompt: Prompt): PromptDraft {
    return {
        id: prompt.id,
        name: prompt.name,
        category: prompt.category,
        description: prompt.description,
        messages: prompt.messages,
        inputs: prompt.inputs ?? [],
        modelRefs: normalizeModelRefs(prompt.modelRefs),
        modelSetIds: Array.isArray(prompt.modelSetIds) ? prompt.modelSetIds : [],
        agentCallMode: prompt.agentCallMode ?? 'generate_then_agent',
        history: prompt.history ?? [],
        isNsfw: prompt.isNsfw === true,
        updatedAt: prompt.updatedAt,
    }
}

/** What saving a draft sends. The history is the server's to write. */
export function toPromptUpdate(draft: PromptDraft) {
    return {
        name: draft.name,
        description: draft.description,
        category: draft.category as PromptCategory,
        messages: draft.messages,
        inputs: draft.inputs,
        isNsfw: draft.isNsfw,
        modelRefs: draft.modelRefs,
        modelSetIds: draft.modelSetIds,
        agentCallMode: draft.agentCallMode,
    }
}

type ModelBindings = Pick<PromptDraft, 'modelRefs' | 'modelSetIds'>

// By key, so a reply that lists a model's fields in another order is not a change.
function toBindingsJson({ modelRefs, modelSetIds }: ModelBindings) {
    return JSON.stringify([modelRefs.map(modelRefKey), modelSetIds])
}

function toDraftJson(draft: PromptDraft) {
    return JSON.stringify([{ ...toPromptUpdate(draft), modelRefs: null, modelSetIds: null }, toBindingsJson(draft)])
}

/** Whether two drafts run on the same models. */
export function sameModelBindings(left: ModelBindings, right: ModelBindings) {
    return toBindingsJson(left) === toBindingsJson(right)
}

/** Whether two drafts would be stored the same. */
export function samePromptDraft(left: PromptDraft, right: PromptDraft) {
    return toDraftJson(left) === toDraftJson(right)
}
