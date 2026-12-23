'use client'

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
    ChevronDown,
    Copy,
    FolderOpen,
    List,
    MessageCircle,
    MoreVertical,
    PenLine,
    Plus,
    Sparkles,
    Trash2,
    Upload,
    Wand2,
    type LucideIcon,
} from 'lucide-react'

import {
    ApiError,
    skillApi,
    skillPresetApi,
    type BuiltinSkillPreset,
    type Skill,
} from '@/lib/api'
import { findLibraryCleanupItems } from '@/lib/library-cleanup'
import { joinFrontmatter, readFrontmatterField, setFrontmatterField, splitFrontmatter } from '@/lib/skill-frontmatter.cjs'
import { isBuiltinSkillName, normalizeSkillCategory, type SkillCategory } from '@/lib/skills'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
    LIBRARY_CATEGORY_TONE,
    LIBRARY_MENU,
    LibraryChip,
    LibraryChipButton,
    LibraryDescriptionInput,
    LibraryDetail,
    LibraryDocEditor,
    LibraryEmptyDetail,
    LibraryHeader,
    LibraryHeaderAction,
    LibraryLayout,
    LibraryLockMark,
    LibraryPresetSource,
    LibraryRow,
    LibrarySaveStatus,
    LibrarySection,
    LibrarySectionEmpty,
    LibrarySidebar,
    LibrarySkeleton,
    LibrarySwitch,
    LibraryTitleInput,
} from '@/components/editor/library/library-frame'
import { closingSave } from '@/components/editor/library/draft-saver'
import { LibraryCleanup, type LibraryCleanupEntry } from '@/components/editor/library/library-cleanup'
import { useDraftSaver } from '@/components/editor/library/use-draft-saver'
import { useItemKey } from '@/components/editor/library/use-item-key'
import { useLibraryItemOpen } from '@/components/editor/library/use-library-item-open'
import { LibraryPresetSection } from '@/components/editor/library/library-preset-section'
import { PanelEmpty, PanelSearch } from '@/components/editor/panel-list'
import { BuiltinSkillsSection } from '@/components/editor/skills/builtin-skills-section'
import { SkillPresetPublishDialog } from '@/components/editor/skills/skill-preset-publish-dialog'
import { SkillDirectoryBrowserDialog } from '@/components/editor/skills/skill-directory-browser-dialog'

const CATEGORY_ITEMS: Array<{ id: SkillCategory; icon: LucideIcon; translationKey: string }> = [
    { id: 'chapter_continuation', icon: PenLine, translationKey: 'chapterContinuation' },
    { id: 'chapter_action', icon: List, translationKey: 'chapterAction' },
    { id: 'ai_chat', icon: MessageCircle, translationKey: 'aiChat' },
]

