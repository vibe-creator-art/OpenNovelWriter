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
import { isBuiltinSkillName, normalizeSkillCategory, type SkillCategory } from '@/lib/skills'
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
import { LibraryCleanup, type LibraryCleanupEntry } from '@/components/editor/library/library-cleanup'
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

type MiddlePanelSkillsProps = {
    novelId?: string
}

function escapeDoubleQuotedYaml(value: string) {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function extractSkillNameFromMarkdown(content: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return null
    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return null

    const frontmatter = normalized.slice(4, closingIndex)
    const match = frontmatter.match(/^name\s*:\s*(.+)$/m)
    if (!match) return null

    const raw = match[1]?.trim() ?? ''
    if (
        (raw.startsWith('"') && raw.endsWith('"'))
        || (raw.startsWith("'") && raw.endsWith("'"))
    ) {
        return raw.slice(1, -1)
    }
    return raw
}

function extractSkillDescriptionFromMarkdown(content: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return null
    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return null

    const frontmatter = normalized.slice(4, closingIndex)
    const match = frontmatter.match(/^description\s*:\s*(.+)$/m)
    if (!match) return null

    const raw = match[1]?.trim() ?? ''
    if (
        (raw.startsWith('"') && raw.endsWith('"'))
        || (raw.startsWith("'") && raw.endsWith("'"))
    ) {
        return raw.slice(1, -1)
    }
    return raw
}

function replaceSkillNameInMarkdown(content: string, nextName: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return normalized

    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return normalized

    const frontmatter = normalized.slice(4, closingIndex)
    const body = normalized.slice(closingIndex + 5)
    const nextFrontmatterLine = `name: ${escapeDoubleQuotedYaml(nextName)}`
    const nextFrontmatter = /^name\s*:\s*.+$/m.test(frontmatter)
        ? frontmatter.replace(/^name\s*:\s*.+$/m, nextFrontmatterLine)
        : `${nextFrontmatterLine}\n${frontmatter}`

    return `---\n${nextFrontmatter}\n---\n${body}`
}

function replaceSkillDescriptionInMarkdown(content: string, description: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return normalized

    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return normalized

    const frontmatter = normalized.slice(4, closingIndex)
    const body = normalized.slice(closingIndex + 5)
    const nextFrontmatterLine = `description: ${escapeDoubleQuotedYaml(description)}`
    const nextFrontmatter = /^description\s*:\s*.+$/m.test(frontmatter)
        ? frontmatter.replace(/^description\s*:\s*.+$/m, nextFrontmatterLine)
        : `${frontmatter}\n${nextFrontmatterLine}`

    return `---\n${nextFrontmatter}\n---\n${body}`
}

/** The markdown body after the frontmatter block — this is the only part the user edits directly.
 *  Returned verbatim (no trimming) so extract/replace round-trip is idempotent: trimming on every
 *  render would fight edits at the very top (e.g. pressing Enter on line 1 would be undone, and the
 *  controlled textarea would jump the caret to the end). The body is flushed to the top once on load
 *  via {@link normalizeSkillDraftContent} instead. */
function extractSkillBodyFromMarkdown(content: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return normalized
    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return normalized
    return normalized.slice(closingIndex + 5)
}

/** Strip the blank line(s) between the frontmatter and the body once, when a skill is loaded into the
 *  draft, so the body renders flush to the top without a non-idempotent per-render transform. */
function normalizeSkillDraftContent(content: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return normalized
    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return normalized
    const frontmatter = normalized.slice(4, closingIndex)
    const body = normalized.slice(closingIndex + 5).replace(/^\n+/, '')
    return `---\n${frontmatter}\n---\n${body}`
}

/** Replace the body while keeping the frontmatter intact (frontmatter is edited via the fields above).
 *  Verbatim reconstruction — the inverse of {@link extractSkillBodyFromMarkdown} — so editing is stable. */
function replaceSkillBodyInMarkdown(content: string, body: string) {
    const normalized = content.replace(/\r\n/g, '\n')
    if (!normalized.startsWith('---\n')) return body
    const closingIndex = normalized.indexOf('\n---\n', 4)
    if (closingIndex === -1) return body
    const frontmatter = normalized.slice(4, closingIndex)
    return `---\n${frontmatter}\n---\n${body}`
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
    // Tracks which skill `draftContent` currently belongs to. Unlike a ref, this state value is
    // captured per-render, so it stays "stale" during the transitional render right after the
    // selection switches — letting the autosave effect skip that render instead of validating the
    // previous skill's draft against the newly selected skill (which produced a false "name exists").
    const [draftSkillId, setDraftSkillId] = useState<string | null>(null)
    const [saveState, setSaveState] = useState<SaveState>('idle')
    const [isEditingName, setIsEditingName] = useState(false)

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

    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const latestDraftRef = useRef('')
    const latestMetadataRef = useRef<{ category: SkillCategory | null }>({ category: null })
    const lastSavedContentRef = useRef<{
        id: string
        content: string
        category: SkillCategory
    } | null>(null)
    const saveRequestIdRef = useRef(0)
    // One save at a time: a save that renames the skill gives it a new id, and the next save must use it.
    // Holds the running save, for whoever has to wait for it.
    const saveInFlightRef = useRef<Promise<boolean> | null>(null)
    const [savesSettled, setSavesSettled] = useState(0)
    // Set when a rename moved the skill being edited to a new id: its draft is newer than what was saved.
    const keepDraftForSkillIdRef = useRef<string | null>(null)
    const hasRestoredViewStateRef = useRef(false)
    const hasInitializedPersistenceRef = useRef(false)

    const storageKey = useMemo(() => `editor_skill_view_state_${novelId ?? 'global'}`, [novelId])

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
            const { skills: list } = await skillApi.list()
            setSkills(list)
            setSelectedSkillId((prevSelected) => {
                if (prevSelected && list.some((skill) => skill.id === prevSelected)) return prevSelected
                return list[0]?.id ?? null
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
        () => extractSkillNameFromMarkdown(draftContent) ?? selectedSkill?.name ?? '',
        [draftContent, selectedSkill?.name]
    )
    const draftSkillDescription = useMemo(
        () => extractSkillDescriptionFromMarkdown(draftContent) ?? selectedSkill?.description ?? '',
        [draftContent, selectedSkill?.description]
    )
    // The editor holds only the body. Official SKILL.md frontmatter (name/description) is hidden;
    // ONW-only category metadata is edited separately and stored in onw.json.
    const draftSkillBody = useMemo(() => extractSkillBodyFromMarkdown(draftContent), [draftContent])
    const draftSkillCategory = draftCategory

    useEffect(() => {
        const keepDraftForSkillId = keepDraftForSkillIdRef.current
        keepDraftForSkillIdRef.current = null
        if (!selectedSkill) {
            setDraftContent('')
            setDraftCategory(null)
            setDraftSkillId(null)
            latestDraftRef.current = ''
            latestMetadataRef.current = { category: null }
            setSaveState('idle')
            lastSavedContentRef.current = null
            setIsEditingName(false)
            return
        }
        if (keepDraftForSkillId === selectedSkill.id) return

        const normalizedContent = normalizeSkillDraftContent(selectedSkill.content)
        const category = normalizeSkillCategory(selectedSkill.category)
        setDraftContent(normalizedContent)
        setDraftCategory(category)
        setDraftSkillId(selectedSkill.id)
        latestDraftRef.current = normalizedContent
        latestMetadataRef.current = { category }
        lastSavedContentRef.current = {
            id: selectedSkill.id,
            content: normalizedContent,
            category: category ?? 'ai_chat',
        }
        setSaveState('idle')

        if (category) setActiveCategory(category)
    }, [selectedSkill])

    useEffect(() => {
        latestDraftRef.current = draftContent
    }, [draftContent])

    useEffect(() => {
        latestMetadataRef.current = { category: draftCategory }
    }, [draftCategory])

    const getSkillNameError = useCallback((content: string) => {
        const name = extractSkillNameFromMarkdown(content)?.trim() ?? ''
        if (!name) return t('errors.nameCannotBeEmpty')
        // The server refuses it too: the Agent would load the built-in skill and never this one.
        if (isBuiltinSkillName(name)) return t('errors.nameTakenByBuiltin')

        const nameKey = name.toLowerCase()
        const duplicate = skills.some(
            (skill) => skill.id !== selectedSkillId && skill.name.trim().toLowerCase() === nameKey
        )
        return duplicate ? t('errors.nameAlreadyExists') : null
    }, [selectedSkillId, skills, t])

    /** Sends one state of the editor to the server. Resolves to whether it was saved. */
    const saveDraft = useCallback((skillId: string, content: string, category: SkillCategory) => {
        const save = (async () => {
            const requestId = ++saveRequestIdRef.current
            setSaveState('saving')
            try {
                const { skill } = await skillApi.update(skillId, { content, category })

                if (latestDraftRef.current !== content || latestMetadataRef.current.category !== category) {
                    // The editor went on while this was saving: the author typed more, or another skill is
                    // open by now. A newer draft of this skill stays as it is. If the save renamed the
                    // skill, the skill has a new id, and the list and the selection follow it.
                    const stillEditing = lastSavedContentRef.current?.id === skillId
                    if (stillEditing && skill.id !== skillId) {
                        keepDraftForSkillIdRef.current = skill.id
                        lastSavedContentRef.current = {
                            id: skill.id,
                            content: normalizeSkillDraftContent(skill.content),
                            category: normalizeSkillCategory(skill.category) ?? category,
                        }
                        setDraftSkillId(skill.id)
                    }
                    // Putting the saved record in the list reloads the editor when it is the open skill
                    // under the same id, which would drop the newer draft.
                    if (!stillEditing || skill.id !== skillId) {
                        setSkills((prev) => prev.map((item) => (item.id === skillId ? skill : item)))
                        setSelectedSkillId((prev) => (prev === skillId ? skill.id : prev))
                    }
                    return true
                }

                setSkills((prev) => prev.map((item) => (item.id === skillId ? skill : item)))
                setSelectedSkillId((prev) => (prev === skillId ? skill.id : prev))
                const savedCategory = normalizeSkillCategory(skill.category) ?? category
                lastSavedContentRef.current = {
                    id: skill.id,
                    content: skill.content,
                    category: savedCategory,
                }
                setDraftContent(skill.content)
                setDraftCategory(savedCategory)
                latestDraftRef.current = skill.content
                latestMetadataRef.current = { category: savedCategory }
                setError(null)

                const savedCategoryId = normalizeSkillCategory(skill.category)
                if (savedCategoryId) {
                    setActiveCategory(savedCategoryId)
                    setExpandedCategories((prev) => ({ ...prev, [savedCategoryId]: true }))
                }

                setSaveState('saved')
                window.setTimeout(() => {
                    if (saveRequestIdRef.current === requestId) setSaveState('idle')
                }, 900)
                return true
            } catch (err) {
                console.error(err)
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
            } finally {
                saveInFlightRef.current = null
                // What was typed meanwhile is saved next. Nothing typed: nothing to send, and a save
                // that failed is not sent again by itself.
                if (latestDraftRef.current !== content || latestMetadataRef.current.category !== category) {
                    setSavesSettled((count) => count + 1)
                }
            }
        })()
        saveInFlightRef.current = save
        return save
    }, [t])

    /**
     * Saves what is in the editor now instead of after the pause. Whatever takes the editor away from a
     * skill (another skill is opened, the panel closes) or acts on the skill as it is saved (clone, turn
     * on or off) calls this first, so what was just typed is neither dropped nor left out. Resolves to
     * false when it could not be saved; the skill's id is then `lastSavedContentRef.current.id`, which a
     * save that renamed the skill has changed.
     */
    const flushDraft = useCallback(async () => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current)
            saveTimerRef.current = null
        }
        for (;;) {
            if (saveInFlightRef.current) await saveInFlightRef.current
            const lastSaved = lastSavedContentRef.current
            const content = latestDraftRef.current
            const category = latestMetadataRef.current.category
            if (!lastSaved || !category || editorReadOnly) return true
            if (content === lastSaved.content && category === lastSaved.category) return true
            if (getSkillNameError(content)) return false
            if (!(await saveDraft(lastSaved.id, content, category))) return false
        }
    }, [editorReadOnly, getSkillNameError, saveDraft])

    const flushDraftRef = useRef(flushDraft)
    useEffect(() => {
        flushDraftRef.current = flushDraft
    }, [flushDraft])
    // The panel closing (another tab of the editor) is one of the ways out of a skill.
    useEffect(() => () => {
        void flushDraftRef.current()
    }, [])

    const handleSelectSkill = useCallback(async (skillId: string) => {
        if (skillId === selectedSkillId) return
        if (!(await flushDraft())) return
        setSelectedSkillId(skillId)
    }, [flushDraft, selectedSkillId])

    useEffect(() => {
        if (!selectedSkill) return
        // Skills cloned from an official preset are read-only outside authoring mode: never autosave.
        // The server (PUT /skills/[id]) enforces the same rule; this just avoids no-op churn.
        if (editorReadOnly) return
        // Skip the transitional render right after a selection switch, where `draftContent` still
        // holds the previously selected skill's markdown. Validating/saving here would compare the
        // wrong draft against the new selection.
        if (draftSkillId !== selectedSkill.id) return
        const lastSaved = lastSavedContentRef.current
        if (!lastSaved || lastSaved.id !== selectedSkill.id) return
        if (
            draftContent === lastSaved.content
            && draftCategory === lastSaved.category
        ) return
        if (!draftCategory) return
        if (saveInFlightRef.current) return
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        if (isEditingName) {
            const draftName = extractSkillNameFromMarkdown(draftContent)?.trim() ?? ''
            const savedName = extractSkillNameFromMarkdown(lastSaved.content)?.trim() ?? ''
            if (draftName !== savedName) return
        }

        const nameError = getSkillNameError(draftContent)
        if (nameError) {
            setError(nameError)
            setSaveState('error')
            const savedName = extractSkillNameFromMarkdown(lastSaved.content) ?? ''
            const currentDraftName = extractSkillNameFromMarkdown(draftContent) ?? ''
            if (savedName !== currentDraftName) {
                setDraftContent((prev) => replaceSkillNameInMarkdown(prev, savedName))
            }
            return
        }

        const skillId = selectedSkill.id
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null
            void saveDraft(skillId, draftContent, draftCategory)
        }, 650)

        return () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        }
    }, [draftCategory, draftContent, draftSkillId, editorReadOnly, getSkillNameError, isEditingName, saveDraft, savesSettled, selectedSkill])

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
        if (!(await flushDraft())) return
        try {
            setError(null)
            const { skill } = await skillApi.create({
                name: t('actions.newSkillName'),
                category: nextCategory,
            })
            setSkills((prev) => [skill, ...prev])
            setSelectedSkillId(skill.id)
            setActiveCategory(nextCategory)
            setExpandedCategories((prev) => ({ ...prev, [nextCategory]: true }))
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.createFailed')}: ${detail}` : t('errors.createFailed'))
        }
    }, [activeCategory, flushDraft, t])

    const handleSetEnabled = useCallback(async (skill: Skill, enabled: boolean) => {
        if (skill.enabled === enabled) return
        // The answer reloads the editor when this is the open skill: its draft is saved first.
        let skillId = skill.id
        if (selectedSkillId === skill.id) {
            if (!(await flushDraft())) return
            skillId = lastSavedContentRef.current?.id ?? skill.id
        }

        try {
            setError(null)
            // Enabled state lives outside SKILL.md (in the skills root's .disabled-skills.json).
            const { skill: updated } = await skillApi.setEnabled(skillId, enabled)
            setSkills((prev) => prev.map((item) => (item.id === skillId ? updated : item)))
            if (selectedSkillId === skill.id) {
                const normalizedContent = normalizeSkillDraftContent(updated.content)
                const updatedCategory = normalizeSkillCategory(updated.category) ?? 'ai_chat'
                setDraftContent(normalizedContent)
                setDraftCategory(updatedCategory)
                latestDraftRef.current = normalizedContent
                latestMetadataRef.current = { category: updatedCategory }
                lastSavedContentRef.current = {
                    id: updated.id,
                    content: normalizedContent,
                    category: updatedCategory,
                }
            }
        } catch (err) {
            console.error(err)
            setError(err instanceof Error ? err.message : t('errors.saveFailed'))
        }
    }, [flushDraft, selectedSkillId, t])

    const handleDelete = useCallback(async () => {
        if (!selectedSkill) return
        try {
            setError(null)
            await skillApi.delete(selectedSkill.id)
            setSkills((prev) => prev.filter((skill) => skill.id !== selectedSkill.id))
            setSelectedSkillId((prevSelected) => {
                if (prevSelected !== selectedSkill.id) return prevSelected
                const remaining = skills.filter((skill) => skill.id !== selectedSkill.id)
                return remaining[0]?.id ?? null
            })
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.deleteFailed')}: ${detail}` : t('errors.deleteFailed'))
        }
    }, [selectedSkill, skills, t])

    const handleCloneSkill = useCallback(async () => {
        if (!selectedSkill) return
        if (!(await flushDraft())) return
        try {
            setError(null)
            // Produces an editable copy with the preset-origin marker stripped (the "clone to edit" path).
            const { skill } = await skillApi.clone(lastSavedContentRef.current?.id ?? selectedSkill.id)
            setSkills((prev) => [skill, ...prev])
            const category = normalizeSkillCategory(skill.category)
            if (category) {
                setActiveCategory(category)
                setExpandedCategories((prev) => ({ ...prev, [category]: true }))
            }
            setSelectedSkillId(skill.id)
        } catch (err) {
            console.error(err)
            const detail = err instanceof Error ? err.message : ''
            setError(detail ? `${t('errors.cloneFailed')}: ${detail}` : t('errors.cloneFailed'))
        }
    }, [flushDraft, selectedSkill, t])

    const handleClonePreset = useCallback(async (presetId: string, overwriteExisting = false) => {
        if (!(await flushDraft())) return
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
                setSelectedSkillId(entrySkill.id)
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
    }, [builtinPresets, flushDraft, t])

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
        <LibraryLayout>
            <LibrarySidebar
                error={error}
                toolbar={
                    <>
                        <PanelSearch
                            value={searchQuery}
                            onChange={setSearchQuery}
                            placeholder={t('library.searchPlaceholder')}
                        />
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 shrink-0"
                                    title={t('actions.new')}
                                    aria-label={t('actions.new')}
                                >
                                    <Plus className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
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
                                onBeforeOpen={flushDraft}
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
                                                onSelect={() => void handleSelectSkill(skill.id)}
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
                                    onFocus={() => {
                                        setError(null)
                                        setIsEditingName(true)
                                    }}
                                    onBlur={() => setIsEditingName(false)}
                                    onChange={(event) => {
                                        setError(null)
                                        setDraftContent((prev) => replaceSkillNameInMarkdown(prev, event.target.value))
                                    }}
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
                                        <DropdownMenuContent align="end">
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
                                        onChange={(event) => {
                                            setError(null)
                                            setDraftContent((prev) => replaceSkillDescriptionInMarkdown(prev, event.target.value))
                                        }}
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
                                            <DropdownMenuContent align="start" className="w-56">
                                                {categories.map((item) => (
                                                    <DropdownMenuItem
                                                        key={item.id}
                                                        onClick={() => {
                                                            setError(null)
                                                            setDraftCategory(item.id)
                                                        }}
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
                            onChange={(body) => {
                                setError(null)
                                setDraftContent((prev) => replaceSkillBodyInMarkdown(prev, body))
                            }}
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
