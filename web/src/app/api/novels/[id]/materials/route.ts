import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { MATERIAL_FORMATS, MATERIAL_MAX_BYTES, type MaterialFormat, type MaterialImportErrorCode, type MaterialListItem } from '@/lib/materials'
import { cleanMaterialName, MATERIAL_SUMMARY_SELECT, toMaterialSummary } from '@/lib/server/material-access'
import { materialStats, measureMaterial, rememberMaterialStats } from '@/lib/server/material-stats'
import { normalizeMaterialText } from '@/lib/server/material-text'
import { syncNovelWorkspaceMaterials } from '@/lib/server/novel-workspace'

interface RouteParams {
    params: Promise<{ id: string }>
}

/** Room for the multipart framing and the name field around the file. next.config.ts lets the proxy pass more than this. */
const MULTIPART_ALLOWANCE = 1024 * 1024

function refuseImport(status: number, code: MaterialImportErrorCode, detail: string) {
    return NextResponse.json({ detail, code }, { status })
}

// GET /api/novels/[id]/materials - The novel's materials in list order, each with the size of its text, without the text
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

        const materials = await prisma.material.findMany({
            where: { novelId },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
            select: MATERIAL_SUMMARY_SELECT,
        })

        const items: MaterialListItem[] = []
        // A text is read only the first time its material is listed, and one at a time: together they can be large.
        for (const material of materials) {
            const summary = toMaterialSummary(material)
            const stats = await materialStats(summary.id, summary.format, async () => {
                const row = await prisma.material.findUnique({ where: { id: summary.id }, select: { content: true } })
                return row ? row.content : null
            })
            // Deleted since the list was read.
            if (stats) items.push({ ...summary, ...stats })
        }

        return NextResponse.json(items)
    } catch (error) {
        console.error('List materials error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// POST /api/novels/[id]/materials - Import a text file (multipart: name, format, file) as a material
export async function POST(request: NextRequest, { params }: RouteParams) {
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

        // A body past the proxy's limit arrives cut short; its declared length still tells it was too large.
        if (Number(request.headers.get('content-length')) > MATERIAL_MAX_BYTES + MULTIPART_ALLOWANCE) {
            return refuseImport(413, 'too_large', 'The file is too large')
        }

        let form: FormData
        try {
            form = await request.formData()
        } catch {
            return refuseImport(400, 'invalid', 'The upload could not be read')
        }

        const file = form.get('file')
        if (!file || typeof file === 'string') {
            return refuseImport(400, 'invalid', 'No file was uploaded')
        }
        if (file.size > MATERIAL_MAX_BYTES) {
            return refuseImport(413, 'too_large', 'The file is too large')
        }
        const format = form.get('format')
        if (typeof format !== 'string' || !MATERIAL_FORMATS.includes(format as MaterialFormat)) {
            return refuseImport(400, 'invalid', 'Unknown material format')
        }

        let text: string
        try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        } catch {
            return refuseImport(400, 'invalid', 'The file is not UTF-8 text')
        }
        const content = normalizeMaterialText(text)
        if (!content.trim()) {
            return refuseImport(400, 'empty', 'The file has no text')
        }
        const nameField = form.get('name')
        const name = cleanMaterialName(typeof nameField === 'string' ? nameField : '')

        const last = await prisma.material.findFirst({
            where: { novelId },
            orderBy: { order: 'desc' },
            select: { order: true },
        })
        const order = (last?.order ?? -1) + 1

        const material = await prisma.material.create({
            data: { novelId, name, format, content, order },
            select: MATERIAL_SUMMARY_SELECT,
        })

        const stats = measureMaterial(content, format as MaterialFormat)
        rememberMaterialStats(material.id, stats)
        // The Agent's copy of the materials follows; the material is saved whether or not that works.
        try {
            await syncNovelWorkspaceMaterials(user.userId, novelId)
        } catch (error) {
            console.error('Sync workspace materials error:', error)
        }
        const item: MaterialListItem = { ...toMaterialSummary(material), ...stats }
        return NextResponse.json(item, { status: 201 })
    } catch (error) {
        console.error('Create material error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