const DEFAULT_EXPANDED_CATEGORIES: Record<SkillCategory, boolean> = {
    chapter_continuation: true,
    chapter_action: true,
    ai_chat: true,
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/** What the editor holds of a skill: SKILL.md, and the category ONW keeps beside it. */
type SkillDraft = {
    content: string
    category: SkillCategory
}

type SavedSkill = SkillDraft & Pick<Skill, 'id'>

type MiddlePanelSkillsProps = {
    novelId?: string
}

/** Replace the body while keeping the frontmatter, which is edited through the fields above the editor.
 *  Verbatim (no trimming), so that editing is stable: trimming on every render would fight edits at the
 *  very top (e.g. pressing Enter on line 1 would be undone, and the controlled textarea would jump the
 *  caret to the end). The body is flushed to the top once on load via {@link normalizeSkillDraftContent}. */
function replaceSkillBody(content: string, body: string) {
    const { frontmatter } = splitFrontmatter(content)
    return frontmatter ? joinFrontmatter(frontmatter, body) : body
}

/** Strip the blank line(s) between the frontmatter and the body once, when a skill is loaded into the
 *  draft, so the body renders flush to the top without a non-idempotent per-render transform. */
function normalizeSkillDraftContent(content: string) {
    return replaceSkillBody(content, splitFrontmatter(content).body.replace(/^\n+/, ''))
}

function getSkillCategory(skill: Skill) {
    return normalizeSkillCategory(skill.category) ?? 'ai_chat'
}

function isSameDraft(left: SkillDraft, right: SkillDraft) {
    return left.content === right.content && left.category === right.category
}

export function MiddlePanelSkills({ novelId }: MiddlePanelSkillsProps) {
    const t = useTranslations('skills')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [skills, setSkills] = useState<Skill[]>([])
    const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null)
    const [activeCategory, setActiveCategory] = useState<SkillCategory>('chapter_continuation')
    const [expandedCategories, setExpandedCategories] = useState<Record<SkillCategory, boolean>>(DEFAULT_EXPANDED_CATEGORIES)
    const [searchQuery, setSearchQuery] = useState('')
    const [draftContent, setDraftContent] = useState('')
    const [draftCategory, setDraftCategory] = useState<SkillCategory | null>(null)
    const [directoryBrowserOpen, setDirectoryBrowserOpen] = useState(false)
    const [saveState, setSaveState] = useState<SaveState>('idle')

    const [builtinPresets, setBuiltinPresets] = useState<BuiltinSkillPreset[]>([])
    const [builtinPresetsLoading, setBuiltinPresetsLoading] = useState(true)
    const [builtinPresetsError, setBuiltinPresetsError] = useState<string | null>(null)
    const [presetAuthoringEnabled, setPresetAuthoringEnabled] = useState(false)
    const [cloningPresetId, setCloningPresetId] = useState<string | null>(null)
    const [cloningAllPresets, setCloningAllPresets] = useState(false)
    const [cloneOverwritePresetId, setCloneOverwritePresetId] = useState<string | null>(null)
    const [cloneConflictNames, setCloneConflictNames] = useState<string[]>([])
    const [cloneOverwriteConfirmOpen, setCloneOverwriteConfirmOpen] = useState(false)
    const [publishDialogOpen, setPublishDialogOpen] = useState(false)
    const [publishDialogMode, setPublishDialogMode] = useState<'create' | 'overwrite'>('create')
    const [publishPresetName, setPublishPresetName] = useState('')
    const [publishDescription, setPublishDescription] = useState('')
    const [publishEnabled, setPublishEnabled] = useState(true)
    const [publishOverwritePresetId, setPublishOverwritePresetId] = useState('')
    const [publishBusy, setPublishBusy] = useState(false)
    const [publishError, setPublishError] = useState<string | null>(null)

    // The open skill as it is stored. A save that renames it gives it a new id.
    const lastSavedRef = useRef<SavedSkill | null>(null)
    const latestDraftRef = useRef<SkillDraft>({ content: '', category: 'ai_chat' })
    const hasRestoredViewStateRef = useRef(false)
    const hasInitializedPersistenceRef = useRef(false)

    const storageKey = useMemo(() => `editor_skill_view_state_${novelId ?? 'global'}`, [novelId])
    const [itemOpen, setItemOpen] = useLibraryItemOpen('skills', novelId)
    const { itemKey, expectCopy, showItem } = useItemKey()

    const categories = useMemo(
        () =>
            CATEGORY_ITEMS.map((item) => ({
                ...item,
                label: t(`categories.${item.translationKey}`),
            })),
        [t]
    )

    const loadSkills = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            await closingSave()
            const { skills: list } = await skillApi.list()
            setSkills(list)
            setSelectedSkillId((prevSelected) => {
                if (!prevSelected) return list[0]?.id ?? null
                if (list.some((skill) => skill.id === prevSelected)) return prevSelected
                // The save that ran while this tab closed may have renamed it: it is the one written last then.
                return [...list].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]?.id ?? null
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : t('errors.loadFailed')
            setError(message)
        } finally {
            setLoading(false)
        }
    }, [t])

    useEffect(() => {
        void loadSkills()
    }, [loadSkills])

    const loadBuiltinPresets = useCallback(async () => {
        setBuiltinPresetsLoading(true)
        setBuiltinPresetsError(null)
        try {
            const { authoringEnabled, presets } = await skillPresetApi.list()
            setPresetAuthoringEnabled(authoringEnabled)
            setBuiltinPresets(presets)
            setPublishOverwritePresetId((prev) => {
                if (prev && presets.some((preset) => preset.presetId === prev)) return prev
                return presets[0]?.presetId ?? ''
            })
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load presets'
            setBuiltinPresetsError(message)
        } finally {
            setBuiltinPresetsLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadBuiltinPresets()
    }, [loadBuiltinPresets])

    useEffect(() => {
        if (typeof window === 'undefined') return
        if (hasRestoredViewStateRef.current) return

        const raw = window.localStorage.getItem(storageKey)
        if (raw) {
            try {
                const parsed = JSON.parse(raw) as {
                    selectedSkillId?: string | null
                    activeCategory?: SkillCategory
                    expandedCategories?: Partial<Record<SkillCategory, boolean>>
                }
                startTransition(() => {
                    if (typeof parsed.selectedSkillId === 'string' && parsed.selectedSkillId.trim()) {
                        setSelectedSkillId(parsed.selectedSkillId)
                    }
                    const restoredCategory = normalizeSkillCategory(parsed.activeCategory)
                    if (restoredCategory) setActiveCategory(restoredCategory)
                    if (parsed.expandedCategories && typeof parsed.expandedCategories === 'object') {
                        setExpandedCategories((prev) => ({ ...prev, ...parsed.expandedCategories }))
                    }
                })
            } catch {
                // Ignore invalid local state.
            }
        }

        hasRestoredViewStateRef.current = true
    }, [storageKey])

    useEffect(() => {
        if (typeof window === 'undefined') return
        if (!hasRestoredViewStateRef.current) return
        if (!hasInitializedPersistenceRef.current) {
            hasInitializedPersistenceRef.current = true
            return
        }

        window.localStorage.setItem(
            storageKey,
            JSON.stringify({
                selectedSkillId,
                activeCategory,
                expandedCategories,
            })
        )
    }, [activeCategory, expandedCategories, selectedSkillId, storageKey])

    const selectedSkill = useMemo(
        () => skills.find((skill) => skill.id === selectedSkillId) ?? null,
        [selectedSkillId, skills]
    )
    // A skill cloned from an official preset is read-only unless the user is in preset-authoring mode.
    // Editing requires cloning it first (which yields an unmarked, editable copy).
    const editorReadOnly = useMemo(
        () => Boolean(selectedSkill?.sourcePresetId) && !presetAuthoringEnabled,
        [presetAuthoringEnabled, selectedSkill?.sourcePresetId]
    )
    // For a preset-sourced skill: the cloned revision and whether the official preset is now newer.
    const skillPresetUpdate = useMemo(() => {
        const sourceId = selectedSkill?.sourcePresetId ?? null
        const clonedRevision = selectedSkill?.sourcePresetRevision ?? null
        if (!sourceId) return { sourceId: null as string | null, clonedRevision: null as number | null, newerRevision: null as number | null }
        const current = builtinPresets.find((preset) => preset.presetId === sourceId) ?? null
        const newerRevision = current != null && clonedRevision != null && current.revision > clonedRevision ? current.revision : null
        return { sourceId, clonedRevision, newerRevision }
    }, [builtinPresets, selectedSkill?.sourcePresetId, selectedSkill?.sourcePresetRevision])
    const draftSkillName = useMemo(
        () => readFrontmatterField(draftContent, 'name') ?? selectedSkill?.name ?? '',
        [draftContent, selectedSkill?.name]
    )
    const draftSkillDescription = useMemo(
        () => readFrontmatterField(draftContent, 'description') ?? selectedSkill?.description ?? '',
        [draftContent, selectedSkill?.description]
    )
    // The editor holds only the body. Official SKILL.md frontmatter (name/description) is hidden;
    // ONW-only category metadata is edited separately and stored in onw.json.
    const draftSkillBody = useMemo(() => splitFrontmatter(draftContent).body, [draftContent])
    const draftSkillCategory = draftCategory

    const showDraft = useCallback((draft: SkillDraft) => {
        latestDraftRef.current = draft
        setDraftContent(draft.content)
        setDraftCategory(draft.category)
    }, [])

    useEffect(() => {
        if (!selectedSkill) {
            setDraftContent('')
            setDraftCategory(null)
            setSaveState('idle')
            lastSavedRef.current = null
            return
        }

        const { id } = selectedSkill
        const content = normalizeSkillDraftContent(selectedSkill.content)
        const category = getSkillCategory(selectedSkill)
        const lastSaved = lastSavedRef.current
        // The text this editor saved itself, or the same text on a skill that was turned on or off.
        // The author may have typed on since, so the draft stays.
        if (lastSaved?.id === id && normalizeSkillDraftContent(lastSaved.content) === content && lastSaved.category === category) return

        if (lastSaved?.id !== id) showItem(id)
        showDraft({ content, category })
        lastSavedRef.current = { id, content, category }
        setSaveState('idle')
        setActiveCategory(category)
    }, [selectedSkill, showDraft, showItem])

    const getSkillNameError = (content: string) => {
        const name = readFrontmatterField(content, 'name')?.trim() ?? ''
        if (!name) return t('errors.nameCannotBeEmpty')
        // The server refuses it too: the Agent would load the built-in skill and never this one.
        if (isBuiltinSkillName(name)) return t('errors.nameTakenByBuiltin')

        const nameKey = name.toLowerCase()
        const duplicate = skills.some(
            (skill) => skill.id !== selectedSkillId && skill.name.trim().toLowerCase() === nameKey
        )
        return duplicate ? t('errors.nameAlreadyExists') : null
    }

    /** Sends one state of the draft to the server. Resolves to whether it was saved. */
    const saveDraft = async (skillId: string, draft: SkillDraft) => {
        setSaveState('saving')
        try {
            const { skill } = await skillApi.update(skillId, draft)
            setSkills((prev) => prev.map((item) => (item.id === skillId ? skill : item)))
            setSelectedSkillId((prev) => (prev === skillId ? skill.id : prev))
            if (lastSavedRef.current?.id !== skillId) return true

            const stored = { content: skill.content, category: getSkillCategory(skill) }
            lastSavedRef.current = { id: skill.id, ...stored }
            setError(null)
            setActiveCategory(stored.category)
            setExpandedCategories((prev) => ({ ...prev, [stored.category]: true }))
            if (latestDraftRef.current !== draft) {
                // Typed on meanwhile: that is saved next.
                setSaveState('idle')
                return true
            }
            // The server ends the text with a newline.
            showDraft(stored)
            setSaveState('saved')
            window.setTimeout(() => setSaveState((state) => (state === 'saved' ? 'idle' : state)), 900)
            return true
        } catch (err) {
            console.error(err)
            if (lastSavedRef.current?.id !== skillId) return false
            setSaveState('error')
            const status = err && typeof err === 'object' && 'status' in err ? (err as { status?: unknown }).status : null
            if (status === 409) {
                setError(t('errors.nameAlreadyExists'))
            } else if (status === 400) {
                setError(t('errors.nameCannotBeEmpty'))
            } else {
                setError(err instanceof Error ? err.message : t('errors.saveFailed'))
            }
            return false
        }
    }

    /** Puts the saved name back in place of one that cannot be saved, and saves the rest of the draft with it. */
    const refuseName = async (nameError: string, draft: SkillDraft, lastSaved: SavedSkill) => {
        const savedName = readFrontmatterField(lastSaved.content, 'name') ?? ''
        if (readFrontmatterField(draft.content, 'name') !== savedName) {
            const rest = { ...draft, content: setFrontmatterField(draft.content, 'name', savedName) }
            showDraft(rest)
            if (!isSameDraft(rest, lastSaved) && !(await saveDraft(lastSaved.id, rest))) return false
        }
        setError(nameError)
        setSaveState('error')
        return false
    }

    const draftSaver = useDraftSaver(() => {
        const lastSaved = lastSavedRef.current
        const draft = latestDraftRef.current
        // Skills cloned from an official preset are read-only outside authoring mode. The server
        // (PUT /skills/[id]) enforces the same rule.
        if (!lastSaved || editorReadOnly || isSameDraft(draft, lastSaved)) return null

        const nameError = getSkillNameError(draft.content)
        return nameError ? refuseName(nameError, draft, lastSaved) : saveDraft(lastSaved.id, draft)
    })

    const editDraft = (changes: Partial<SkillDraft>) => {
        setError(null)
        showDraft({ ...latestDraftRef.current, ...changes })
        draftSaver.schedule(650)
    }

    /** Opens a skill once the one that is open has saved. If that fails, the open one stays. */
    const openSkill = useCallback(async (skillId: string) => {
        if (skillId !== selectedSkillId && !(await draftSaver.flush())) return
        setError(null)
        setSelectedSkillId(skillId)
        setItemOpen(true)
    }, [draftSaver, selectedSkillId, setItemOpen])

    const filteredSkills = useMemo(() => {
        const normalized = searchQuery.trim().toLowerCase()
        if (!normalized) return skills

        return skills.filter((skill) => {
            const name = skill.name.toLowerCase()
            const description = skill.description?.toLowerCase() ?? ''
            const content = skill.content.toLowerCase()
            return name.includes(normalized) || description.includes(normalized) || content.includes(normalized)
        })
    }, [searchQuery, skills])

    const skillsByCategory = useMemo(() => {
        const grouped: Record<SkillCategory, Skill[]> = {
            chapter_continuation: [],
            chapter_action: [],
            ai_chat: [],
        }

        for (const skill of filteredSkills) {
            const category = normalizeSkillCategory(skill.category)
            if (!category) continue
            grouped[category].push(skill)
        }

        for (const key of Object.keys(grouped) as SkillCategory[]) {
            grouped[key].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.name.localeCompare(right.name))
        }

        return grouped
    }, [filteredSkills])

    const handleToggleCategory = useCallback((category: SkillCategory) => {
        setExpandedCategories((prev) => ({ ...prev, [category]: !prev[category] }))
    }, [])

    const handleCreate = useCallback(async (category?: SkillCategory) => {
        const nextCategory = category ?? activeCategory
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            const { skill } = await skillApi.create({
                name: t('actions.newSkillName'),
                category: nextCategory,
            })
            setSkills((prev) => [skill, ...prev])
            await openSkill(skill.id)
            setActiveCategory(nextCategory)
            setExpandedCategories((prev) => ({ ...prev, [nextCategory]: true }))
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.createFailed')}: ${detail}` : t('errors.createFailed'))
        }
    }, [activeCategory, draftSaver, openSkill, t])

    const handleSetEnabled = useCallback(async (skill: Skill, enabled: boolean) => {
        if (skill.enabled === enabled) return
        let skillId = skill.id
        if (selectedSkillId === skill.id) {
            // A save that renames the skill gives it a new id.
            if (!(await draftSaver.flush())) return
            skillId = lastSavedRef.current?.id ?? skill.id
        }

        try {
            setError(null)
            // Enabled state lives outside SKILL.md (in the skills root's .disabled-skills.json).
            const { skill: updated } = await skillApi.setEnabled(skillId, enabled)
            // Only that: the text in the answer may be older than what was typed and saved meanwhile.
            setSkills((prev) => prev.map((item) => (item.id === skillId ? { ...item, enabled: updated.enabled } : item)))
        } catch (err) {
            console.error(err)
            setError(err instanceof Error ? err.message : t('errors.saveFailed'))
        }
    }, [draftSaver, selectedSkillId, t])

    const handleDelete = useCallback(async () => {
        if (!selectedSkill) return
        draftSaver.cancel()
        try {
            setError(null)
            await skillApi.delete(selectedSkill.id)
            setSkills((prev) => prev.filter((skill) => skill.id !== selectedSkill.id))
            setSelectedSkillId((prevSelected) => {
                if (prevSelected !== selectedSkill.id) return prevSelected
                const remaining = skills.filter((skill) => skill.id !== selectedSkill.id)
                return remaining[0]?.id ?? null
            })
            setItemOpen(false)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.deleteFailed')}: ${detail}` : t('errors.deleteFailed'))
        }
    }, [draftSaver, selectedSkill, setItemOpen, skills, t])

    const handleCloneSkill = useCallback(async () => {
        if (!selectedSkill) return
        if (!(await draftSaver.flush())) return
        try {
            setError(null)
            // Produces an editable copy with the preset-origin marker stripped (the "clone to edit" path).
            const { skill } = await skillApi.clone(lastSavedRef.current?.id ?? selectedSkill.id)
            expectCopy(skill.id)
            setSkills((prev) => [skill, ...prev])
            const category = normalizeSkillCategory(skill.category)
            if (category) {
                setActiveCategory(category)
                setExpandedCategories((prev) => ({ ...prev, [category]: true }))
            }
            await openSkill(skill.id)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.cloneFailed')}: ${detail}` : t('errors.cloneFailed'))
        }
    }, [draftSaver, expectCopy, openSkill, selectedSkill, t])

    const handleClonePreset = useCallback(async (presetId: string, overwriteExisting = false) => {
        if (!(await draftSaver.flush())) return
        setCloningPresetId(presetId)
        setBuiltinPresetsError(null)
        try {
            const { skills: importedSkills } = await skillPresetApi.clone(presetId, { overwriteExisting })
            const importedIds = new Set(importedSkills.map((skill) => skill.id))
            setSkills((prev) => [...importedSkills, ...prev.filter((skill) => !importedIds.has(skill.id))])

            const preset = builtinPresets.find((item) => item.presetId === presetId) ?? null
            const entryKey = (preset?.entrySkillName ?? importedSkills[0]?.name ?? '').trim().toLowerCase()
            const entrySkill = importedSkills.find((skill) => skill.name.trim().toLowerCase() === entryKey) ?? importedSkills[0] ?? null
            if (entrySkill) {
                const category = normalizeSkillCategory(entrySkill.category)
                if (category) {
                    setExpandedCategories((prev) => ({ ...prev, [category]: true }))
                    setActiveCategory(category)
                }
                await openSkill(entrySkill.id)
            }

            setCloneOverwriteConfirmOpen(false)
            setCloneOverwritePresetId(null)
            setCloneConflictNames([])
        } catch (err) {
            if (err instanceof ApiError) {
                const data = err.data as { code?: unknown; names?: unknown } | undefined
                const names = Array.isArray(data?.names)
                    ? data.names.filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
                    : []

                if (err.status === 409 && data?.code === 'SKILL_NAME_ALREADY_EXISTS' && names.length > 0 && !overwriteExisting) {
                    setCloneOverwritePresetId(presetId)
                    setCloneConflictNames(names)
                    setCloneOverwriteConfirmOpen(true)
                    return
                }
            }

            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningPresetId((prev) => (prev === presetId ? null : prev))
        }
    }, [builtinPresets, draftSaver, openSkill, t])

    const handleConfirmCloneOverwrite = useCallback(async () => {
        if (!cloneOverwritePresetId) return
        await handleClonePreset(cloneOverwritePresetId, true)
    }, [cloneOverwritePresetId, handleClonePreset])

    const handleCloneAllPresets = useCallback(async () => {
        setCloningAllPresets(true)
        setBuiltinPresetsError(null)
        try {
            const allImported: Skill[] = []
            for (const preset of builtinPresets) {
                // Overwrite existing clones so "clone all" updates everything to the latest official version.
                const { skills: importedSkills } = await skillPresetApi.clone(preset.presetId, { overwriteExisting: true })
                allImported.push(...importedSkills)
            }
            if (allImported.length > 0) {
                const importedIds = new Set(allImported.map((skill) => skill.id))
                setSkills((prev) => [...allImported, ...prev.filter((skill) => !importedIds.has(skill.id))])
            }
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setBuiltinPresetsError(detail || t('presets.errors.cloneFailed'))
        } finally {
            setCloningAllPresets(false)
        }
    }, [builtinPresets, t])

    const handleOpenPublishDialog = useCallback((mode: 'create' | 'overwrite') => {
        if (!selectedSkill) return

        const skillName = draftSkillName.trim() || t('actions.newSkillName')
        const key = skillName.trim().toLowerCase()
        const matchingPreset =
            (selectedSkill.sourcePresetId
                ? builtinPresets.find((preset) => preset.presetId === selectedSkill.sourcePresetId)
                : null)
            ?? builtinPresets.find(
                (preset) => preset.entrySkillName.trim().toLowerCase() === key || preset.name.trim().toLowerCase() === key
            )
            ?? builtinPresets[0]
            ?? null

        setPublishDialogMode(mode)
        setPublishPresetName(skillName)
        setPublishDescription(draftSkillDescription)
        setPublishEnabled(selectedSkill.enabled)
        setPublishOverwritePresetId(matchingPreset?.presetId ?? '')
        setPublishError(null)
        setPublishDialogOpen(true)
    }, [builtinPresets, draftSkillDescription, draftSkillName, selectedSkill, t])

    const handlePublishDialogOpenChange = useCallback((open: boolean) => {
        setPublishDialogOpen(open)
        if (!open) setPublishError(null)
    }, [])

    const handleSubmitPublishDialog = useCallback(async () => {
        if (!selectedSkill) return

        setPublishBusy(true)
        setPublishError(null)
        try {
            const description = publishDescription.trim() ? publishDescription.trim() : null
            if (publishDialogMode === 'create') {
                await skillPresetApi.publish({
                    skillId: selectedSkill.id,
                    name: publishPresetName,
                    description,
                    enabled: publishEnabled,
                })
            } else {
                if (!publishOverwritePresetId) {
                    throw new Error(t('presets.errors.selectPreset'))
                }
                await skillPresetApi.update(publishOverwritePresetId, {
                    skillId: selectedSkill.id,
                    name: publishPresetName,
                    description,
                    enabled: publishEnabled,
                })
            }

            await loadBuiltinPresets()
            setPublishDialogOpen(false)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setPublishError(detail || t('presets.errors.publishFailed'))
        } finally {
            setPublishBusy(false)
        }
    }, [loadBuiltinPresets, publishDescription, publishDialogMode, publishEnabled, publishOverwritePresetId, publishPresetName, selectedSkill, t])

    const saveLabel = useMemo(() => {
        if (saveState === 'saving') return t('status.saving')
        if (saveState === 'saved') return t('status.saved')
        if (saveState === 'error') return t('status.saveFailed')
        return ''
    }, [saveState, t])

    const presetItems = useMemo(
        () => builtinPresets
            .filter((preset) => preset.skillCount > 0)
            .map((preset) => ({
                id: preset.presetId,
                name: preset.name,
                description: preset.description,
                meta: t('presets.revision', { revision: preset.revision.toFixed(1) }),
            })),
        [builtinPresets, t]
    )

    // What the clean-up would delete: every skill that is not a clone of what the official presets ship now.
    const cleanupEntries = useMemo<LibraryCleanupEntry[]>(
        () => findLibraryCleanupItems(skills, builtinPresets.flatMap((preset) => preset.skillNames)).map(({ item, reason }) => {
            const category = CATEGORY_ITEMS.find((entry) => entry.id === normalizeSkillCategory(item.category))
            return {
                id: item.id,
                name: item.name,
                reason,
                icon: category?.icon ?? Wand2,
                tone: category && LIBRARY_CATEGORY_TONE[category.id],
                detail: item.description,
            }
        }),
        [builtinPresets, skills]
    )

    const handleCleaned = useCallback((deletedIds: string[]) => {
        const deleted = new Set(deletedIds)
        const remaining = skills.filter((skill) => !deleted.has(skill.id))
        setSkills(remaining)
        setSelectedSkillId((prevSelected) => (prevSelected && !deleted.has(prevSelected) ? prevSelected : remaining[0]?.id ?? null))
    }, [skills])

    if (loading) return <LibrarySkeleton label={t('library.loading')} width="doc" />

    const draftCategoryItem = categories.find((item) => item.id === draftSkillCategory) ?? null
    const isSearching = searchQuery.trim() !== ''

    return (
        <>
        <LibraryLayout
            itemOpen={itemOpen && selectedSkill !== null}
            backLabel={t('library.backToList')}
            onBack={() => setItemOpen(false)}
            error={error}
            itemKey={itemKey}
        >
            <LibrarySidebar
                error={error}
                toolbar={
                    <>
                        <PanelSearch
                            className="max-md:h-10"
                            value={searchQuery}
                            onChange={setSearchQuery}
                            placeholder={t('library.searchPlaceholder')}
                        />
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 shrink-0 max-md:size-10"
                                    title={t('actions.new')}
                                    aria-label={t('actions.new')}
                                >
                                    <Plus className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className={cn('w-56', LIBRARY_MENU)}>
                                {categories.map((category) => (
                                    <DropdownMenuItem key={category.id} onClick={() => void handleCreate(category.id)}>
                                        <category.icon />
                                        {category.label}
                                    </DropdownMenuItem>
                                ))}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </>
                }
                footer={
                    <>
                        <LibraryPresetSection
                            title={t('presets.title')}
                            description={t('presets.description')}
                            presets={presetItems}
                            loading={builtinPresetsLoading}
                            error={builtinPresetsError}
                            cloningId={cloningPresetId}
                            cloningAll={cloningAllPresets}
                            labels={{
                                loading: t('presets.loading'),
                                empty: t('presets.empty'),
                                clone: t('presets.clone'),
                                cloneAll: t('presets.cloneAll'),
                            }}
                            onClone={(presetId) => void handleClonePreset(presetId, false)}
                            onCloneAll={() => void handleCloneAllPresets()}
                            overwrite={{
                                open: cloneOverwriteConfirmOpen,
                                names: cloneConflictNames,
                                title: t('presets.overwriteDialog.title'),
                                description: t('presets.overwriteDialog.description'),
                                confirm: t('presets.overwriteDialog.confirm'),
                                confirming: t('presets.cloning'),
                                cancel: t('presets.cancel'),
                                onOpenChange: (open) => {
                                    setCloneOverwriteConfirmOpen(open)
                                    if (!open) {
                                        setCloneOverwritePresetId(null)
                                        setCloneConflictNames([])
                                    }
                                },
                                onConfirm: () => void handleConfirmCloneOverwrite(),
                            }}
                        />
                        <BuiltinSkillsSection />
                        {builtinPresets.length > 0 && (
                            <LibraryCleanup
                                kind="skills"
                                entries={cleanupEntries}
                                keptCount={skills.length - cleanupEntries.length}
                                // A save that renames a skill gives it a new id: the list is drawn after it.
                                onBeforeOpen={draftSaver.flush}
                                onCleaned={handleCleaned}
                            />
                        )}
                    </>
                }
            >
                {skills.length === 0 && presetItems.length > 0 ? (
                    <PanelEmpty
                        icon={<Wand2 />}
                        title={t('library.empty')}
                        description={t('presets.description')}
                        action={
                            <Button
                                size="sm"
                                className="gap-1.5"
                                disabled={cloningAllPresets}
                                onClick={() => void handleCloneAllPresets()}
                            >
                                <Sparkles className="h-4 w-4" />
                                {t('presets.cloneAll')}
                            </Button>
                        }
                    />
                ) : isSearching && filteredSkills.length === 0 ? (
                    <PanelEmpty description={t('library.noMatches')} />
                ) : (
                    categories.map((category) => {
                        const items = skillsByCategory[category.id]
                        if (isSearching && items.length === 0) return null

                        return (
                            <LibrarySection
                                key={category.id}
                                icon={category.icon}
                                tone={LIBRARY_CATEGORY_TONE[category.id]}
                                label={category.label}
                                count={items.length}
                                expanded={isSearching || expandedCategories[category.id]}
                                onToggle={() => {
                                    setActiveCategory(category.id)
                                    if (!isSearching) handleToggleCategory(category.id)
                                }}
                                actions={
                                    <LibraryHeaderAction
                                        label={t('actions.newInCategory')}
                                        onClick={() => void handleCreate(category.id)}
                                    >
                                        <Plus />
                                    </LibraryHeaderAction>
                                }
                            >
                                {items.length === 0 ? (
                                    <LibrarySectionEmpty>{t('library.empty')}</LibrarySectionEmpty>
                                ) : (
                                    items.map((skill) => {
                                        const toggleLabel = skill.enabled ? t('actions.disableSkill') : t('actions.enableSkill')
                                        return (
                                            <LibraryRow
                                                key={skill.id}
                                                title={skill.name}
                                                tooltip={skill.description || skill.name}
                                                titleClassName={skill.enabled ? undefined : 'text-muted-foreground'}
                                                selected={skill.id === selectedSkillId}
                                                onSelect={() => void openSkill(skill.id)}
                                                badge={skill.sourcePresetId && <LibraryLockMark label={t('editor.presetChip')} />}
                                                secondary={skill.description || undefined}
                                                trailing={
                                                    <LibrarySwitch
                                                        checked={skill.enabled}
                                                        onCheckedChange={(next) => void handleSetEnabled(skill, next)}
                                                        aria-label={toggleLabel}
                                                        title={toggleLabel}
                                                    />
                                                }
                                            />
                                        )
                                    })
                                )}
                            </LibrarySection>
                        )
                    })
                )}
            </LibrarySidebar>

            <LibraryDetail>
                {!selectedSkill ? (
                    <LibraryEmptyDetail icon={<Wand2 />} title={t('editor.emptyState')} />
                ) : (
                    <>
                        <LibraryHeader
                            width="doc"
                            title={
                                <LibraryTitleInput
                                    value={draftSkillName}
                                    disabled={editorReadOnly}
                                    onFocus={() => setError(null)}
                                    onChange={(event) => {
                                        editDraft({ content: setFrontmatterField(latestDraftRef.current.content, 'name', event.target.value) })
                                        // A new name moves the skill's folder: it is saved once the author has left the field.
                                        draftSaver.cancel()
                                    }}
                                    onBlur={() => draftSaver.schedule(650)}
                                    placeholder={t('editor.namePlaceholder')}
                                    aria-label={t('editor.name')}
                                />
                            }
                            status={<LibrarySaveStatus state={saveState} label={saveLabel} />}
                            actions={
                                <>
                                    <LibrarySwitch
                                        size="default"
                                        checked={selectedSkill.enabled}
                                        onCheckedChange={(next) => void handleSetEnabled(selectedSkill, next)}
                                        aria-label={selectedSkill.enabled ? t('actions.disableSkill') : t('actions.enableSkill')}
                                        title={selectedSkill.enabled ? t('actions.disableSkill') : t('actions.enableSkill')}
                                    />
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-8 w-8"
                                                title={t('actions.more')}
                                                aria-label={t('actions.more')}
                                            >
                                                <MoreVertical className="h-4 w-4" />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className={LIBRARY_MENU}>
                                            <DropdownMenuItem onClick={() => setDirectoryBrowserOpen(true)}>
                                                <FolderOpen />
                                                {t('actions.browseDirectory')}
                                            </DropdownMenuItem>
                                            <DropdownMenuSeparator />
                                            {presetAuthoringEnabled && (
                                                <>
                                                    <DropdownMenuItem onClick={() => handleOpenPublishDialog('create')}>
                                                        <Upload />
                                                        {t('presets.publish.createMenu')}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem onClick={() => handleOpenPublishDialog('overwrite')}>
                                                        <Upload />
                                                        {t('presets.publish.overwriteMenu')}
                                                    </DropdownMenuItem>
                                                    <DropdownMenuSeparator />
                                                </>
                                            )}
                                            <DropdownMenuItem onClick={() => void handleCloneSkill()}>
                                                <Copy />
                                                {t('actions.cloneSkill')}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem variant="destructive" onClick={() => void handleDelete()}>
                                                <Trash2 />
                                                {t('actions.deleteSkill')}
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </>
                            }
                            description={
                                editorReadOnly && !draftSkillDescription ? undefined : (
                                    <LibraryDescriptionInput
                                        value={draftSkillDescription}
                                        disabled={editorReadOnly}
                                        onChange={(event) => editDraft({ content: setFrontmatterField(latestDraftRef.current.content, 'description', event.target.value) })}
                                        placeholder={t('editor.descriptionPlaceholder')}
                                        aria-label={t('editor.description')}
                                    />
                                )
                            }
                            meta={
                                <>
                                    {draftCategoryItem && (editorReadOnly ? (
                                        <LibraryChip tone={LIBRARY_CATEGORY_TONE[draftCategoryItem.id]}>
                                            <draftCategoryItem.icon />
                                            {draftCategoryItem.label}
                                        </LibraryChip>
                                    ) : (
                                        <DropdownMenu>
                                            <DropdownMenuTrigger asChild>
                                                <LibraryChipButton
                                                    tone={LIBRARY_CATEGORY_TONE[draftCategoryItem.id]}
                                                    title={t('editor.category')}
                                                    aria-label={`${t('editor.category')}: ${draftCategoryItem.label}`}
                                                >
                                                    <draftCategoryItem.icon />
                                                    {draftCategoryItem.label}
                                                    <ChevronDown className="opacity-60" />
                                                </LibraryChipButton>
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent align="start" className={cn('w-56', LIBRARY_MENU)}>
                                                {categories.map((item) => (
                                                    <DropdownMenuItem
                                                        key={item.id}
                                                        onClick={() => editDraft({ category: item.id })}
                                                    >
                                                        <item.icon />
                                                        <span className="truncate">{item.label}</span>
                                                    </DropdownMenuItem>
                                                ))}
                                            </DropdownMenuContent>
                                        </DropdownMenu>
                                    ))}
                                    {editorReadOnly && (
                                        <LibraryPresetSource
                                            label={
                                                skillPresetUpdate.clonedRevision != null
                                                    ? t('editor.presetChipVersioned', { revision: skillPresetUpdate.clonedRevision.toFixed(1) })
                                                    : t('editor.presetChip')
                                            }
                                            hint={t('editor.presetReadOnlyNotice')}
                                            cloneLabel={t('editor.cloneToEdit')}
                                            onClone={() => void handleCloneSkill()}
                                            updateLabel={
                                                skillPresetUpdate.newerRevision != null
                                                    ? t('editor.presetUpdate', { revision: skillPresetUpdate.newerRevision.toFixed(1) })
                                                    : undefined
                                            }
                                            onUpdate={() => {
                                                if (skillPresetUpdate.sourceId) void handleClonePreset(skillPresetUpdate.sourceId, true)
                                            }}
                                        />
                                    )}
                                </>
                            }
                        />

                        <LibraryDocEditor
                            fileName="SKILL.md"
                            countLabel={t('editor.charCount', { count: draftSkillBody.replace(/\s/g, '').length })}
                            value={draftSkillBody}
                            readOnly={editorReadOnly}
                            onChange={(body) => editDraft({ content: replaceSkillBody(latestDraftRef.current.content, body) })}
                            placeholder={t('editor.placeholder')}
                        />
                    </>
                )}
            </LibraryDetail>
        </LibraryLayout>

        <SkillDirectoryBrowserDialog
            open={directoryBrowserOpen}
            onOpenChange={setDirectoryBrowserOpen}
            skill={selectedSkill}
        />

        <SkillPresetPublishDialog
            open={publishDialogOpen}
            mode={publishDialogMode}
            presets={builtinPresets}
            presetName={publishPresetName}
            description={publishDescription}
            enabled={publishEnabled}
            overwritePresetId={publishOverwritePresetId}
            busy={publishBusy}
            error={publishError}
            onOpenChange={handlePublishDialogOpenChange}
            onPresetNameChange={setPublishPresetName}
            onDescriptionChange={setPublishDescription}
            onEnabledChange={setPublishEnabled}
            onOverwritePresetIdChange={setPublishOverwritePresetId}
            onSubmit={() => void handleSubmitPublishDialog()}
        />
        </>
    )
}
