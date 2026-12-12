import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import {
    getPromptApiErrorDetail,
    parsePromptModelRefsInput,
    parsePromptModelSetIdsInput,
    toPromptDto,
} from '@/lib/server/prompt-helpers'
import { keepOwnedModelRefs } from '@/lib/server/prompt-model-binding-sync'

interface RouteParams {
    params: Promise<{ id: string }>
}

/**
 * Update only a prompt's model bindings (modelRefs / modelSetIds). These are user-local data,
 * not preset content, so — unlike the full prompt PUT — this endpoint is intentionally NOT gated by
 * `sourcePresetId`: a prompt cloned from an official preset can still bind/unbind models in place,
 * without cloning. Preset upgrades never overwrite these (see prompt-preset-helpers).
 */
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const existing = await prisma.prompt.findFirst({ where: { id, ownerId: user.userId } })
        if (!existing) {
            return NextResponse.json({ detail: 'Prompt not found' }, { status: 404 })
        }

        const body = await request.json().catch(() => null)
        const modelRefs = parsePromptModelRefsInput(body?.modelRefs)
        const modelSetIds = parsePromptModelSetIdsInput(body?.modelSetIds)
        if (modelRefs === null) {
            return NextResponse.json({ detail: 'Invalid modelRefs' }, { status: 400 })
        }
        if (modelSetIds === null) {
            return NextResponse.json({ detail: 'Invalid modelSetIds' }, { status: 400 })
        }

        const updated = await prisma.prompt.update({
            where: { id: existing.id },
            data: {
                ...(modelRefs !== undefined ? { modelRefsJson: JSON.stringify(await keepOwnedModelRefs(user.userId, modelRefs)) } : {}),
                ...(modelSetIds !== undefined ? { modelSetIdsJson: JSON.stringify(modelSetIds) } : {}),
            },
        })

        return NextResponse.json({ prompt: toPromptDto(updated) })
    } catch (error) {
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}
