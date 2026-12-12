import type {
    CustomTermCategory,
    TermCategoryId,
    TermEntry,
    TermEntryRelationDirection,
} from '@/components/editor/terms/types'

type SupportedLocale = 'zh' | 'en'

const PRESET_CATEGORY_LABELS: Record<SupportedLocale, Record<string, string>> = {
    zh: {
        characters: '角色',
        locations: '地点',
        items: '物品',
        lore: '设定',
        preset_skills: '技能',
        preset_talents: '天赋',
        preset_realms: '境界',
    },
    en: {
        characters: 'Character',
        locations: 'Location',
        items: 'Item',
        lore: 'Lore',
        preset_skills: 'Skills',
        preset_talents: 'Talents',
        preset_realms: 'Realms',
    },
}

function normalizeLocale(locale: string | null | undefined): SupportedLocale {
    return locale?.toLowerCase().startsWith('en') ? 'en' : 'zh'
}

function splitAliases(raw: string | undefined) {
    if (!raw) return []
    return raw
        .split(/[,\uFF0C\u3001;\uFF1B\n]/g)
        .map((part) => part.trim())
        .filter(Boolean)
}

export function splitTermExperiences(raw: string | undefined) {
    if (!raw) return []
    return raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
}

function formatTermRelationDirection(direction: TermEntryRelationDirection, locale: SupportedLocale) {
    if (locale === 'en') {
        if (direction === 'incoming') return 'from'
        if (direction === 'bidirectional') return 'with'
        return 'to'
    }
    if (direction === 'incoming') return '来自'
    if (direction === 'bidirectional') return '双向'
    return '指向'
}

export function getTermCategoryLabel(params: {
    categoryId: TermCategoryId
    locale?: string | null
    customCategories?: readonly CustomTermCategory[] | null | undefined
}) {
    const custom = params.customCategories?.find((item) => item.id === params.categoryId) ?? null
    if (custom?.label?.trim()) return custom.label.trim()

    const locale = normalizeLocale(params.locale)
    return PRESET_CATEGORY_LABELS[locale][params.categoryId] ?? String(params.categoryId)
}

export function renderTermTemplateValue(params: {
    entry: TermEntry | null
    termsById: ReadonlyMap<string, TermEntry>
    includeRelations: boolean
    includeExperiences: boolean
    locale?: string | null
    customCategories?: readonly CustomTermCategory[] | null | undefined
}) {
    const { entry } = params
    if (!entry || entry.archived) return ''

    const title = entry.title?.trim() ?? ''
    if (!title) return ''

    const locale = normalizeLocale(params.locale)
    const separator = locale === 'en' ? ', ' : '，'
    const categoryLabel = getTermCategoryLabel({
        categoryId: entry.categoryId,
        locale: params.locale,
        customCategories: params.customCategories,
    })
    const aliases = splitAliases(entry.aliases)
    const openTag = `<${categoryLabel}${separator}${['name=' + title, ...aliases].join(separator)}>`
    const relations = params.includeRelations
        ? (entry.relations ?? [])
              .map((relation) => {
                  const otherTitle = params.termsById.get(relation.otherId)?.title?.trim() ?? ''
                  if (!otherTitle) return ''

                  const direction = formatTermRelationDirection(relation.direction, locale)
                  const label = relation.label?.trim() ?? ''
                  const labelSuffix = label ? (locale === 'en' ? ` (${label})` : `（${label}）`) : ''
                  return `${direction} ${otherTitle}${labelSuffix}`
              })
              .filter(Boolean)
        : []
    const relationsBlock = relations.length
        ? [locale === 'en' ? 'Relations:' : '关系：', ...relations.map((item) => `- ${item}`)].join('\n')
        : ''
    const experiences = params.includeExperiences ? splitTermExperiences(entry.experiences) : []
    const experiencesBlock = experiences.length
        ? [locale === 'en' ? 'Experiences:' : '经历：', ...experiences.map((item) => `- ${item}`)].join('\n')
        : ''
    const body = [
        entry.subtitle?.trim(),
        entry.description?.trim(),
        relationsBlock,
        experiencesBlock,
        entry.researchNotes?.trim(),
    ].filter(Boolean)

    return [openTag, ...body, `</${categoryLabel}>`].join('\n').trim()
}

export function resolveTrackedTermIds(params: {
    mentionedTermIds: Iterable<string> | null | undefined
    termsById: ReadonlyMap<string, TermEntry>
}) {
    const out: string[] = []
    const seen = new Set<string>()

    for (const rawId of params.mentionedTermIds ?? []) {
        const id = typeof rawId === 'string' ? rawId.trim() : ''
        if (!id || seen.has(id)) continue

        const entry = params.termsById.get(id) ?? null
        const policy = entry?.aiContextPolicy ?? 'detected'
        if (!entry || entry.archived || policy === 'never') continue

        seen.add(id)
        out.push(id)
    }

    const alwaysIncluded = [...params.termsById.values()]
        .filter((entry) => !entry.archived && (entry.aiContextPolicy ?? 'detected') === 'always' && !seen.has(entry.id))
        .sort((left, right) => {
            const leftTitle = left.title?.trim() ?? left.id
            const rightTitle = right.title?.trim() ?? right.id
            return leftTitle.localeCompare(rightTitle, undefined, { sensitivity: 'base' })
        })

    for (const entry of alwaysIncluded) {
        seen.add(entry.id)
        out.push(entry.id)
    }

    return out
}

export function findRenderedTermIds(texts: string[], termValues: ReadonlyMap<string, string>) {
    return [...termValues].filter(([, value]) => value.trim() && texts.some((text) => text.includes(value.trim()))).map(([id]) => id)
}
