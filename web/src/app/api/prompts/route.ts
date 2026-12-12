import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { normalizePromptAgentCallMode, normalizePromptCategory } from '@/lib/prompts'
import { normalizePromptInputs } from '@/lib/prompt-inputs'
import {
    getPromptApiErrorDetail,
    normalizeIncomingMessages,
    parsePromptModelRefsInput,
    parsePromptModelSetIdsInput,
    toPromptDto,
} from '@/lib/server/prompt-helpers'
import { keepOwnedModelRefs } from '@/lib/server/prompt-model-binding-sync'
import { getNextAvailableNumberedPromptName, loadPromptNameKeys } from '@/lib/server/prompt-names'

export async function GET(request: NextRequest) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }
        if (!('prompt' in (prisma as unknown as Record<string, unknown>))) {
            return NextResponse.json(
                { detail: 'Prisma client is out of date. Run `prisma generate`.' },
                { status: 500 }
            )
        }

        const { searchParams } = new URL(request.url)
        const categoryRaw = searchParams.get('category')
        const category = categoryRaw ? normalizePromptCategory(categoryRaw) : null
        if (categoryRaw && !category) {
            return NextResponse.json({ detail: 'Invalid category' }, { status: 400 })
        }

        const records = await prisma.prompt.findMany({
            where: {
                ownerId: user.userId,
                ...(category ? { category } : {}),
            },
            orderBy: [{ category: 'asc' }, { sortOrder: 'asc' }, { updatedAt: 'desc' }],
        })

        return NextResponse.json({ prompts: records.map(toPromptDto) })
    } catch (error) {
        console.error('List prompts error:', error)
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}

export async function POST(request: NextRequest) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }
        if (!('prompt' in (prisma as unknown as Record<string, unknown>))) {
            return NextResponse.json(
                { detail: 'Prisma client is out of date. Run `prisma generate`.' },
                { status: 500 }
            )
        }

        const body = await request.json().catch(() => null)
        const name = typeof body?.name === 'string' ? body.name.trim() : ''
        const categoryRaw = typeof body?.category === 'string' ? body.category : ''
        const category = normalizePromptCategory(categoryRaw)
        const description = typeof body?.description === 'string' ? body.description : null
        const inputsRaw = body?.inputs
        const isNsfw = body?.isNsfw === true
        const modelRefs = parsePromptModelRefsInput(body?.modelRefs)
        const modelSetIds = parsePromptModelSetIdsInput(body?.modelSetIds)
        const agentCallMode = normalizePromptAgentCallMode(body?.agentCallMode)

        if (!name) {
            return NextResponse.json({ detail: 'Name is required' }, { status: 400 })
        }
        if (!category) {
            return NextResponse.json({ detail: 'Invalid category' }, { status: 400 })
        }
        if (inputsRaw !== undefined && !Array.isArray(inputsRaw)) {
            return NextResponse.json({ detail: 'Invalid inputs' }, { status: 400 })
        }
        if (modelRefs === null) {
            return NextResponse.json({ detail: 'Invalid modelRefs' }, { status: 400 })
        }
        if (modelSetIds === null) {
            return NextResponse.json({ detail: 'Invalid modelSetIds' }, { status: 400 })
        }

        const normalized = normalizeIncomingMessages({
            category,
            messages: body?.messages,
        })
        if (!normalized.ok) {
            return NextResponse.json({ detail: normalized.detail }, { status: 400 })
        }

        const existingKeys = await loadPromptNameKeys({ ownerId: user.userId })
        const uniqueName = getNextAvailableNumberedPromptName(name, existingKeys)
        const inputs = inputsRaw !== undefined ? normalizePromptInputs(inputsRaw) : []

        const record = await prisma.prompt.create({
            data: {
                name: uniqueName,
                category,
                messagesJson: JSON.stringify(normalized.messages),
                inputsJson: JSON.stringify(inputs),
                modelRefsJson: JSON.stringify(await keepOwnedModelRefs(user.userId, modelRefs ?? [])),
                modelSetIdsJson: JSON.stringify(modelSetIds ?? []),
                agentCallMode,
                description,
                isNsfw,
                ownerId: user.userId,
            },
        })

        return NextResponse.json({ prompt: toPromptDto(record) }, { status: 201 })
    } catch (error) {
        console.error('Create prompt error:', error)
        return NextResponse.json({ detail: getPromptApiErrorDetail(error) }, { status: 500 })
    }
}
