import { prisma } from '@/lib/db'
import { MATERIAL_NOTE_MAX_LENGTH, MATERIAL_SEARCH_QUERY_MAX_LENGTH, type MaterialFormat, type MaterialSummary } from '@/lib/materials'

/** What the material routes read and answer with; a material's text only where it is needed. */
export const MATERIAL_SUMMARY_SELECT = {
    id: true,
    name: true,
    format: true,
    note: true,
    readOffset: true,
    order: true,
    novelId: true,
    createdAt: true,
    updatedAt: true,
} as const

const MATERIAL_NAME_MAX_LENGTH = 200

interface MaterialSummaryRow {
    id: string
    name: string
    format: string
    note: string
    readOffset: number
    order: number
    novelId: string
    createdAt: Date
    updatedAt: Date
}

export function toMaterialSummary(row: MaterialSummaryRow): MaterialSummary {
    return {
        id: row.id,
        name: row.name,
        // Only the import route writes it, and only a MaterialFormat.
        format: row.format as MaterialFormat,
        note: row.note,
        readOffset: row.readOffset,
        order: row.order,
        novelId: row.novelId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/** A material of the user's, without its text; null when there is none or it belongs to someone else. */
export function findUserMaterial(userId: string, id: string) {
    return prisma.material.findFirst({ where: { id, novel: { ownerId: userId } }, select: MATERIAL_SUMMARY_SELECT })
}

/** A material of the user's with its text. */
export function findUserMaterialWithContent(userId: string, id: string) {
    return prisma.material.findFirst({ where: { id, novel: { ownerId: userId } }, select: { ...MATERIAL_SUMMARY_SELECT, content: true } })
}

/** A text on one line, without surrounding space, at most `maxLength` characters. */
function cleanLine(text: string, maxLength: number): string {
    const line = text.slice(0, maxLength * 4).replace(/\s+/g, ' ').trim()
    return Array.from(line).slice(0, maxLength).join('').trim()
}

/** A material name on one line, without surrounding space, at most MATERIAL_NAME_MAX_LENGTH characters. */
export function cleanMaterialName(name: string): string {
    return cleanLine(name, MATERIAL_NAME_MAX_LENGTH)
}

/** A material's note on one line, without surrounding space, at most MATERIAL_NOTE_MAX_LENGTH characters. */
export function cleanMaterialNote(note: string): string {
    return cleanLine(note, MATERIAL_NOTE_MAX_LENGTH)
}

/** The trimmed `q` of a search request; null when it is empty or too long. */
export function readSearchQuery(searchParams: URLSearchParams): string | null {
    const query = (searchParams.get('q') ?? '').trim()
    return query && query.length <= MATERIAL_SEARCH_QUERY_MAX_LENGTH ? query : null
}

/** A non-negative whole number written in decimal; undefined when absent or empty, null when it is something else. */
export function readNonNegativeInteger(value: string | null): number | null | undefined {
    if (value === null || value === '') return undefined
    if (!/^\d{1,15}$/.test(value)) return null
    return Number(value)
}
