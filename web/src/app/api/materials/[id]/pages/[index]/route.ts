import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import type { MaterialFormat } from '@/lib/materials'
import { findUserMaterialWithContent, readNonNegativeInteger } from '@/lib/server/material-access'
import { analyzeMaterial, readMaterialPage } from '@/lib/server/material-text'

interface RouteParams {
    params: Promise<{ id: string; index: string }>
}

// GET /api/materials/[id]/pages/[index] - One page of a material, with its text
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id, index } = await params
        const pageIndex = readNonNegativeInteger(index)
        if (typeof pageIndex !== 'number') {
            return NextResponse.json({ detail: 'Page not found' }, { status: 404 })
        }

        const material = await findUserMaterialWithContent(user.userId, id)
        if (!material) {
            return NextResponse.json({ detail: 'Material not found' }, { status: 404 })
        }

        const { pages } = analyzeMaterial(material.content, material.format as MaterialFormat)
        const page = readMaterialPage(material.content, pages, pageIndex)
        if (!page) {
            return NextResponse.json({ detail: 'Page not found' }, { status: 404 })
        }

        return NextResponse.json(page)
    } catch (error) {
        console.error('Get material page error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
