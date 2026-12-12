import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { MATERIAL_SEARCH_PAGE_SIZE, type MaterialFormat } from '@/lib/materials'
import { findUserMaterialWithContent, readNonNegativeInteger, readSearchQuery } from '@/lib/server/material-access'
import { analyzeMaterial, searchMaterial } from '@/lib/server/material-text'

interface RouteParams {
    params: Promise<{ id: string }>
}

const MAX_SEARCH_LIMIT = 200

// GET /api/materials/[id]/search?q=&offset=&limit=&from= - A window of the matches in one material
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const searchParams = new URL(request.url).searchParams
        const query = readSearchQuery(searchParams)
        if (query === null) {
            return NextResponse.json({ detail: 'The search text is empty or too long' }, { status: 400 })
        }
        const offset = readNonNegativeInteger(searchParams.get('offset'))
        const limit = readNonNegativeInteger(searchParams.get('limit'))
        const from = readNonNegativeInteger(searchParams.get('from'))
        if (offset === null || limit === null || from === null) {
            return NextResponse.json({ detail: 'offset, limit and from must be non-negative integers' }, { status: 400 })
        }

        const material = await findUserMaterialWithContent(user.userId, id)
        if (!material) {
            return NextResponse.json({ detail: 'Material not found' }, { status: 404 })
        }

        const { pages } = analyzeMaterial(material.content, material.format as MaterialFormat)
        return NextResponse.json(searchMaterial(material.content, pages, query, {
            offset: offset ?? 0,
            limit: Math.min(limit ?? MATERIAL_SEARCH_PAGE_SIZE, MAX_SEARCH_LIMIT),
            from,
        }))
    } catch (error) {
        console.error('Search material error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
