'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Package } from 'lucide-react'

import { LibraryNotice, LibrarySection, LibrarySwitch } from '@/components/editor/library/library-frame'
import { builtinSkillApi } from '@/lib/api'
import { OPTIONAL_BUILTIN_SKILLS, type OptionalBuiltinSkill } from '@/lib/skills'

const SKILL_TRANSLATION_KEY: Record<OptionalBuiltinSkill, string> = {
    'edit-prompts': 'editPrompts',
    'edit-skills': 'editSkills',
    'onw-pet-studio': 'onwPetStudio',
}

/** Optional built-in agent skills: off until the user turns them on, so they cost nothing per turn. */
export function BuiltinSkillsSection() {
    const t = useTranslations('skills.builtin')
    const [expanded, setExpanded] = useState(false)
    const [enabled, setEnabled] = useState<OptionalBuiltinSkill[] | null>(null)
    const [saving, setSaving] = useState<OptionalBuiltinSkill | null>(null)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let active = true
        void builtinSkillApi.listEnabled()
            .then((result) => { if (active) setEnabled(result.enabled) })
            .catch((err) => { if (active) setError(err instanceof Error ? err.message : t('loadFailed')) })
        return () => { active = false }
    }, [t])

    const toggle = (name: OptionalBuiltinSkill, next: boolean) => {
        setSaving(name)
        setError(null)
        void builtinSkillApi.setEnabled(name, next)
            .then((result) => setEnabled(result.enabled))
            .catch((err) => setError(err instanceof Error ? err.message : t('saveFailed')))
            .finally(() => setSaving(null))
    }

    return (
        <LibrarySection
            icon={Package}
            label={t('title')}
            count={enabled ? `${enabled.length} / ${OPTIONAL_BUILTIN_SKILLS.length}` : undefined}
            expanded={expanded}
            onToggle={() => setExpanded((current) => !current)}
        >
            <p className="px-2 pb-1 text-xs leading-5 text-muted-foreground">{t('description')}</p>
            {error && (
                <LibraryNotice tone="danger" className="mx-2 mb-1 text-xs">
                    {error}
                </LibraryNotice>
            )}
            {OPTIONAL_BUILTIN_SKILLS.map((name) => {
                const key = SKILL_TRANSLATION_KEY[name]
                const id = `builtin-skill-${name}`
                return (
                    <div key={name} className="flex items-start gap-2 rounded-md px-2 py-1.5">
                        <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                            <div className="text-sm leading-5">{t(`items.${key}.name`)}</div>
                            <p className="text-xs leading-5 text-muted-foreground">{t(`items.${key}.description`)}</p>
                        </label>
                        <LibrarySwitch
                            id={id}
                            checked={enabled?.includes(name) ?? false}
                            disabled={enabled === null || saving !== null}
                            onCheckedChange={(next) => toggle(name, next)}
                            className="mt-0.5"
                        />
                    </div>
                )
            })}
        </LibrarySection>
    )
}
