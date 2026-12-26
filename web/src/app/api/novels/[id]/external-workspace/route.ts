import path from 'node:path'

import { NextRequest } from 'next/server'

import { answer, badRequest, type RouteParams } from '@/lib/server/external-workspace/answer'
import {
    cleanDrafts,
    deleteExternalWorkspace,
    getExternalWorkspace,
    makeExternalWorkspace,
    moveExternalWorkspace,
} from '@/lib/server/external-workspace/workspace'

// Every method answers with the workspace as it is now.

const readBody = async (request: NextRequest) => (await request.json().catch(() => null) ?? {}) as { parent?: unknown; deleteDrafts?: unknown }
const isFolderPath = (value: unknown): value is string => typeof value === 'string' && path.isAbsolute(value)

// GET /api/novels/[id]/external-workspace
export async function GET(request: NextRequest, context: RouteParams) {
    return answer(request, context, getExternalWorkspace)
}

// POST /api/novels/[id]/external-workspace - Make it in this folder, or make the files of the one there is again: { parent?: string }
export async function POST(request: NextRequest, context: RouteParams) {
    const { parent } = await readBody(request)
    if (parent !== undefined && !isFolderPath(parent)) return badRequest('parent must be the full path of a folder')
    return answer(request, context, (novel) => makeExternalWorkspace(novel, parent))
}

// DELETE /api/novels/[id]/external-workspace - Drafts and the author's own files stay in the folder
export async function DELETE(request: NextRequest, context: RouteParams) {
    return answer(request, context, async (novel) => {
        await deleteExternalWorkspace(novel.id)
        return getExternalWorkspace(novel)
    })
}

// PATCH /api/novels/[id]/external-workspace - Move it into this folder: { parent: string }, or delete these old drafts: { deleteDrafts: string[] }
export async function PATCH(request: NextRequest, context: RouteParams) {
    const { parent, deleteDrafts } = await readBody(request)
    if (isFolderPath(parent)) return answer(request, context, (novel) => moveExternalWorkspace(novel, parent))
    if (Array.isArray(deleteDrafts) && deleteDrafts.every((name) => typeof name === 'string')) {
        return answer(request, context, (novel) => cleanDrafts(novel, deleteDrafts))
    }
    return badRequest('parent must be the full path of a folder, or deleteDrafts a list of names')
}
