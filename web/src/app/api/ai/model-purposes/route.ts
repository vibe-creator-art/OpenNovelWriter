import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getPrismaClient } from '@/lib/db'
import { getModelPurposes } from '@/lib/server/model-purposes'

const prisma = getPrismaClient({ ensureModel: 'modelPurpose' })

/** `{ purposes: { embedding, reranker, image } }`, each `{ connectionId, modelId, maxInputTokens }` or null. */
export async function GET(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    try {
        return NextResponse.json({ purposes: await getModelPurposes(prisma, user.userId) })
    } catch (error) {
        console.error('Failed to load model purposes:', error)
        return NextResponse.json({ detail: 'Failed to load model purposes.' }, { status: 500 })
    }
}
