/**
 * Editing a prompt's model bindings: the models it runs on (ordered; the first is the current one)
 * and the model sets it is tagged with. Binding a set copies its members into the models; the tag
 * lets later member changes reach the prompt. Shared by the prompt editor and the server sync.
 */

import { modelRefKey, normalizeModelRef, normalizeModelRefs, type ModelRef } from '@/lib/model-refs'

export type ModelBindingSelection = {
    modelRefs?: ModelRef[] | null
    modelSetIds?: string[] | null
}

export type ModelBindingResult = {
    modelRefs: ModelRef[]
    modelSetIds: string[]
    changed: boolean
}

type ModelSetLike = { id: string; members: readonly ModelRef[] }

/** Members of each set by set id. */
export type ModelSetMembersById = Map<string, ModelRef[]>

function normalizeIdList(value: string[] | null | undefined) {
    if (!Array.isArray(value)) return []

    const seen = new Set<string>()
    const result: string[] = []
    for (const item of value) {
        if (typeof item !== 'string') continue
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        result.push(trimmed)
    }
    return result
}

function normalizeSelection(selection: ModelBindingSelection) {
    return {
        modelRefs: normalizeModelRefs(selection.modelRefs),
        modelSetIds: normalizeIdList(selection.modelSetIds),
    }
}

function hasRef(refs: readonly ModelRef[], key: string) {
    return refs.some((ref) => modelRefKey(ref) === key)
}

function getAllowedMembers(members: readonly ModelRef[] | undefined, allowedKeys?: ReadonlySet<string>) {
    return normalizeModelRefs(members).filter((ref) => !allowedKeys || allowedKeys.has(modelRefKey(ref)))
}

/** `allowedKeys` (modelRefKey values) drops members the caller cannot bind. */
export function buildModelSetMembersById(modelSets: readonly ModelSetLike[], allowedKeys?: ReadonlySet<string>): ModelSetMembersById {
    const map: ModelSetMembersById = new Map()
    for (const setItem of modelSets) {
        map.set(setItem.id, getAllowedMembers(setItem.members, allowedKeys))
    }
    return map
}

/** Sets with at least one member the caller can bind. */
export function getBindableModelSetIds(modelSets: readonly ModelSetLike[], allowedKeys: ReadonlySet<string>) {
    const allowedSetIds = new Set<string>()
    for (const setItem of modelSets) {
        if (getAllowedMembers(setItem.members, allowedKeys).length > 0) allowedSetIds.add(setItem.id)
    }
    return allowedSetIds
}

/** Appends the model; a set whose members are now all bound is tagged too. */
export function attachModelRefSelection(params: {
    selection: ModelBindingSelection
    ref: ModelRef
    modelSets: readonly ModelSetLike[]
    setMembersById: ModelSetMembersById
    allowedKeys?: ReadonlySet<string>
    allowedSetIds?: ReadonlySet<string>
}): ModelBindingResult {
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    const ref = normalizeModelRef(params.ref)
    const key = ref ? modelRefKey(ref) : ''
    if (!ref || hasRef(modelRefs, key) || (params.allowedKeys && !params.allowedKeys.has(key))) {
        return { modelRefs, modelSetIds, changed: false }
    }

    const nextRefs = [...modelRefs, ref]
    const nextKeys = new Set(nextRefs.map(modelRefKey))
    const nextSetIds = [...modelSetIds]
    for (const setItem of params.modelSets) {
        if (nextSetIds.includes(setItem.id)) continue
        if (params.allowedSetIds && !params.allowedSetIds.has(setItem.id)) continue
        const members = params.setMembersById.get(setItem.id) ?? []
        if (members.length === 0) continue
        if (members.every((member) => nextKeys.has(modelRefKey(member)))) nextSetIds.push(setItem.id)
    }

    return { modelRefs: nextRefs, modelSetIds: nextSetIds, changed: true }
}

/** Tags the set and appends its members that are not bound yet, in member order. */
export function attachModelSetSelection(params: {
    selection: ModelBindingSelection
    setId: string
    setMembersById: ModelSetMembersById
    allowedKeys?: ReadonlySet<string>
    allowedSetIds?: ReadonlySet<string>
}): ModelBindingResult {
    const setId = params.setId.trim()
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    if (!setId || modelSetIds.includes(setId) || (params.allowedSetIds && !params.allowedSetIds.has(setId))) {
        return { modelRefs, modelSetIds, changed: false }
    }

    const nextRefs = [...modelRefs]
    const nextKeys = new Set(nextRefs.map(modelRefKey))
    for (const member of params.setMembersById.get(setId) ?? []) {
        const key = modelRefKey(member)
        if (nextKeys.has(key) || (params.allowedKeys && !params.allowedKeys.has(key))) continue
        nextKeys.add(key)
        nextRefs.push(member)
    }

    return { modelRefs: nextRefs, modelSetIds: [...modelSetIds, setId], changed: true }
}

