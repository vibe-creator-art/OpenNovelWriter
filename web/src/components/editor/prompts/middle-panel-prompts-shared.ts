'use client'

import type { LucideIcon } from 'lucide-react'

import type { Prompt } from '@/lib/api'
import { normalizePromptCategory, type PromptCategory, type PromptMessage, type PromptMessageRole } from '@/lib/prompts'
import type { PromptBundlePromptV2 } from '@/lib/prompt-bundle'

export type PromptEditorTab = 'general' | 'instructions' | 'advanced' | 'description' | 'usages'

export type PromptDraft = Pick<
    Prompt,
    | 'id'
    | 'name'
    | 'category'
    | 'description'
    | 'messages'
    | 'inputs'
    | 'modelRefs'
    | 'modelSetIds'
    | 'agentCallMode'
    | 'history'
    | 'isNsfw'
    | 'updatedAt'
>

export type PersistedPromptViewState = {
    selectedPromptId?: string | null
    activeCategory?: PromptCategory
    editorTab?: PromptEditorTab
    expandedCategories?: Partial<Record<PromptCategory, boolean>>
}

export type BundlePromptSource = {
    name: string
    category: PromptCategory | string
    description: string | null
    messages: PromptMessage[]
    inputs: Prompt['inputs']
    isNsfw?: boolean
    agentCallMode?: Prompt['agentCallMode']
}

export type PromptTranslateFn = (
    key: string,
    values?: Record<string, string | number | Date>
) => string

export type PromptCategoryListItem = {
    id: PromptCategory
    label: string
    Icon: LucideIcon
}

export type PromptClipboardExportAnalysis = {
    directIncludes: string[]
    dependencyPrompts: BundlePromptSource[]
    missingIncludes: string[]
    flattenMissingIncludes: string[]
    flattenCycles: string[]
    flattenDepthExceeded: boolean
    flattenImports: string[]
}

export type PromptClipboardImportAnalysis = {
    entry: PromptBundlePromptV2 | null
    dependencies: PromptBundlePromptV2[]
    missing: string[]
}

export const DEFAULT_EXPANDED_CATEGORIES: Record<PromptCategory, boolean> = {
    default: true,
    chapter_continuation: true,
    component: true,
}

const PROMPT_EDITOR_TAB_SET = new Set<PromptEditorTab>(['general', 'instructions', 'advanced', 'description', 'usages'])

export const CATEGORY_ORDER: PromptCategory[] = [
    'default',
    'chapter_continuation',
    'component',
]

export const HISTORY_CATEGORIES: PromptCategory[] = [
    'chapter_continuation',
    'component',
]

export function coercePromptEditorTab(value: unknown): PromptEditorTab | null {
    if (typeof value !== 'string') return null
    return PROMPT_EDITOR_TAB_SET.has(value as PromptEditorTab) ? (value as PromptEditorTab) : null
}

export function normalizeEditorTabForCategory(tab: PromptEditorTab | null | undefined, category: PromptCategory | null) {
    if (category === 'component') {
        return tab && tab !== 'general' ? tab : 'instructions'
    }
    if (!category) return tab ?? 'instructions'
    return tab && tab !== 'usages' ? tab : 'instructions'
}

export function coerceCategory(category: string): PromptCategory | null {
    return normalizePromptCategory(category)
}

export function normalizeKey(value: string) {
    return value.trim().toLowerCase()
}

export function createLocalId() {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function toSafeFilenameSegment(value: string) {
    const trimmed = (value ?? '').trim()
    if (!trimmed) return 'prompt-bundle'
    const cleaned = trimmed
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned.slice(0, 80) || 'prompt-bundle'
}

export function downloadTextFile(params: { filename: string; content: string; mimeType: string }) {
    const blob = new Blob([params.content], { type: params.mimeType })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = params.filename
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function getSaveLabel(t: (key: string) => string, state: 'idle' | 'saving' | 'saved' | 'error') {
    if (state === 'saving') return t('status.saving')
    if (state === 'saved') return t('status.saved')
    if (state === 'error') return t('status.saveFailed')
    return ''
}

export function getNextRole(messages: PromptMessage[]): PromptMessageRole {
    const last = [...messages].reverse().find((message) => message.role === 'user' || message.role === 'assistant') ?? null
    if (!last) return 'user'
    return last.role === 'user' ? 'assistant' : 'user'
}

export function toPromptBundlePrompt(source: BundlePromptSource): PromptBundlePromptV2 | null {
    const name = (source.name ?? '').trim()
    const category = coerceCategory(String(source.category))
    if (!name || !category) return null

    // Model bindings are user-local and never exported — a copied/exported prompt carries none.
    return {
        name,
        category,
        description: source.description ?? null,
        messages: source.messages ?? [],
        inputs: source.inputs ?? [],
        isNsfw: source.isNsfw === true,
        agentCallMode: source.agentCallMode ?? 'generate_then_agent',
    }
}
