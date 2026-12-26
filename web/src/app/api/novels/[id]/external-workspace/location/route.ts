import path from 'node:path'

import { NextRequest } from 'next/server'

import { answer, badRequest, type RouteParams } from '@/lib/server/external-workspace/answer'
import { DRIVES } from '@/lib/server/external-workspace/folder'
import { getWorkspaceLocation } from '@/lib/server/external-workspace/workspace'

// GET /api/novels/[id]/external-workspace/location?at=<folder> - The folders in one of this machine, and what would come of putting the workspace there
export async function GET(request: NextRequest, context: RouteParams) {
    const at = request.nextUrl.searchParams.get('at') ?? undefined
    if (at !== undefined && at !== DRIVES && !path.isAbsolute(at)) return badRequest('at must be the full path of a folder')
    return answer(request, context, (novel) => getWorkspaceLocation(novel, at))
}
