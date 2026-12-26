import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'

// GET /api/novels/[id]/external-workspace/writes - How often an agent outside ONW has changed the novel; null without
// a workspace. An open editor asks every few seconds, so this looks at nothing else.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const { id } = await params
    const workspace = await prisma.externalWorkspace.findFirst({ where: { novelId: id, novel: { ownerId: user.userId } }, select: { writes: true } })
    return NextResponse.json(workspace?.writes ?? null)
}
