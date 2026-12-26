import { NextRequest, NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'

import { WorkspaceBlockedError, WorkspacePathError } from './folder'

export interface RouteParams {
    params: Promise<{ id: string }>
}

export const badRequest = (detail: string) => NextResponse.json({ detail }, { status: 400 })

/** Do the work for a novel of the author who asks, and answer with what comes of it. */
export async function answer(request: NextRequest, { params }: RouteParams, work: (novel: { id: string; ownerId: string; title: string }) => Promise<unknown>) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        const { id } = await params
        const novel = await prisma.novel.findFirst({ where: { id, ownerId: user.userId }, select: { id: true, ownerId: true, title: true } })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        return NextResponse.json(await work(novel))
    } catch (error) {
        if (error instanceof WorkspaceBlockedError) return NextResponse.json({ detail: error.message, blockedPath: error.blockedPath }, { status: 409 })
        if (error instanceof WorkspacePathError) return NextResponse.json({ detail: error.message, pathProblem: error.problem, folder: error.folder }, { status: 400 })
        console.error('External workspace error:', error)
        // Such as a folder ONW may not write to or a full disk: the author can do something about it.
        const { code, message } = error as NodeJS.ErrnoException
        return NextResponse.json({ detail: typeof code === 'string' && /^E[A-Z]+$/.test(code) ? message : 'Internal server error' }, { status: 500 })
    }
}
