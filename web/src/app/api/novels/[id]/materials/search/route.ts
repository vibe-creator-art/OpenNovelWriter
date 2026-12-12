import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { MATERIAL_SEARCH_HITS_PER_MATERIAL, type MaterialFormat, type NovelMaterialSearchResult } from '@/lib/materials'
import { readSearchQuery } from '@/lib/server/material-access'
import { analyzeMaterial, searchMaterial } from '@/lib/server/material-text'

interface RouteParams {
    params: Promise<{ id: string }>
}

// GET /api/novels/[id]/materials/search?q= - One query over all of the novel's materials
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id: novelId } = await params
        const query = readSearchQuery(new URL(request.url).searchParams)
        if (query === null) {
            return NextResponse.json({ detail: 'The search text is empty or too long' }, { status: 400 })
        }

        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: { id: true },
        })

        if (!novel) {
            return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })
        }

        const materials = await prisma.material.findMany({
            where: { novelId },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
            select: { id: true, name: true, format: true },
        })

        const result: NovelMaterialSearchResult = { query, materials: [] }
        // One text at a time: a novel's materials together can be hundreds of megabytes.
        for (const material of materials) {
            if (request.signal.aborted) break
            const row = await prisma.material.findUnique({ where: { id: material.id }, select: { content: true } })
            if (!row) continue
            const format = material.format as MaterialFormat
            const { pages } = analyzeMaterial(row.content, format)
            const found = searchMaterial(row.content, pages, query, { offset: 0, limit: MATERIAL_SEARCH_HITS_PER_MATERIAL })
            if (found.total === 0) continue
            result.materials.push({ id: material.id, name: material.name, format, total: found.total, hits: found.hits })
        }

        return NextResponse.json(result)
    } catch (error) {
        console.error('Search materials error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
