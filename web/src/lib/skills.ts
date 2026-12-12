export const SKILL_CATEGORIES = [
    'chapter_continuation',
    'chapter_action',
    'ai_chat',
] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

export const RESERVED_SKILL_SLASH_COMMANDS = ['compact'] as const

/** Built-in agent skills that stay off until the user turns them on (Skills page, stored per user). */
export const OPTIONAL_BUILTIN_SKILLS = ['edit-prompts', 'edit-skills', 'onw-pet-studio'] as const

export type OptionalBuiltinSkill = (typeof OPTIONAL_BUILTIN_SKILLS)[number]

/**
 * Every skill shipped in agent-core/skills, the optional ones included. Pi keeps the first skill of
 * a name and is given the built-in ones first, so a user skill under one of these names would never
 * load: saving one is refused.
 */
export const BUILTIN_SKILLS = [
    'edit-manuscript',
    'edit-outlines',
    'edit-snippets',
    'edit-terms',
    'onw-imagegen',
    'story-context-retrieval',
    'story-state',
    ...OPTIONAL_BUILTIN_SKILLS,
] as const

/** Compared the way user skill names are compared with each other: trimmed, any case. */
export function isBuiltinSkillName(name: string) {
    return (BUILTIN_SKILLS as readonly string[]).includes(name.trim().toLowerCase())
}

export function isOptionalBuiltinSkill(value: unknown): value is OptionalBuiltinSkill {
    return typeof value === 'string' && (OPTIONAL_BUILTIN_SKILLS as readonly string[]).includes(value)
}

export function isSkillCategory(value: unknown): value is SkillCategory {
    return typeof value === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(value)
}

export function normalizeSkillCategory(value: unknown): SkillCategory | null {
    return isSkillCategory(value) ? value : null
}

export function getSkillCategoryForSession(sessionCategory: unknown): SkillCategory | null {
    switch (sessionCategory) {
        case 'general': return 'ai_chat'
        case 'chapter_continuation': return 'chapter_continuation'
        case 'chapter_operation': return 'chapter_action'
        default: return null
    }
}

export function isSkillAvailableInSession(skill: { enabled: boolean; category: unknown }, sessionCategory: unknown) {
    const category = getSkillCategoryForSession(sessionCategory)
    return skill.enabled && category !== null && skill.category === category
}

export function isReservedSkillSlashCommand(name: string) {
    return (RESERVED_SKILL_SLASH_COMMANDS as readonly string[]).includes(name.trim().toLowerCase())
}
