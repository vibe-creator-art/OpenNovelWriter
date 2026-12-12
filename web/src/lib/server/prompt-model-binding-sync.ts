/**
 * Keeps prompt model bindings in line with the owner's connections and model sets. A model removed
 * from a connection, a deleted connection, a deleted set or new set members rewrite every prompt of
 * the owner (model-bindings.ts syncModelBindingSelection). Writes take only models that exist.
 */

import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/db'
import { buildModelSetMembersById, syncModelBindingSelection, type ModelSetMembersById } from '@/lib/model-bindings'
import { modelRefKey, parseModelRefKey, parseModelRefsJson, type ModelRef } from '@/lib/model-refs'
import { getConnectionModelIds } from '@/lib/server/agent/connections'

/** prisma, or the client of a transaction. */
export type BindingDb = Pick<Prisma.TransactionClient, 'agentConnection' | 'aiModelSet' | 'aiModelSetMember' | 'prompt'>

export type PromptModelBindingCatalog = {
    /** modelRefKey of every model on the owner's connections, hidden ones included. */
    modelKeys: Set<string>
    /** Each set's members in order, limited to modelKeys. */
    setMembersById: ModelSetMembersById
}

export type PromptBindingUpdate = { id: string; modelRefsJson: string; modelSetIdsJson: string }

function parseStoredIdList(value: string | null | undefined): string[] {
    try {
        const parsed = JSON.parse(value || '[]') as unknown
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
        return []
    }
}

/** modelRefKey of every model on the owner's connections; `connectionIds` limits the connections read. */
export async function loadOwnerModelKeys(ownerId: string, connectionIds?: readonly string[], db: BindingDb = prisma) {
    const connections = await db.agentConnection.findMany({
        where: { ownerId, ...(connectionIds ? { id: { in: [...connectionIds] } } : {}) },
        select: { id: true, providerType: true, modelsJson: true },
    })
    const keys = new Set<string>()
    for (const connection of connections) {
        for (const modelId of getConnectionModelIds(connection)) keys.add(modelRefKey({ connectionId: connection.id, modelId }))
    }
    return keys
}

/** The refs, in order, that name a model on one of the owner's connections. */
export async function keepOwnedModelRefs(ownerId: string, refs: ModelRef[]) {
    if (refs.length === 0) return refs
    const keys = await loadOwnerModelKeys(ownerId, [...new Set(refs.map((ref) => ref.connectionId))])
    return refs.filter((ref) => keys.has(modelRefKey(ref)))
}

export async function loadPromptModelBindingCatalog(ownerId: string, db: BindingDb = prisma): Promise<PromptModelBindingCatalog> {
    // One query after the other: inside a SQLite transaction the client takes them in turn anyway.
    const modelKeys = await loadOwnerModelKeys(ownerId, undefined, db)
    const sets = await db.aiModelSet.findMany({
        where: { ownerId },
        select: {
            id: true,
            members: { select: { connectionId: true, modelId: true }, orderBy: { sortOrder: 'asc' } },
        },
    })
    return { modelKeys, setMembersById: buildModelSetMembersById(sets, modelKeys) }
}

/** Prompts whose bindings change when the catalog moves from `previousSetMembersById` to `catalog`. */
export async function collectPromptModelBindingUpdates(params: {
    ownerId: string
    previousSetMembersById: ModelSetMembersById
    catalog: PromptModelBindingCatalog
    db?: BindingDb
}): Promise<PromptBindingUpdate[]> {
    const prompts = await (params.db ?? prisma).prompt.findMany({
        where: { ownerId: params.ownerId },
        select: { id: true, modelRefsJson: true, modelSetIdsJson: true },
    })

    const updates: PromptBindingUpdate[] = []
    for (const prompt of prompts) {
        const next = syncModelBindingSelection({
            selection: {
                modelRefs: parseModelRefsJson(prompt.modelRefsJson),
                modelSetIds: parseStoredIdList(prompt.modelSetIdsJson),
            },
            setMembersById: params.catalog.setMembersById,
            previousSetMembersById: params.previousSetMembersById,
            allowedKeys: params.catalog.modelKeys,
        })
        if (!next.changed) continue
        updates.push({
            id: prompt.id,
            modelRefsJson: JSON.stringify(next.modelRefs),
            modelSetIdsJson: JSON.stringify(next.modelSetIds),
        })
    }
    return updates
}

export async function applyPromptBindingUpdates(db: BindingDb, updates: readonly PromptBindingUpdate[]) {
    for (const update of updates) {
        await db.prompt.update({
            where: { id: update.id },
            data: { modelRefsJson: update.modelRefsJson, modelSetIdsJson: update.modelSetIdsJson },
        })
    }
}

export function catalogAfterRemovingModels(
    catalog: PromptModelBindingCatalog,
    isRemoved: (ref: ModelRef) => boolean,
): PromptModelBindingCatalog {
    const modelKeys = new Set([...catalog.modelKeys].filter((key) => {
        const ref = parseModelRefKey(key)
        return !ref || !isRemoved(ref)
    }))
    const setMembersById: ModelSetMembersById = new Map(
        [...catalog.setMembersById].map(([setId, members]) => [setId, members.filter((member) => !isRemoved(member))]),
    )
    return { modelKeys, setMembersById }
}

/** New members in order; those that are not models of the owner are left out, as prompts would skip them. */
export function catalogAfterUpdatingSetMembers(
    catalog: PromptModelBindingCatalog,
    setId: string,
    members: readonly ModelRef[],
): PromptModelBindingCatalog {
    const setMembersById = new Map(catalog.setMembersById)
    setMembersById.set(setId, buildModelSetMembersById([{ id: setId, members }], catalog.modelKeys).get(setId) ?? [])
    return { modelKeys: catalog.modelKeys, setMembersById }
}

export function catalogAfterDeletingSet(catalog: PromptModelBindingCatalog, setId: string): PromptModelBindingCatalog {
    const setMembersById = new Map(catalog.setMembersById)
    setMembersById.delete(setId)
    return { modelKeys: catalog.modelKeys, setMembersById }
}

/**
 * Take models out of prompt bindings and model sets before they leave a connection: the given
 * `modelIds`, or every model of a connection about to be deleted. Prompts lose the models; their
 * set tags follow the sync rules. Call it inside the transaction that changes the connection.
 */
export async function removeModelsFromBindings(
    db: BindingDb,
    ownerId: string,
    removed: { connectionId: string; modelIds?: readonly string[] },
) {
    const removedIds = removed.modelIds ? new Set(removed.modelIds) : null
    if (removedIds?.size === 0) return
    const isRemoved = (ref: ModelRef) => ref.connectionId === removed.connectionId && (!removedIds || removedIds.has(ref.modelId))

    const previous = await loadPromptModelBindingCatalog(ownerId, db)
    const current = catalogAfterRemovingModels(previous, isRemoved)
    const updates = await collectPromptModelBindingUpdates({ ownerId, previousSetMembersById: previous.setMembersById, catalog: current, db })
    await db.aiModelSetMember.deleteMany({
        where: {
            ownerId,
            connectionId: removed.connectionId,
            ...(removedIds ? { modelId: { in: [...removedIds] } } : {}),
        },
    })
    await applyPromptBindingUpdates(db, updates)
}
