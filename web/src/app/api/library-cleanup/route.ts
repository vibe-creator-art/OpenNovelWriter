import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { isLibraryKind } from '@/lib/library-cleanup'
import { cleanUpLibrary } from '@/lib/server/library-cleanup'

/** Delete the given items of a library, keeping any that are clones of a current official preset. */
export async function POST(request: NextRequest) {
    const user = await getCurrentUser(request)
    if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
    const body = await request.json().catch(() => null) as { kind?: unknown; ids?: unknown } | null
    if (!isLibraryKind(body?.kind)) {
        return NextResponse.json({ detail: 'Invalid library kind' }, { status: 400 })
    }
    const ids = body.ids
    if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string' && id.length > 0)) {
        return NextResponse.json({ detail: 'ids must be an array of non-empty strings' }, { status: 400 })
    }
    try {
        const deletedIds = await cleanUpLibrary({ kind: body.kind, ownerId: user.userId, ids: [...new Set(ids)] })
        return NextResponse.json({ deletedIds })
    } catch (error) {
        console.error('Library clean-up error:', error)
        return NextResponse.json({ detail: 'Failed to clean up the library' }, { status: 500 })
    }
}
