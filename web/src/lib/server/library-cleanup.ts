import { prisma } from '@/lib/db'
import { findLibraryCleanupItems, type LibraryKind } from '@/lib/library-cleanup'
import { deleteAgent, listAgents } from '@/lib/server/agent-storage'
import { deleteSkill, listSkills } from '@/lib/server/skill-storage'
import { listBuiltinAgentPresetRegistryEntries } from '@/agent-presets'
import { listBuiltinPromptPresetRegistryEntries } from '@/presets'
import { listBuiltinSkillPresetRegistryEntries } from '@/skill-presets'

/** Names of everything the official presets of this kind ship now. */
export function listOfficialLibraryNames(kind: LibraryKind): string[] {
    if (kind === 'prompts') {
        return listBuiltinPromptPresetRegistryEntries().flatMap((entry) => entry.preset.bundle.prompts.map((prompt) => prompt.name))
    }
    if (kind === 'skills') {
        return listBuiltinSkillPresetRegistryEntries().flatMap((entry) => entry.skills.map((skill) => skill.name))
    }
    // An agent cloned from a preset is named after the preset.
    return listBuiltinAgentPresetRegistryEntries().map((entry) => entry.preset.metadata.name)
}

async function listLibraryItems(kind: LibraryKind, ownerId: string) {
    if (kind === 'prompts') {
        return prisma.prompt.findMany({
            where: { ownerId },
            select: { id: true, name: true, sourcePresetId: true },
        })
    }
    return kind === 'skills' ? listSkills(ownerId) : listAgents(ownerId)
}

/**
 * Deletes those of `ids` that the clean-up rule still selects and returns their ids. The rule is
 * applied again here because the library or the presets may have changed since the client asked.
 */
export async function cleanUpLibrary(params: { kind: LibraryKind; ownerId: string; ids: string[] }): Promise<string[]> {
    const { kind, ownerId } = params
    const requested = new Set(params.ids)
    if (requested.size === 0) return []

    const items = await listLibraryItems(kind, ownerId)
    const ids = findLibraryCleanupItems(items, listOfficialLibraryNames(kind))
        .map(({ item }) => item.id)
        .filter((id) => requested.has(id))
    if (ids.length === 0) return []

    if (kind === 'prompts') {
        await prisma.prompt.deleteMany({ where: { ownerId, id: { in: ids } } })
        return ids
    }
    // One at a time: each delete rewrites the JSON files shared by the user's folder.
    const remove = kind === 'skills' ? deleteSkill : deleteAgent
    const deleted: string[] = []
    for (const id of ids) {
        try {
            await remove(ownerId, id)
            deleted.push(id)
        } catch (error) {
            // The rest still go. The caller sees which of its ids are missing from the answer.
            console.error(`Library clean-up could not delete "${id}" from ${kind}:`, error)
        }
    }
    return deleted
}
