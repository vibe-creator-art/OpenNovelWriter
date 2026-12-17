import { prisma } from '@/lib/db'

function toNameKey(name: string) {
    return name.trim().toLowerCase()
}

export async function loadPromptNameKeys(params: { ownerId: string; excludeId?: string }) {
    const records = await prisma.prompt.findMany({
        where: {
            ownerId: params.ownerId,
            ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
        },
        select: { name: true },
    })

    const keys = new Set<string>()
    for (const record of records) {
        const key = toNameKey(record.name ?? '')
        if (key) keys.add(key)
    }
    return keys
}

export function getNextAvailableNumberedPromptName(baseName: string, existingKeys: Set<string>) {
    const trimmed = baseName.trim()
    const base = trimmed || 'Untitled'
    if (!existingKeys.has(toNameKey(base))) return base

    for (let i = 1; i < 10_000; i++) {
        const candidate = `${base} ${i}`
        if (!existingKeys.has(toNameKey(candidate))) return candidate
    }

    return `${base} ${Date.now()}`
}

export function toPromptNameKey(name: string) {
    return toNameKey(name)
}
