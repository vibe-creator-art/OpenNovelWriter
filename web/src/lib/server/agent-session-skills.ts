import path from 'node:path'

import { isSkillAvailableInSession } from '@/lib/skills'
import { getUserSkillsRoot, readSkill } from '@/lib/server/skill-storage'

export type AgentSkillReference = { id: string; name: string; path: string }

export class AgentSkillUnavailableError extends Error {}

export async function resolveAgentSessionSkillReferences(input: {
    ownerId: string
    sessionCategory: unknown
    content: string
    skillIds?: unknown
}): Promise<AgentSkillReference[]> {
    const ids = new Set([
        ...Array.from(input.content.matchAll(/\[[^\]]+\]\(skill:([^)]+)\)/g), (match) => match[1]),
        ...(Array.isArray(input.skillIds)
            ? input.skillIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            : []),
    ])
    return Promise.all([...ids].map(async (id) => {
        const skill = await readSkill(input.ownerId, id).catch(() => null)
        if (!skill || !isSkillAvailableInSession(skill, input.sessionCategory)) {
            throw new AgentSkillUnavailableError(`Skill "${skill?.name ?? id}" is not available in this session.`)
        }
        return { id: skill.id, name: skill.name, path: path.join(getUserSkillsRoot(input.ownerId), skill.id, 'SKILL.md') }
    }))
}
