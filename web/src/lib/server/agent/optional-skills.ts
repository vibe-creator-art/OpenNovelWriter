import { prisma } from '@/lib/db'
import { OPTIONAL_BUILTIN_SKILLS, isOptionalBuiltinSkill, type OptionalBuiltinSkill } from '@/lib/skills'

/** The optional built-in skills a stored list turns on, in their fixed order; unknown names are dropped. */
export function parseOptionalSkills(value: string | null | undefined): OptionalBuiltinSkill[] {
    let names: unknown
    try {
        names = JSON.parse(value || '[]')
    } catch {
        return []
    }
    const enabled = new Set(Array.isArray(names) ? names.filter(isOptionalBuiltinSkill) : [])
    return OPTIONAL_BUILTIN_SKILLS.filter((name) => enabled.has(name))
}

export async function getEnabledOptionalSkills(ownerId: string) {
    const user = await prisma.user.findUnique({ where: { id: ownerId }, select: { agentOptionalSkillsJson: true } })
    return parseOptionalSkills(user?.agentOptionalSkillsJson)
}

export async function setOptionalSkillEnabled(ownerId: string, name: OptionalBuiltinSkill, enabled: boolean) {
    const current = new Set(await getEnabledOptionalSkills(ownerId))
    if (enabled) current.add(name)
    else current.delete(name)
    const next = OPTIONAL_BUILTIN_SKILLS.filter((item) => current.has(item))
    await prisma.user.update({ where: { id: ownerId }, data: { agentOptionalSkillsJson: JSON.stringify(next) } })
    return next
}
