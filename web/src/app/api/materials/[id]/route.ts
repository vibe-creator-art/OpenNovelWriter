import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import type { MaterialDocument } from '@/lib/materials'
import {
    cleanMaterialName,
    cleanMaterialNote,
    findUserMaterial,
    findUserMaterialWithContent,
    MATERIAL_SUMMARY_SELECT,
    toMaterialSummary,
} from '@/lib/server/material-access'
import { forgetMaterialStats } from '@/lib/server/material-stats'
import { analyzeMaterial } from '@/lib/server/material-text'
import { syncNovelWorkspaceMaterials } from '@/lib/server/novel-workspace'

interface RouteParams {
    params: Promise<{ id: string }>
}

/** Prisma's Int is 32-bit; no stored text is anywhere near this long. */
const MAX_READ_OFFSET = 2_147_483_647

/** Brings the Agent's copy of the novel's materials up to date; the change is saved whether or not that works. */
async function syncAgentMaterials(userId: string, novelId: string) {
    try {
        await syncNovelWorkspaceMaterials(userId, novelId)
    } catch (error) {
        console.error('Sync workspace materials error:', error)
    }
}

// GET /api/materials/[id] - A material's headings and pages, without its text
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const material = await findUserMaterialWithContent(user.userId, id)
        if (!material) {
            return NextResponse.json({ detail: 'Material not found' }, { status: 404 })
        }

        const summary = toMaterialSummary(material)
        const { headings, pages } = analyzeMaterial(material.content, summary.format)
        const materialDocument: MaterialDocument = { ...summary, charCount: material.content.length, headings, pages }
        return NextResponse.json(materialDocument)
    } catch (error) {
        console.error('Get material error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// PATCH /api/materials/[id] - Rename, change the note, or keep where the reader left off
export async function PATCH(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params
        const body: unknown = await request.json().catch(() => null)
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return NextResponse.json({ detail: 'Invalid request body' }, { status: 400 })
        }

        const { name, note, readOffset } = body as { name?: unknown; note?: unknown; readOffset?: unknown }
        const data: { name?: string; note?: string; readOffset?: number } = {}
        if (name !== undefined) {
            if (typeof name !== 'string') {
                return NextResponse.json({ detail: 'name must be a string' }, { status: 400 })
            }
            data.name = cleanMaterialName(name)
        }
        if (note !== undefined) {
            if (typeof note !== 'string') {
                return NextResponse.json({ detail: 'note must be a string' }, { status: 400 })
            }
            data.note = cleanMaterialNote(note)
        }
        if (readOffset !== undefined) {
            if (typeof readOffset !== 'number' || !Number.isInteger(readOffset) || readOffset < 0 || readOffset > MAX_READ_OFFSET) {
                return NextResponse.json({ detail: 'readOffset must be a non-negative integer' }, { status: 400 })
            }
            data.readOffset = readOffset
        }
        if (Object.keys(data).length === 0) {
            return NextResponse.json({ detail: 'Nothing to update' }, { status: 400 })
        }

        const existing = await findUserMaterial(user.userId, id)
        if (!existing) {
            return NextResponse.json({ detail: 'Material not found' }, { status: 404 })
        }

        const material = await prisma.material.update({
            where: { id },
            data,
            select: MATERIAL_SUMMARY_SELECT,
        })
        // The Agent's index shows the name and the note; the reading place, saved on every page turn, it does not.
        if ((data.name !== undefined && data.name !== existing.name) || (data.note !== undefined && data.note !== existing.note)) {
            await syncAgentMaterials(user.userId, existing.novelId)
        }

        return NextResponse.json(toMaterialSummary(material))
    } catch (error) {
        console.error('Update material error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}

// DELETE /api/materials/[id] - Delete a material
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) {
            return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })
        }

        const { id } = await params

        const existing = await findUserMaterial(user.userId, id)
        if (!existing) {
            return NextResponse.json({ detail: 'Material not found' }, { status: 404 })
        }

        await prisma.material.delete({ where: { id } })
        forgetMaterialStats(id)
        await syncAgentMaterials(user.userId, existing.novelId)

        return NextResponse.json({ message: 'Material deleted successfully' })
    } catch (error) {
        console.error('Delete material error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
