import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { findDuplicateActiveTermTitle } from '@/lib/term-state'
import { readNovelTerms, writeNovelTerms, type NovelTermState } from '@/lib/server/novel-terms'
import { scheduleImageGcSweep } from '@/lib/server/image-gc'

interface RouteParams {
    params: Promise<{ id: string }>
}

type TermStateResponse = {
    exists: boolean
    /** Null when it is the one of `knownUpdatedAt`. */
    state: unknown
    /** Names the state: a save says with it which one it started from. */
    updatedAt: string | null
}

function describe(stored: Awaited<ReturnType<typeof readNovelTerms>>): TermStateResponse {
    return {
        exists: stored !== null,
        state: stored?.state ?? { entries: [] },
        updatedAt: stored?.updatedAt.toISOString() ?? null,
    }
}

// GET /api/novels/[id]/terms[?knownUpdatedAt=] - Get term state for a novel, unless the caller has it already
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params

        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const knownUpdatedAt = request.nextUrl.searchParams.get('knownUpdatedAt')
        if (knownUpdatedAt) {
            const current = await prisma.novelTermState.findUnique({ where: { novelId }, select: { updatedAt: true } })
            if (current?.updatedAt.toISOString() === knownUpdatedAt) {
                const response: TermStateResponse = { exists: true, state: null, updatedAt: knownUpdatedAt }
                return NextResponse.json(response)
            }
        }

        return NextResponse.json(describe(await readNovelTerms(novelId)))
    } catch (error) {
        console.error('Get term state error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// PUT /api/novels/[id]/terms - Save the whole term state of a novel
// body { state, baseUpdatedAt }: `baseUpdatedAt` is the `updatedAt` of the state that this one was
// made from, null when there was none. When the terms were written since, nothing is saved: the
// answer is a 409 with the terms as they are now, for the caller to put its changes on top of.
export async function PUT(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params

        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const body = (await request.json().catch(() => null)) as { state?: unknown; baseUpdatedAt?: unknown } | null
        const state = body?.state as NovelTermState | null | undefined
        const baseUpdatedAt = body?.baseUpdatedAt
        if (!state || typeof state !== 'object' || !Array.isArray(state.entries) || (baseUpdatedAt !== null && typeof baseUpdatedAt !== 'string')) {
            return NextResponse.json({ detail: 'Invalid term state' }, { status: 400 })
        }

        const duplicateTitle = findDuplicateActiveTermTitle(state)
        if (duplicateTitle) {
            return NextResponse.json(
                { detail: 'Duplicate term title', title: duplicateTitle },
                { status: 409 }
            )
        }

        const { updatedAt, current } = await writeNovelTerms(user.userId, novelId, (stored) => {
            const current = describe(stored)
            return { state: current.updatedAt === baseUpdatedAt ? state : null, current }
        })
        if (!updatedAt) {
            return NextResponse.json({ detail: 'The terms have changed since', code: 'TERMS_CHANGED', ...current }, { status: 409 })
        }
        // Saving may drop image references (deleted entries, removed gallery
        // items, replaced avatars) — let the sweeper reclaim the files.
        scheduleImageGcSweep()

        const response: TermStateResponse = { exists: true, state, updatedAt: updatedAt.toISOString() }
        return NextResponse.json(response)
    } catch (error) {
        console.error('Save term state error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