/**
 * Untags the set and removes its members, except those another tagged set also has. A model bound
 * by hand that is also in the set goes too: bindings do not record where they came from.
 */
export function detachModelSetSelection(params: {
    selection: ModelBindingSelection
    setId: string
    setMembersById: ModelSetMembersById
}): ModelBindingResult {
    const setId = params.setId.trim()
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    if (!setId || !modelSetIds.includes(setId)) {
        return { modelRefs, modelSetIds, changed: false }
    }

    const remainingSetIds = modelSetIds.filter((item) => item !== setId)
    const removedKeys = new Set((params.setMembersById.get(setId) ?? []).map(modelRefKey))
    const keptKeys = collectMemberKeys(remainingSetIds, params.setMembersById)

    return {
        modelRefs: modelRefs.filter((ref) => !removedKeys.has(modelRefKey(ref)) || keptKeys.has(modelRefKey(ref))),
        modelSetIds: remainingSetIds,
        changed: true,
    }
}

/** Removes the model and untags every set that has it; the sets' other members stay bound. */
export function detachModelRefSelection(params: {
    selection: ModelBindingSelection
    ref: ModelRef
    setMembersById: ModelSetMembersById
}): ModelBindingResult {
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    const ref = normalizeModelRef(params.ref)
    const key = ref ? modelRefKey(ref) : ''
    if (!ref || !hasRef(modelRefs, key)) {
        return { modelRefs, modelSetIds, changed: false }
    }

    return {
        modelRefs: modelRefs.filter((item) => modelRefKey(item) !== key),
        modelSetIds: modelSetIds.filter((setId) => !hasRef(params.setMembersById.get(setId) ?? [], key)),
        changed: true,
    }
}

/** Moves a bound model to the front: the prompt's current model. */
export function setPrimaryModelRefSelection(params: {
    selection: ModelBindingSelection
    ref: ModelRef
}): ModelBindingResult {
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    const ref = normalizeModelRef(params.ref)
    const key = ref ? modelRefKey(ref) : ''
    const currentIndex = ref ? modelRefs.findIndex((item) => modelRefKey(item) === key) : -1
    if (currentIndex <= 0) {
        return { modelRefs, modelSetIds, changed: false }
    }

    return {
        modelRefs: [modelRefs[currentIndex], ...modelRefs.filter((_, index) => index !== currentIndex)],
        modelSetIds,
        changed: true,
    }
}

function collectMemberKeys(setIds: readonly string[], setMembersById: ModelSetMembersById, allowedKeys?: ReadonlySet<string>) {
    const keys = new Set<string>()
    for (const setId of setIds) {
        for (const member of setMembersById.get(setId) ?? []) {
            const key = modelRefKey(member)
            if (allowedKeys && !allowedKeys.has(key)) continue
            keys.add(key)
        }
    }
    return keys
}

function sameList(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && left.every((item, index) => item === right[index])
}

/**
 * Brings a selection in line with the current sets: models not in `allowedKeys` and tags of deleted
 * sets are dropped, missing members of tagged sets are appended, and, given the sets as they were
 * before, members that left a tagged set are removed.
 */
export function syncModelBindingSelection(params: {
    selection: ModelBindingSelection
    setMembersById: ModelSetMembersById
    previousSetMembersById?: ModelSetMembersById
    allowedKeys?: ReadonlySet<string>
}): ModelBindingResult {
    const { modelRefs, modelSetIds } = normalizeSelection(params.selection)
    const knownSetIds = new Set(params.setMembersById.keys())

    let nextRefs = params.allowedKeys
        ? modelRefs.filter((ref) => params.allowedKeys?.has(modelRefKey(ref)))
        : [...modelRefs]
    const nextSetIds = modelSetIds.filter((setId) => knownSetIds.has(setId))
    const currentMemberKeys = collectMemberKeys(nextSetIds, params.setMembersById, params.allowedKeys)

    const nextKeys = new Set(nextRefs.map(modelRefKey))
    for (const setId of nextSetIds) {
        for (const member of params.setMembersById.get(setId) ?? []) {
            const key = modelRefKey(member)
            if (!currentMemberKeys.has(key) || nextKeys.has(key)) continue
            nextKeys.add(key)
            nextRefs.push(member)
        }
    }

    if (params.previousSetMembersById) {
        const previousMemberKeys = collectMemberKeys(modelSetIds, params.previousSetMembersById, params.allowedKeys)
        nextRefs = nextRefs.filter((ref) => {
            const key = modelRefKey(ref)
            return !previousMemberKeys.has(key) || currentMemberKeys.has(key)
        })
    }

    return {
        modelRefs: nextRefs,
        modelSetIds: nextSetIds,
        changed: !sameList(modelRefs.map(modelRefKey), nextRefs.map(modelRefKey)) || !sameList(modelSetIds, nextSetIds),
    }
}
