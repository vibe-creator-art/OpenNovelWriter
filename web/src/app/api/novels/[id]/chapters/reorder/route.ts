import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { syncNovelWorkspaceOutline } from '@/lib/server/novel-workspace'

interface RouteParams {
    params: Promise<{ id: string }>
}

interface ReorderItem {
    id: string
    order: number
    actNumber?: number
}

const isReorderItem = (value: unknown): value is ReorderItem => {
    const item = value as Partial<ReorderItem> | null
    return typeof item?.id === 'string'
        && Number.isInteger(item.order)
        && (item.actNumber === undefined || Number.isInteger(item.actNumber))
}

// PATCH /api/novels/[id]/chapters/reorder - Batch reorder chapters
// body { updates: [{ id, order, actNumber? }] }: only the chapters listed move, and every one of them
// must be a chapter of this novel, or nothing changes.
export async function PATCH(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params
        const body = await request.json()
        const { updates } = body as { updates: unknown }

        if (!Array.isArray(updates) || !updates.every(isReorderItem)) {
            return NextResponse.json(
                { detail: 'Invalid request: updates array of { id, order, actNumber? } required' },
                { status: 400 }
            )
        }

        // Verify novel ownership
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const ids = [...new Set(updates.map((item) => item.id))]
        const found = await prisma.chapter.findMany({ where: { id: { in: ids }, novelId }, select: { id: true } })
        if (found.length !== ids.length) {
            return NextResponse.json({ detail: 'Chapter not found' }, { status: 404 })
        }

        // Perform batch update in a transaction
        await prisma.$transaction(
            updates.map((item) =>
                prisma.chapter.update({
                    where: { id: item.id, novelId },
                    data: {
                        order: item.order,
                        ...(item.actNumber !== undefined && { actNumber: item.actNumber }),
                    },
                })
            )
        )

        await syncNovelWorkspaceOutline(user.userId, novelId)

        return NextResponse.json({ ok: true })
    } catch (error) {
        console.error('Reorder chapters error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
