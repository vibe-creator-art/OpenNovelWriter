import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { modelRefKey, normalizeModelRef, type ModelRef } from '@/lib/model-refs'
import {
    applyPromptBindingUpdates,
    catalogAfterUpdatingSetMembers,
    collectPromptModelBindingUpdates,
    loadOwnerModelKeys,
    loadPromptModelBindingCatalog,
} from '@/lib/server/prompt-model-binding-sync'

/** The request's members, or an error message. */
function parseMembers(body: unknown): ModelRef[] | string {
    const value = body && typeof body === 'object' ? (body as { members?: unknown }).members : undefined
    if (!Array.isArray(value)) return 'Missing members.'
    const members: ModelRef[] = []
    const keys = new Set<string>()
    for (const item of value) {
        const ref = normalizeModelRef(item)
        if (!ref) return 'Invalid model in members.'
        const key = modelRefKey(ref)
        if (keys.has(key)) return 'Duplicate model in members.'
        keys.add(key)
        members.push(ref)
    }
    return members
}

/**
 * Replace a set's members with `{ members: [{ connectionId, modelId }] }`, in order. Every member
 * must be a model of one of the user's connections (hidden ones too). Prompts tagged with the set
 * gain the new members and lose the departed ones.
 */
export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const user = await getCurrentUser(request)
    if (!user) {
        return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    }

    const { id: setId } = await context.params

    try {
        const members = parseMembers(await request.json())
        if (typeof members === 'string') {
            return NextResponse.json({ detail: members }, { status: 400 })
        }

        const set = await prisma.aiModelSet.findFirst({
            where: { id: setId, ownerId: user.userId },
            select: { id: true },
        })
        if (!set) {
            return NextResponse.json({ detail: 'Not found' }, { status: 404 })
        }

        const modelKeys = await loadOwnerModelKeys(user.userId, [...new Set(members.map((member) => member.connectionId))])
        const unknown = members.find((member) => !modelKeys.has(modelRefKey(member)))
        if (unknown) {
            return NextResponse.json({ detail: `Model "${unknown.modelId}" is not on that connection.` }, { status: 400 })
        }

        await prisma.$transaction(async (tx) => {
            const previous = await loadPromptModelBindingCatalog(user.userId, tx)
            const promptUpdates = await collectPromptModelBindingUpdates({
                ownerId: user.userId,
                previousSetMembersById: previous.setMembersById,
                catalog: catalogAfterUpdatingSetMembers(previous, setId, members),
                db: tx,
            })
            // Member rows carry nothing but the model and its place, so the list is written afresh.
            await tx.aiModelSetMember.deleteMany({ where: { ownerId: user.userId, setId } })
            for (const [index, member] of members.entries()) {
                await tx.aiModelSetMember.create({
                    data: { ownerId: user.userId, setId, connectionId: member.connectionId, modelId: member.modelId, sortOrder: index },
                })
            }
            await applyPromptBindingUpdates(tx, promptUpdates)
        })

        return NextResponse.json({ ok: true })
    } catch (error) {
        console.error('Failed to set members:', error)
        const message = error instanceof Error ? error.message : 'Failed to set members.'
        const detail = process.env.NODE_ENV === 'production' ? 'Failed to set members.' : message
        return NextResponse.json({ detail }, { status: 500 })
    }
}
