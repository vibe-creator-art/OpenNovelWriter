import { prisma } from '@/lib/db'
import { getTermStateEntries } from '@/lib/server/novel-workspace-terms.cjs'
import { assignShortIds } from '@/lib/short-id.cjs'

/** The things of a novel the Agent names by id. */
export const NOVEL_ID_KINDS = ['chapter', 'snippet', 'term', 'entity', 'fact', 'moment', 'episode'] as const
export type NovelIdKind = (typeof NOVEL_ID_KINDS)[number]

async function loadTerms(novelId: string) {
    const record = await prisma.novelTermState.findUnique({ where: { novelId }, select: { stateJson: true } })
    if (!record) return []
    let state: unknown
    try {
        state = JSON.parse(record.stateJson)
    } catch {
        return []
    }
    return getTermStateEntries(state).flatMap((entry: Record<string, unknown>) =>
        typeof entry.id === 'string' && entry.id.trim() ? [{ id: entry.id.trim(), title: String(entry.title ?? '') }] : [])
}

/** Every id of a kind in the novel, archived terms and replaced sources included. */
export async function loadNovelIds(novelId: string, kind: NovelIdKind): Promise<string[]> {
    const query = { where: { novelId }, select: { id: true } } as const
    const rows = kind === 'chapter' ? await prisma.chapter.findMany(query)
        : kind === 'snippet' ? await prisma.snippet.findMany(query)
        : kind === 'term' ? await loadTerms(novelId)
        : kind === 'entity' ? await prisma.storyEntity.findMany(query)
        : kind === 'fact' ? await prisma.storyFact.findMany(query)
        : kind === 'moment' ? await prisma.storyMoment.findMany(query)
        : await prisma.storyEpisode.findMany(query)
    return rows.map((row: { id: string }) => row.id)
}

/** Full id → short id for the given kinds. One map holds them all: no two things share a full id. */
export async function loadShortIds(novelId: string, kinds: readonly NovelIdKind[] = NOVEL_ID_KINDS): Promise<Map<string, string>> {
    const maps = await Promise.all(kinds.map(async (kind) => assignShortIds(await loadNovelIds(novelId, kind))))
    return new Map(maps.flatMap((map) => [...map]))
}

/** What a few ids of a kind are, in words, for a message that has to tell them apart. */
export async function nameNovelIds(novelId: string, kind: NovelIdKind, ids: string[]): Promise<Map<string, string>> {
    const where = { novelId, id: { in: ids } }
    const rows: Array<{ id: string; name: string }> = kind === 'chapter' ? (await prisma.chapter.findMany({ where, select: { id: true, title: true } })).map(({ id, title }) => ({ id, name: title }))
        : kind === 'snippet' ? (await prisma.snippet.findMany({ where, select: { id: true, title: true } })).map(({ id, title }) => ({ id, name: title }))
        : kind === 'term' ? (await loadTerms(novelId)).map(({ id, title }: { id: string; title: string }) => ({ id, name: title }))
        : kind === 'entity' ? await prisma.storyEntity.findMany({ where, select: { id: true, name: true } })
        : kind === 'fact' ? (await prisma.storyFact.findMany({ where, select: { id: true, factText: true } })).map(({ id, factText }) => ({ id, name: factText }))
        : kind === 'moment' ? (await prisma.storyMoment.findMany({ where, select: { id: true, label: true } })).map(({ id, label }) => ({ id, name: label }))
        : (await prisma.storyEpisode.findMany({ where, select: { id: true, content: true } })).map(({ id, content }) => ({ id, name: content }))
    return new Map(rows.map(({ id, name }) => [id, name.replace(/\s+/g, ' ').trim()]))
}
