import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { isModelPurposeName } from '@/lib/model-purposes'
import { ModelPurposeError, deleteModelPurpose, setModelPurpose } from '@/lib/server/model-purposes'

const prisma = getPrismaClient({ ensureModel: 'modelPurpose' })

type Context = { params: Promise<{ purpose: string }> }

function errorResponse(error: unknown, fallback: string) {
    if (error instanceof ModelPurposeError) return NextResponse.json({ detail: error.message }, { status: error.status })
    if (error instanceof SyntaxError) return NextResponse.json({ detail: 'Invalid request body.' }, { status: 400 })
    console.error(`${fallback}:`, error)
    return NextResponse.json({ detail: `${fallback}.` }, { status: 500 })
}

/** Body `{ connectionId, modelId, maxInputTokens? }` → `{ purpose: { connectionId, modelId, maxInputTokens } }`. */
export async function PUT(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const { purpose } = await context.params
    if (!isModelPurposeName(purpose)) return NextResponse.json({ detail: 'Unknown model purpose.' }, { status: 404 })
    try {
        return NextResponse.json({ purpose: await setModelPurpose(prisma, user.userId, purpose, await request.json()) })
    } catch (error) {
        return errorResponse(error, 'Failed to save the model')
    }
}

/** Clear the purpose's model → `{ purpose: null }`. */
export async function DELETE(request: NextRequest, context: Context) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const { purpose } = await context.params
    if (!isModelPurposeName(purpose)) return NextResponse.json({ detail: 'Unknown model purpose.' }, { status: 404 })
    try {
        await deleteModelPurpose(prisma, user.userId, purpose)
        return NextResponse.json({ purpose: null })
    } catch (error) {
        return errorResponse(error, 'Failed to clear the model')
    }
}
