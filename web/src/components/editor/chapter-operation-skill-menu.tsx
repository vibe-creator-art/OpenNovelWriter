'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { List, Sparkles } from 'lucide-react'
import { skillApi, type Skill } from '@/lib/api'
import {
    DropdownMenuItem,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'

/** The chapter menu's chapter-operation submenu: the enabled `chapter_action` skills; picking one starts an Agent session. */
export function ChapterOperationSkillMenu({ onRunSkill }: { onRunSkill: (skill: Skill) => void }) {
    const tSkills = useTranslations('skills')
    const t = useTranslations('editor.chapter')
    const [skills, setSkills] = useState<Skill[] | null>(null)

    useEffect(() => {
        let cancelled = false
        void skillApi.list()
            .then((data) => {
                if (cancelled) return
                setSkills((data.skills ?? []).filter((skill) => skill.enabled && skill.category === 'chapter_action'))
            })
            .catch(() => {
                if (!cancelled) setSkills([])
            })
        return () => {
            cancelled = true
        }
    }, [])

    return (
        <DropdownMenuSub>
            <DropdownMenuSubTrigger>
                <List className="h-4 w-4" />
                {tSkills('categories.chapterAction')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-[18rem]">
                {skills === null ? (
                    <DropdownMenuItem disabled>{tSkills('library.loading')}</DropdownMenuItem>
                ) : skills.length === 0 ? (
                    <DropdownMenuItem disabled>{t('noOperationSkills')}</DropdownMenuItem>
                ) : (
                    skills.map((skill) => (
                        <DropdownMenuItem key={skill.id} className="items-start" onSelect={() => onRunSkill(skill)}>
                            <span className="flex min-w-0 flex-col gap-0.5">
                                <span className="flex min-w-0 items-center gap-2">
                                    <Sparkles className="h-4 w-4 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{skill.name}</span>
                                </span>
                                {skill.description && (
                                    <span className="line-clamp-1 pl-6 text-xs text-muted-foreground">
                                        {skill.description}
                                    </span>
                                )}
                            </span>
                        </DropdownMenuItem>
                    ))
                )}
            </DropdownMenuSubContent>
        </DropdownMenuSub>
    )
}
