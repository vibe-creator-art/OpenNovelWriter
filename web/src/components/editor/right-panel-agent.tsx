'use client'

import { AGENT_ARTIFACT_ACCEPT, AGENT_ARTIFACT_MAX_COUNT, isAgentArtifactFileName } from '@/lib/agent-artifacts'

import { type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject, Fragment, createContext, memo, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import {
    AlertCircle,
    ArrowDown,
    ArrowUp,
    BookMarked,
    BookOpen,
    BookText,
    Bot,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronsUpDown,
    CornerDownRight,
    Copy,
    EllipsisVertical,
    EyeOff,
    FileText,
    FoldVertical,
    ImageIcon,
    Layers,
    ListChecks,
    ListTree,
    Loader2,
    Paperclip,
    Plus,
    Play,
    Pencil,
    PenLine,
    Save,
    Timer,
    Undo2,
    ArrowUpRight,
    SlidersHorizontal,
    Sparkles,
    StickyNote,
    WandSparkles,
    ToggleLeft,
    ToggleRight,
    Trash2,
    X,
} from 'lucide-react'
import { REMOVE_IMAGE_AREA_PROMPT } from '@/components/editor/agent-image-mask'
import { AgentUserInputPanel } from '@/components/editor/agent-user-input'
import { AgentReasoningBlock } from '@/components/editor/agent-reasoning-block'
import { Collapse, usePresenceList } from '@/components/editor/agent-motion'
import { ContextWindowIndicator } from '@/components/editor/agent-context-window'
import { AgentStatusLine, formatDuration, getAgentLiveStatus } from '@/components/editor/agent-status-line'
import { useAgentNovelSettings, useAgentPetSprite } from '@/components/editor/use-agent-novel-settings'
import { COMMENT_IMAGE_ATTACHMENT_PREFIX, ImageCommentSummary, formatImageComments } from '@/components/editor/agent-image-comments'
import { flushContinuationPanel } from '@/lib/continuation-panel-sync'
import { MANUSCRIPT_NOT_SAVED_MESSAGE, ManuscriptNotSavedError, requestManuscriptFlush } from '@/lib/manuscript-flush-events'
import { continuationDraftApi } from '@/lib/api'
import { AttachmentStrip } from '@/components/image/attachment-strip'
import { UserImage } from '@/components/image/user-image'
import { ImageThumbnails } from '@/components/image/image-thumbnails'
import {
    AgentImageEditButton,
    AgentImageCatalogContext,
    AgentImageEditContext,
    AgentImageEditorCanvas,
    type AgentImageEditorHandle,
    AgentImageLatestTurn,
    EDITING_IMAGE_ATTACHMENT_PREFIX,
    REMOVE_IMAGE_BACKGROUND_PROMPT,
    useAgentImageCatalog,
    type AgentEditingImage,
} from '@/components/editor/agent-image-editor'
import {
    ImageViewerBoundary,
    ImageViewerDialog,
    ImageViewerExtraActionsProvider,
} from '@/components/image/image-viewer-dialog'
import { TermGalleryImportButton } from '@/components/editor/terms/term-gallery-import-button'
import { ATTACHMENT_MAX_COUNT, useImageAttachments, type ImageAttachmentError, type ImagePointComment } from '@/components/image/use-image-attachments'
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AgentSendError, isAgentRunStreaming, useEditorAgentStore } from '@/components/editor/editor-agent-store'
import { appendToComposerDraft, useInfoPanelStore } from '@/components/editor/info-panel-store'
import { AgentErrorNotice, AgentRetryNotice, type AgentErrorHandlers, type AgentRetryNoticeValue } from '@/components/editor/agent-error-notice'
import { applyMentionBindings, clearMentionBindings, composerTextFromMessage, getMentionBindings, recordMentionBinding, setMentionBindings } from '@/components/editor/agent-mention-bindings'
import { classifyAgentError, isBrowserFetchFailure } from '@/lib/agent-errors'
import { ModelIcon } from '@/components/ai/model-icon'
import { useModelLabel } from '@/components/ai/use-model-label'
import { loadModelOptions } from '@/lib/model-catalog'
import { MODELS_CHANGED_EVENT } from '@/lib/model-events'
import { encodeModelRefToken, type ModelOption } from '@/lib/model-refs'
import { useAuthStore } from '@/lib/store'
import type { AgentConnectionModelGroup, AgentDefaultModels, AgentModelChoice } from '@/lib/agent-models'
import { getLatestContextWindowFromMessages } from '@/lib/agent-context-window'
import { getAgentSessionPreviewTitle } from '@/lib/agent-message-preview'
import { getLiveTimerStart, getTurnDuration } from '@/lib/agent-turn-timing'
import { NOVEL_REFRESH_REQUESTED_EVENT, type NovelRefreshRequestedEventDetail } from '@/lib/novel-refresh-events'
import {
    getAgentRateLimitSummary,
    hasMeaningfulAgentRateLimits,
} from '@/lib/agent-rate-limits'
import type { PetSprite } from '@/lib/pets'
import { cn } from '@/lib/utils'
import { collapseRepeatedAssistantText } from '@/lib/collapse-repeated-text'
import { MarkdownBlocks, useWebReferences } from '@/components/markdown/markdown'
import { markdownToPlainText } from '@/lib/markdown/plain-text'
import { renderInlineMarkdown, renderWebReferenceList } from '@/lib/markdown/render'
import { type WriteNavTarget } from '@/components/editor/plan-view'
import { actApi, chapterApi, manuscriptEditApi, materialApi, outlineApi, skillApi, snippetApi, type Act, type ChapterListItem, type ManuscriptEditChapterPlace, type ManuscriptEditStatus, type MaterialSummary, type OutlineSummary, type Skill, type Snippet } from '@/lib/api'
import { isSkillAvailableInSession } from '@/lib/skills'
import { getAgentAnnotationReferences, type AgentResponseAnnotation } from '@/lib/agent-response-annotations'
import { AgentAnnotationReference, AgentResponseAnnotationsProvider, ResponseAnnotationSummary, SelectableAgentResponse } from './agent-response-annotations'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import type { TermEntry } from '@/components/editor/terms/types'
import { AgentModelPicker } from '@/components/editor/agent-model-picker'
import { AgentSessionIdContext } from '@/components/editor/agent-session-context'
import type { ManuscriptEditToolResult } from '@/lib/agent-manuscript-edit'
import { AgentWorkEventGroup, type WorkGroupStates, type ChangeWorkGroup } from '@/components/editor/agent-work-events'
import { ConversationTurnNavigator, type ConversationTurnNavigatorEntry } from '@/components/editor/conversation-turn-navigator'
import { MANUSCRIPT_EDITS_CHANGED_EVENT, type ManuscriptEditsChangedDetail } from '@/components/editor/manuscript-edit-events'
import { useManuscriptEditsStore } from '@/components/editor/manuscript-edits-store'
import {
    agentConnectionApi,
    agentSessionApi,
    uploadApi,
    type AgentSessionCategory,
    type AgentSessionMessage,
} from '@/lib/api'

/** What a new general conversation offers to start with. Choosing one fills the composer; the author sends it. */
const AGENT_STARTERS = [
    { key: 'review', icon: BookOpen },
    { key: 'continue', icon: PenLine },
    { key: 'plan', icon: ListTree },
    { key: 'terms', icon: BookMarked },
    { key: 'polish', icon: WandSparkles },
] as const

/**
 * The same for a conversation bound to a chapter. A chapter operation arrives with its request already
 * in the composer, so its starters add a condition to it; a continuation's are requests of their own.
 */
const CHAPTER_STARTERS = {
    chapter_operation: [
        { key: 'conservative', icon: PenLine },
        { key: 'explain', icon: ListChecks },
        { key: 'planFirst', icon: ListTree },
    ],
    chapter_continuation: [
        { key: 'continueChapter', icon: PenLine },
        { key: 'followOutline', icon: ListTree },
        { key: 'directions', icon: WandSparkles },
    ],
} as const

/** Connection settings, opened from the panel when a failure or an empty model list points there. */
const SettingsDialog = dynamic(() => import('@/components/settings-dialog').then((module) => module.SettingsDialog), { ssr: false })

/** How many of each kind the `@` menu lists before the author has typed anything to narrow it. */
const MENTION_GROUP_PREVIEW = 5
/** How many matches the `@` menu lists once there is a query. */
const MENTION_MATCH_LIMIT = 40

/** Farther than this from the end of the conversation, a button offers the way back to it. */
const TIMELINE_AWAY_DISTANCE = 160

type RightPanelAgentProps = {
    novelId?: string
    onNavigateToWrite?: (target: WriteNavTarget) => void
}

type AgentPlanStepStatus = 'pending' | 'inProgress' | 'completed'

type AgentPlanStep = {
    step: string
    status: AgentPlanStepStatus
}

type AgentPlanUpdate = {
    explanation: string | null
    plan: AgentPlanStep[]
}

type QueuedAgentMessage = {
    id: string
    content: string
    attachments: string[]
    artifactFiles: string[]
    responseAnnotations: AgentResponseAnnotation[]
    createdAt: string
}

function ArtifactChips({
    fileNames,
    className,
    inBubble = true,
}: {
    /** Inside the author's bubble, which is tinted. */
    inBubble?: boolean
    fileNames: string[] | null | undefined
    className?: string
}) {
    if (!fileNames || fileNames.length === 0) return null

    return (
        <div className={cn('flex flex-wrap justify-end gap-1.5', className)}>
            {fileNames.map((fileName) => (
                <span
                    key={fileName}
                    className={cn('flex min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-foreground', inBubble ? 'border-ss-accent-border bg-background/60' : 'bg-muted/60')}
                    title={fileName}
                >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-52 truncate">{fileName}</span>
                </span>
            ))}
        </div>
    )
}

function createQueuedAgentMessage(
    content: string,
    attachments: string[],
    responseAnnotations: AgentResponseAnnotation[],
    artifactFiles: string[] = []
): QueuedAgentMessage {
    return {
        id: `agent_queue_${crypto.randomUUID?.() ?? Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`,
        content,
        attachments,
        artifactFiles,
        responseAnnotations,
        createdAt: new Date().toISOString(),
    }
}

function mergeQueuedAgentMessages(messages: QueuedAgentMessage[]) {
    return {
        content: messages
            .map((message) => message.content.trim())
            .filter((content) => content.length > 0)
            .join('\n\n'),
        attachments: [...new Set(messages.flatMap((message) => message.attachments))],
        artifactFiles: [...new Set(messages.flatMap((message) => message.artifactFiles))],
        responseAnnotations: messages.flatMap((message) => message.responseAnnotations),
    }
}

function isKeyboardEventComposing(event: { isComposing?: boolean; nativeEvent?: { isComposing?: boolean } }) {
    return Boolean(event.isComposing || event.nativeEvent?.isComposing)
}

// The app authenticates API routes with a Bearer token from the auth store, not a
// cookie — raw fetches must attach it or they 401.
function authFetch(input: string, init?: RequestInit) {
    const token = useAuthStore.getState().token
    return fetch(input, {
        ...init,
        headers: {
            ...(init?.headers as Record<string, string> | undefined),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    })
}

/** A shown model as the composer offers it: `@` + its label ("模型名 · 连接名"). */
type ModelMention = { label: string; model: ModelOption }

/**
 * Expand `@<model label>` mentions in composer text into `[label](model:TOKEN)`
 * tokens the server understands, just before sending. Labels may hold spaces and
 * brackets, so they are matched literally. Longer labels are matched first so a
 * prefix label can't shadow a more specific one.
 */
function expandModelMentions(text: string, models: ModelMention[]): string {
    if (!text.includes('@') || models.length === 0) return text
    const sorted = [...models].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const { label, model } of sorted) {
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        // A square bracket would end the link text early.
        const linkText = label.replace(/\[/g, '［').replace(/\]/g, '］')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${linkText}](model:${encodeModelRefToken(model)})`)
    }
    return result
}

/**
 * Convert `/<skill name>` commands into `[name](skill:SKILL_ID)` tokens and collect the referenced
 * skill ids so the turn can attach a `skill` input item.
 * The message renderer turns these into pills; the server expands them into `/skill:<name>` blocks
 * before running the turn. Longer names are matched first so a prefix skill can't shadow a more
 * specific one. Runs after model-mention expansion. `/` is the only composer trigger for skills;
 * `@` remains reserved for models and novel content references.
 */
function expandSkillCommands(text: string, skills: Skill[]): { text: string; skillIds: string[] } {
    if (!text.includes('/') || skills.length === 0) return { text, skillIds: [] }
    const sorted = [...skills].sort((a, b) => b.name.length - a.name.length)
    const skillIds = new Set<string>()
    let result = text
    for (const skill of sorted) {
        const escaped = skill.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)/${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => {
            skillIds.add(skill.id)
            return `${prefix}[${skill.name}](skill:${skill.id})`
        })
    }
    return { text: result, skillIds: [...skillIds] }
}

/**
 * Convert `@<term title>` mentions into `[title](term:TERM_ID)` tokens. The server rewrites these
 * into an instruction that points Agent at the term's projected `novel/terms/<file>.md`, so the
 * author can hand Agent a glossary entry without it having to hunt for the right file. Longer
 * titles match first so a prefix can't shadow a more specific term. Runs after skill expansion.
 */
function expandTermMentions(text: string, terms: TermEntry[]): string {
    if (!text.includes('@') || terms.length === 0) return text
    const sorted = [...terms].sort((a, b) => b.title.length - a.title.length)
    let result = text
    for (const term of sorted) {
        if (!term.title.trim()) continue
        const escaped = term.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${term.title}](term:${term.id})`)
    }
    return result
}

type SnippetMention = { id: string; label: string }

/** Snippets often have no title, so derive a stable display label: the title if present, else the
 * first chunk of content (whitespace collapsed). */
function deriveSnippetLabel(snippet: Snippet): string {
    const title = snippet.title?.trim()
    if (title) return title
    const text = markdownToPlainText(snippet.content).replace(/\s+/g, ' ').trim()
    return text.slice(0, 16) || '片段'
}

/** Assign each snippet a unique `@`-mention label. Labels collide rarely (only untitled snippets
 * whose first chars match); when they do, later snippets — in list order — get a `(2)`/`(3)` suffix
 * so `@label` → id stays unambiguous. The composer menu and the submit-time expansion both call
 * this so they always agree. */
function buildSnippetMentionList(snippets: Snippet[]): SnippetMention[] {
    const used = new Set<string>()
    const out: SnippetMention[] = []
    for (const snippet of snippets) {
        const base = deriveSnippetLabel(snippet)
        let label = base
        let suffix = 2
        while (used.has(label)) {
            label = `${base}(${suffix})`
            suffix += 1
        }
        used.add(label)
        out.push({ id: snippet.id, label })
    }
    return out
}

/**
 * Convert `@<snippet label>` mentions into `[label](snippet:SNIPPET_ID)` tokens. The server rewrites
 * these into an instruction that points Agent at the snippet's projected `novel/snippets/<id>.md`.
 * Longer labels match first to avoid prefix shadowing. Runs after term expansion.
 */
function expandSnippetMentions(text: string, snippets: SnippetMention[]): string {
    if (!text.includes('@') || snippets.length === 0) return text
    const sorted = [...snippets].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const { id, label } of sorted) {
        if (!label) continue
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${label}](snippet:${id})`)
    }
    return result
}

type MaterialMention = { id: string; label: string }

/** Imported materials always have a name (the upload's file name, sans extension), but it can be
 * blank or collide. Derive a stable `@`-mention label: the name if present, else a placeholder. */
function deriveMaterialLabel(material: MaterialSummary): string {
    return material.name?.trim() || '资料'
}

/** Assign each material a unique `@`-mention label, suffixing `(2)`/`(3)` in list order on collision,
 * so `@label` → id stays unambiguous. The composer menu and submit-time expansion both call this so
 * they always agree (mirrors buildSnippetMentionList). */
function buildMaterialMentionList(materials: MaterialSummary[]): MaterialMention[] {
    const used = new Set<string>()
    const out: MaterialMention[] = []
    for (const material of materials) {
        const base = deriveMaterialLabel(material)
        let label = base
        let suffix = 2
        while (used.has(label)) {
            label = `${base}(${suffix})`
            suffix += 1
        }
        used.add(label)
        out.push({ id: material.id, label })
    }
    return out
}

/**
 * Convert `@<material label>` mentions into `[label](material:MATERIAL_ID)` tokens. The server rewrites
 * these into an instruction that points Agent at the material's page files under `novel/materials/<id>/`.
 * Longer labels match first to avoid prefix shadowing. Runs after snippet expansion.
 */
function expandMaterialMentions(text: string, materials: MaterialMention[]): string {
    if (!text.includes('@') || materials.length === 0) return text
    const sorted = [...materials].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const { id, label } of sorted) {
        if (!label) continue
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${label}](material:${id})`)
    }
    return result
}

type ActMention = { actNumber: number; title: string; label: string }
type ChapterMention = { chapterId: string; number: number; title: string; label: string }

// A title counts as a placeholder when it's just the auto-generated "第 N 卷 / Act N" (or the
// chapter equivalent). For those the mention label shows only the number, with no redundant title.
function isPlaceholderActTitle(title: string): boolean {
    const trimmed = title.trim()
    return !trimmed || /^第\s*\d+\s*卷$/.test(trimmed) || /^Act\s+\d+$/i.test(trimmed)
}

function isPlaceholderChapterTitle(title: string): boolean {
    const trimmed = title.trim()
    return !trimmed || /^第\s*\d+\s*章$/.test(trimmed) || /^Chapter\s+\d+$/i.test(trimmed)
}

function formatActMentionLabel(actNumber: number, title: string): string {
    return isPlaceholderActTitle(title) ? `第 ${actNumber} 卷` : `第 ${actNumber} 卷 ${title.trim()}`
}

function formatChapterMentionLabel(chapterNumber: number, title: string): string {
    return isPlaceholderChapterTitle(title) ? `第 ${chapterNumber} 章` : `第 ${chapterNumber} 章 ${title.trim()}`
}

/** Build the `@`-mention list for volumes (acts). Act numbers are unioned from the act rows and the
 * chapters' actNumbers (a volume can exist implicitly via its chapters) and sorted ascending, matching
 * the manuscript outline. The display number is the act number itself. */
function buildActMentionList(acts: Act[], chapters: ChapterListItem[]): ActMention[] {
    const titleByNumber = new Map<number, string>()
    for (const act of acts) titleByNumber.set(act.number, act.title ?? '')
    const numbers = new Set<number>()
    for (const act of acts) numbers.add(act.number)
    for (const chapter of chapters) numbers.add(chapter.actNumber)
    return [...numbers]
        .sort((a, b) => a - b)
        .map((actNumber) => {
            const title = titleByNumber.get(actNumber) ?? ''
            return { actNumber, title, label: formatActMentionLabel(actNumber, title) }
        })
}

/** Build the `@`-mention list for chapters, numbered by global chapter index (chapters sorted by
 * actNumber then order) — the same numbering shown in the editor's table of contents. */
function buildChapterMentionList(chapters: ChapterListItem[]): ChapterMention[] {
    const sorted = [...chapters].sort((a, b) => {
        if (a.actNumber !== b.actNumber) return a.actNumber - b.actNumber
        return a.order - b.order
    })
    return sorted.map((chapter, index) => {
        const number = index + 1
        const title = chapter.title ?? ''
        return { chapterId: chapter.id, number, title, label: formatChapterMentionLabel(number, title) }
    })
}

/**
 * Convert `@<volume label>` mentions into `[label](act:ACT_NUMBER)` tokens. The server rewrites these
 * into an instruction pointing Agent at the volume's section in novel/outline.md. Longer labels match
 * first to avoid prefix shadowing. Runs after snippet expansion.
 */
function expandActMentions(text: string, acts: ActMention[]): string {
    if (!text.includes('@') || acts.length === 0) return text
    const sorted = [...acts].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const { actNumber, label } of sorted) {
        if (!label) continue
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${label}](act:${actNumber})`)
    }
    return result
}

/**
 * Convert `@<chapter label>` mentions into `[label](chapter:CHAPTER_ID)` tokens. The server rewrites
 * these into an instruction pointing Agent at novel/chapters/<id>.md. Longer labels match first to
 * avoid prefix shadowing. Runs after volume expansion.
 */
function expandChapterMentions(text: string, chapters: ChapterMention[]): string {
    if (!text.includes('@') || chapters.length === 0) return text
    const sorted = [...chapters].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const { chapterId, label } of sorted) {
        if (!label) continue
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        result = result.replace(regex, (_match, prefix) => `${prefix}[${label}](chapter:${chapterId})`)
    }
    return result
}

// A detailed outline (细纲) mention targets the 章纲 of a chapter (by chapterId) or the 卷纲 of a
// volume (by actNumber). `number` is the chapter's global index / the act number, used for numeric
// `@5` matching. Only chapters/acts that actually have a non-empty 细纲 become mentions.
type DetailedOutlineMention =
    | { targetKind: 'chapter'; chapterId: string; number: number; label: string }
    | { targetKind: 'act'; actNumber: number; number: number; label: string }

/** Build the `@`-mention list for detailed outlines (细纲). Reuses the chapter/volume numbering and
 * labels and appends "细纲" to the label so it reads as e.g. "第 5 章 标题 细纲". Lists every chapter/act
 * that has an outline ROW — matching the 细纲 sidebar, which keys on existence, not content. An empty
 * (0-word) 细纲 the author created still appears so it can be referenced (the server words an empty
 * reference as a write target rather than a read). Ordered as `outlines` comes back from the API. */
function buildDetailedOutlineMentionList(
    outlines: OutlineSummary[],
    chapters: ChapterListItem[],
    acts: Act[]
): DetailedOutlineMention[] {
    const chapterById = new Map(buildChapterMentionList(chapters).map((chapter) => [chapter.chapterId, chapter]))
    const actByNumber = new Map(buildActMentionList(acts, chapters).map((act) => [act.actNumber, act]))
    const out: DetailedOutlineMention[] = []
    for (const outline of outlines) {
        if (outline.type === 'CHAPTER' && outline.chapterId) {
            const chapter = chapterById.get(outline.chapterId)
            if (!chapter) continue
            out.push({ targetKind: 'chapter', chapterId: chapter.chapterId, number: chapter.number, label: `${chapter.label} 细纲` })
        } else if (outline.type === 'ACT' && outline.actNumber != null) {
            const act = actByNumber.get(outline.actNumber)
            const baseLabel = act?.label ?? `第 ${outline.actNumber} 卷`
            out.push({ targetKind: 'act', actNumber: outline.actNumber, number: outline.actNumber, label: `${baseLabel} 细纲` })
        }
    }
    return out
}

/**
 * Convert `@<细纲 label>` mentions into `[label](outlineChapter:CHAPTER_ID)` /
 * `[label](outlineAct:ACT_NUMBER)` tokens. The server rewrites these into an instruction pointing
 * Agent at novel/DetailedOutline/{chapters,acts}/<id>.md. Longer labels match first. MUST run before
 * the act/chapter expansion: a 细纲 label ("第 5 章 标题 细纲") is a superstring of the chapter label
 * ("第 5 章 标题"), so expanding 细纲 first stops the chapter pass from clipping it.
 */
function expandDetailedOutlineMentions(text: string, outlines: DetailedOutlineMention[]): string {
    if (!text.includes('@') || outlines.length === 0) return text
    const sorted = [...outlines].sort((a, b) => b.label.length - a.label.length)
    let result = text
    for (const outline of sorted) {
        if (!outline.label) continue
        const escaped = outline.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const regex = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[，。、,.!?;:；])`, 'g')
        const token = outline.targetKind === 'chapter'
            ? `outlineChapter:${outline.chapterId}`
            : `outlineAct:${outline.actNumber}`
        result = result.replace(regex, (_match, prefix) => `${prefix}[${outline.label}](${token})`)
    }
    return result
}

type MentionItem =
    | { kind: 'model'; model: ModelOption; label: string }
    | { kind: 'term'; term: TermEntry }
    | { kind: 'snippet'; snippet: SnippetMention }
    | { kind: 'material'; material: MaterialMention }
    | { kind: 'detailedOutline'; outline: DetailedOutlineMention }
    | { kind: 'act'; act: ActMention }
    | { kind: 'chapter'; chapter: ChapterMention }

function mentionItemName(item: MentionItem) {
    if (item.kind === 'model') return item.label
    if (item.kind === 'term') return item.term.title
    if (item.kind === 'snippet') return item.snippet.label
    if (item.kind === 'material') return item.material.label
    if (item.kind === 'detailedOutline') return item.outline.label
    if (item.kind === 'act') return item.act.label
    return item.chapter.label
}

/** The reference a picked item's message token carries. */
function mentionItemTarget(item: MentionItem) {
    if (item.kind === 'model') return `model:${encodeModelRefToken(item.model)}`
    if (item.kind === 'term') return `term:${item.term.id}`
    if (item.kind === 'snippet') return `snippet:${item.snippet.id}`
    if (item.kind === 'material') return `material:${item.material.id}`
    if (item.kind === 'detailedOutline') {
        return item.outline.targetKind === 'chapter' ? `outlineChapter:${item.outline.chapterId}` : `outlineAct:${item.outline.actNumber}`
    }
    if (item.kind === 'act') return `act:${item.act.actNumber}`
    return `chapter:${item.chapter.chapterId}`
}

/** The heading over each kind in the `@` menu. */
const MENTION_GROUP_LABELS: Record<MentionItem['kind'], string> = {
    chapter: 'Chapters',
    act: 'Volumes',
    detailedOutline: '细纲',
    term: 'Terms',
    snippet: 'Snippets',
    material: '资料',
    model: 'LLM',
}

type ComposerMentionKind = MentionItem['kind'] | 'skill'
type ComposerMentionTarget = { name: string; kind: ComposerMentionKind }
type ComposerSegment =
    | { type: 'text'; text: string }
    | { type: 'mention'; text: string; kind: ComposerMentionKind }

const MENTION_BOUNDARY_CHARS = '，。、,.!?;:；'

/**
 * Split composer text into plain segments, `@<reference>` mentions, and `/<skill>` commands,
 * for the highlight overlay rendered behind the textarea. Segments concatenate
 * back to the exact original text so the overlay stays glyph-aligned with the
 * textarea (the caret depends on this). Longer names win to avoid prefix shadowing.
 */
function buildComposerSegments(
    value: string,
    mentionTargets: ComposerMentionTarget[],
    skillTargets: ComposerMentionTarget[]
): ComposerSegment[] {
    if (!value) return []
    const atTargets = [...mentionTargets].sort((a, b) => b.name.length - a.name.length)
    const slashTargets = [...skillTargets].sort((a, b) => b.name.length - a.name.length)
    const segments: ComposerSegment[] = []
    let buffer = ''
    let index = 0

    const flush = () => {
        if (buffer) {
            segments.push({ type: 'text', text: buffer })
            buffer = ''
        }
    }

    while (index < value.length) {
        const atBoundary = index === 0 || /\s/.test(value[index - 1])
        if (value[index] === '@' && atBoundary && atTargets.length > 0) {
            const matched = atTargets.find((target) => {
                if (!value.startsWith(`@${target.name}`, index)) return false
                const after = value[index + 1 + target.name.length]
                return after === undefined || /\s/.test(after) || MENTION_BOUNDARY_CHARS.includes(after)
            })
            if (matched) {
                flush()
                segments.push({ type: 'mention', text: `@${matched.name}`, kind: matched.kind })
                index += 1 + matched.name.length
                continue
            }
        }
        if (value[index] === '/' && atBoundary && slashTargets.length > 0) {
            const matched = slashTargets.find((target) => {
                if (!value.startsWith(`/${target.name}`, index)) return false
                const after = value[index + 1 + target.name.length]
                return after === undefined || /\s/.test(after) || MENTION_BOUNDARY_CHARS.includes(after)
            })
            if (matched) {
                flush()
                segments.push({ type: 'mention', text: `/${matched.name}`, kind: 'skill' })
                index += 1 + matched.name.length
                continue
            }
        }
        buffer += value[index]
        index += 1
    }
    flush()

    return segments
}

/**
 * Detect an in-progress `@mention` ending at the caret. Returns the `@` start
 * offset and the query typed after it (no whitespace), or null when the caret is
 * not inside a fresh mention token.
 */
function detectMentionAtCaret(value: string, caret: number): { start: number; query: string } | null {
    let index = caret - 1
    while (index >= 0) {
        const char = value[index]
        if (char === '@') {
            const before = index === 0 ? '' : value[index - 1]
            if (index === 0 || /\s/.test(before)) {
                const query = value.slice(index + 1, caret)
                if (/^\S*$/.test(query)) return { start: index, query }
            }
            return null
        }
        if (/\s/.test(char)) return null
        index -= 1
    }
    return null
}

function detectSlashAtCaret(value: string, caret: number): { start: number; query: string } | null {
    let index = caret - 1
    while (index >= 0) {
        const char = value[index]
        if (char === '/') {
            const before = index === 0 ? '' : value[index - 1]
            if (index === 0 || /\s/.test(before)) {
                const query = value.slice(index + 1, caret)
                if (/^\S*$/.test(query)) return { start: index, query }
            }
            return null
        }
        if (/\s/.test(char)) return null
        index -= 1
    }
    return null
}

/**
 * When the caret sits right after a completed `@mention` (or right after the single space that was
 * auto-inserted with it), return the range to delete so Backspace removes the whole token at once
 * instead of nibbling one character at a time. Returns null when the caret is not at a mention edge.
 */
function findMentionTokenToDeleteBeforeCaret(
    value: string,
    caret: number,
    mentionTargets: ComposerMentionTarget[],
    skillTargets: ComposerMentionTarget[]
): { start: number; end: number } | null {
    if (caret <= 0 || (mentionTargets.length === 0 && skillTargets.length === 0)) return null
    const segments = buildComposerSegments(value, mentionTargets, skillTargets)
    let offset = 0
    for (const segment of segments) {
        const start = offset
        const end = offset + segment.text.length
        if (segment.type === 'mention') {
            if (caret === end) return { start, end: caret }
            // Caret just past the token's single trailing space — drop the token and that space.
            if (caret === end + 1 && value[end] === ' ') return { start, end: caret }
        }
        offset = end
    }
    return null
}

function getComposerMentionTextClass(kind: ComposerMentionKind) {
    if (kind === 'model') return 'text-sky-700 dark:text-sky-300'
    if (kind === 'skill') return 'text-violet-700 dark:text-violet-300'
    if (kind === 'term') return 'text-emerald-700 dark:text-emerald-300'
    if (kind === 'snippet') return 'text-amber-700 dark:text-amber-300'
    if (kind === 'material') return 'text-cyan-700 dark:text-cyan-300'
    if (kind === 'detailedOutline') return 'text-rose-700 dark:text-rose-300'
    if (kind === 'act') return 'text-indigo-700 dark:text-indigo-300'
    return 'text-orange-700 dark:text-orange-300'
}

function createOptimisticSteerMessage(
    content: string,
    attachments: string[],
    responseAnnotations: AgentResponseAnnotation[],
    artifactFiles: string[] = []
): AgentSessionMessage {
    return {
        id: `agent_optimistic_steer_${crypto.randomUUID?.() ?? Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`,
        role: 'event',
        kind: 'steer',
        content: ['Steered conversation', content].join('\n\n'),
        attachments,
        jsonArtifacts: artifactFiles,
        responseAnnotations,
        createdAt: new Date().toISOString(),
    }
}

function mergeTimelineMessages(
    messages: AgentSessionMessage[],
    optimisticSteerMessages: AgentSessionMessage[]
) {
    if (optimisticSteerMessages.length === 0) return messages

    return [...messages, ...optimisticSteerMessages]
}

function normalizePlanStepStatus(value: unknown): AgentPlanStepStatus {
    if (value === 'in_progress') return 'inProgress'
    if (value === 'inProgress' || value === 'completed') return value
    return 'pending'
}

function parsePlanUpdate(content: string): AgentPlanUpdate {
    try {
        const parsed = JSON.parse(content) as unknown
        if (!parsed || typeof parsed !== 'object') return { explanation: null, plan: [] }
        const record = parsed as Record<string, unknown>
        const explanation = typeof record.explanation === 'string' && record.explanation.trim()
            ? record.explanation.trim()
            : null
        const plan = Array.isArray(record.plan)
            ? record.plan
                .map((item): AgentPlanStep | null => {
                    if (!item || typeof item !== 'object') return null
                    const stepRecord = item as Record<string, unknown>
                    if (typeof stepRecord.step !== 'string' || !stepRecord.step.trim()) return null
                    return {
                        step: stepRecord.step.trim(),
                        status: normalizePlanStepStatus(stepRecord.status),
                    }
                })
                .filter((item): item is AgentPlanStep => item !== null)
            : []

        return { explanation, plan }
    } catch {
        return { explanation: null, plan: [] }
    }
}

function formatEventTitleForDisplay(value: string) {
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (normalized.length <= 96) return normalized
    return `${normalized.slice(0, 93)}...`
}

function isPinnedPlanUpdateMessage(message: AgentSessionMessage) {
    return message.role === 'event' && message.kind === 'plan_update'
}

function isWorkEvent(message: AgentSessionMessage) {
    return message.role === 'event' && message.kind === 'tool'
}

const AgentNavContext = createContext<((target: WriteNavTarget) => void) | undefined>(undefined)
const AgentNovelIdContext = createContext<string | undefined>(undefined)
/** Whether the turn a message belongs to is still running: what arrives then, arrives with motion. */
const AgentTurnRunningContext = createContext(false)

const AgentAnnotationReferencesContext = createContext<Map<string, AgentResponseAnnotation[]>>(new Map())
/** How the edits made in this conversation stand now, and where their chapters sit in the book now. */
const ManuscriptEditStatusContext = createContext<{
    statuses: Record<string, ManuscriptEditStatus>
    chapters: Record<string, ManuscriptEditChapterPlace>
    loading: boolean
    error: string | null
} | null>(null)

function parseManuscriptEditToolMessage(message: AgentSessionMessage): ManuscriptEditToolResult | null {
    return message.manuscriptEdit ?? null
}

function isManuscriptEditToolMessage(message: AgentSessionMessage): boolean {
    return parseManuscriptEditToolMessage(message) !== null
}

function resolveNavTarget(navType: string | null, navId: string): WriteNavTarget | null {
    if (navType === 'act') {
        const actNumber = Number(navId)
        return Number.isFinite(actNumber) ? { kind: 'act', actNumber } : null
    }
    if (navType === 'chapter') {
        return navId ? { kind: 'chapter', chapterId: navId } : null
    }
    if (navType === 'continuation') {
        // continuation:chapterId:panelId — the panel in its chapter.
        const [chapterId, panelId] = navId.split(':')
        return chapterId && panelId ? { kind: 'continuation', chapterId, panelId } : null
    }
    return null
}

function parseLlmTarget(target: string): { path: string; index: number } {
    const hashIndex = target.lastIndexOf('#')
    if (hashIndex < 0) return { path: target, index: -1 }
    const rawIndex = target.slice(hashIndex + 1)
    const path = target.slice(0, hashIndex)
    const index = /^-?\d+$/.test(rawIndex) ? Number(rawIndex) : -1
    return { path, index }
}

function AgentLlmArtifactRef({ target }: { target: string; label: string }) {
    const sessionId = useContext(AgentSessionIdContext)
    const { path: artifactPath, index } = useMemo(() => parseLlmTarget(target), [target])
    const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; content?: string; error?: string }>({
        status: 'loading',
    })
    const [reloadKey, setReloadKey] = useState(0)

    useEffect(() => {
        if (!sessionId) return
        let cancelled = false
        const url = `/api/agent/sessions/${encodeURIComponent(sessionId)}/llm-artifact?path=${encodeURIComponent(
            artifactPath
        )}&index=${index}`
        void (async () => {
            try {
                const response = await authFetch(url)
                const data = await response.json().catch(() => null)
                if (cancelled) return
                if (!response.ok || !data?.ok || typeof data.content !== 'string') {
                    setState({ status: 'error', error: data?.detail ?? 'Failed to load model reply' })
                    return
                }
                setState({ status: 'ready', content: data.content })
            } catch {
                if (!cancelled) setState({ status: 'error', error: 'Failed to load model reply' })
            }
        })()
        return () => {
            cancelled = true
        }
    }, [sessionId, artifactPath, index, reloadKey])

    return (
        <div className="my-2 overflow-hidden rounded-xl border bg-background/60">
            <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">Model reply</span>
                <button
                    type="button"
                    className="rounded p-0.5 hover:bg-muted"
                    title="Reload"
                    onClick={() => setReloadKey((key) => key + 1)}
                >
                    <Undo2 className="h-3.5 w-3.5" />
                </button>
            </div>
            <div className="px-3 py-2 text-sm">
                {!sessionId && <span className="text-destructive">No active session</span>}
                {sessionId && state.status === 'loading' && (
                    <span className="text-muted-foreground">Loading model reply…</span>
                )}
                {sessionId && state.status === 'error' && (
                    <span className="text-destructive">{state.error ?? 'Failed to load model reply'}</span>
                )}
                {sessionId && state.status === 'ready' && (
                    <AgentMarkdown content={state.content ?? ''} embedLlm={false} />
                )}
            </div>
        </div>
    )
}

type AgentImageArtifactItem = {
    id: string
    label: string
    path: string
    prompt: string
    revisedPrompt: string | null
    url: string
}

function parseImageArtifactTarget(target: string) {
    const hashIndex = target.lastIndexOf('#')
    if (hashIndex < 0) return { path: target, itemId: null }
    return {
        path: target.slice(0, hashIndex),
        itemId: target.slice(hashIndex + 1) || null,
    }
}

function GeneratedImagePrompt({ prompt }: { prompt: string }) {
    const [expanded, setExpanded] = useState(false)
    if (!prompt) return null

    return expanded ? (
        <div className="text-xs leading-5 text-muted-foreground">
            <span className="select-text whitespace-pre-wrap break-words">{prompt}</span>
            <button
                type="button"
                className="ml-1.5 align-baseline text-primary hover:underline"
                onClick={() => setExpanded(false)}
            >
                收起
            </button>
        </div>
    ) : (
        <button
            type="button"
            className="block w-full truncate text-left text-xs text-muted-foreground hover:text-foreground"
            title={prompt}
            onClick={() => setExpanded(true)}
        >
            {prompt}
        </button>
    )
}

function AgentImageArtifactRef({ target, label }: { target: string; label: string }) {
    const sessionId = useContext(AgentSessionIdContext)
    const novelId = useContext(AgentNovelIdContext)
    const parsedTarget = useMemo(() => parseImageArtifactTarget(target), [target])
    const [state, setState] = useState<{
        status: 'loading' | 'ready' | 'error'
        title?: string
        items?: AgentImageArtifactItem[]
        error?: string
    }>({ status: 'loading' })
    const [openItem, setOpenItem] = useState<AgentImageArtifactItem | null>(null)
    const catalogImages = useMemo(() => (state.items ?? []).map((item) => ({
        id: `artifact:${sessionId}:${item.path}`, src: item.url, label: item.label,
    })), [state.items, sessionId])
    useAgentImageCatalog(catalogImages)

    useEffect(() => {
        if (!sessionId) return
        const controller = new AbortController()
        const objectUrls: string[] = []
        let cancelled = false
        setOpenItem(null)
        setState({ status: 'loading' })
        const artifactUrl = (artifactPath: string) =>
            `/api/agent/sessions/${encodeURIComponent(sessionId)}/image-artifact?path=${encodeURIComponent(artifactPath)}`

        void (async () => {
            try {
                const manifestResponse = await authFetch(artifactUrl(parsedTarget.path), { signal: controller.signal })
                const manifest = await manifestResponse.json().catch(() => null)
                if (!manifestResponse.ok || !manifest?.ok || !Array.isArray(manifest.items)) {
                    throw new Error(manifest?.detail ?? 'Failed to load image artifact')
                }
                const selected = parsedTarget.itemId
                    ? manifest.items.filter((item: { id?: unknown }) => item?.id === parsedTarget.itemId)
                    : manifest.items
                if (selected.length === 0) throw new Error('Referenced image was not found in this artifact')
                const items = await Promise.all(selected.map(async (item: Record<string, unknown>) => {
                    if (typeof item.path !== 'string' || typeof item.id !== 'string') {
                        throw new Error('Image artifact contains an invalid item')
                    }
                    const imageResponse = await authFetch(artifactUrl(item.path), { signal: controller.signal })
                    if (!imageResponse.ok) throw new Error('Failed to load generated image')
                    const url = URL.createObjectURL(await imageResponse.blob())
                    objectUrls.push(url)
                    return {
                        id: item.id,
                        label: typeof item.label === 'string' ? item.label : item.id,
                        path: item.path,
                        prompt: typeof item.prompt === 'string' ? item.prompt : '',
                        revisedPrompt: typeof item.revisedPrompt === 'string' ? item.revisedPrompt : null,
                        url,
                    }
                }))
                if (!cancelled) {
                    setState({
                        status: 'ready',
                        title: typeof manifest.title === 'string' ? manifest.title : label,
                        items,
                    })
                }
            } catch (error) {
                if (!cancelled && !controller.signal.aborted) {
                    setState({
                        status: 'error',
                        error: error instanceof Error ? error.message : 'Failed to load image artifact',
                    })
                }
            }
        })()

        return () => {
            cancelled = true
            controller.abort()
            objectUrls.forEach((url) => URL.revokeObjectURL(url))
        }
    }, [label, parsedTarget.itemId, parsedTarget.path, sessionId])

    const items = state.items ?? []
    return (
        <div className="my-2 overflow-hidden rounded-xl border bg-background/60">
            <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{state.title ?? label}</span>
                {state.status === 'ready' && <span>{items.length}</span>}
            </div>
            <div className="p-2">
                {!sessionId && <span className="text-sm text-destructive">No active session</span>}
                {sessionId && state.status === 'loading' && (
                    <span className="text-sm text-muted-foreground">Loading images…</span>
                )}
                {sessionId && state.status === 'error' && (
                    <span className="text-sm text-destructive">{state.error ?? 'Failed to load images'}</span>
                )}
                {sessionId && state.status === 'ready' && (
                    <div className="flex flex-wrap gap-2">
                        {items.map((item) => (
                            <div key={item.id} className="max-w-full space-y-1.5">
                                <div className="relative w-fit max-w-full">
                                    <button
                                        type="button"
                                        className="block max-w-full overflow-hidden rounded-lg border bg-background text-left transition-opacity hover:opacity-90"
                                        title={item.label}
                                        onClick={() => setOpenItem(item)}
                                    >
                                        <UserImage src={item.url} alt={item.label} className="max-h-80 w-auto max-w-full object-contain" />
                                    </button>
                                    <AgentImageEditButton id={`artifact:${sessionId}:${item.path}`} src={item.url} label={item.label} />
                                </div>
                                <div className="max-w-80">
                                    <GeneratedImagePrompt prompt={item.prompt || item.revisedPrompt || ''} />
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            <ImageViewerDialog
                src={openItem?.url ?? null}
                open={openItem !== null}
                onOpenChange={(open) => !open && setOpenItem(null)}
                actions={
                    openItem && sessionId ? (
                        <TermGalleryImportButton
                            novelId={novelId}
                            src={openItem.url}
                            artifact={{ sessionId, imagePath: openItem.path }}
                        />
                    ) : undefined
                }
            />
        </div>
    )
}

// Matches the inline tokens that can appear in a user message: model/content mentions and skill
// commands (rendered as pills), plus chapter/act/continuation jump links (rendered as clickable nav links).
const USER_MENTION_RE = /\[([^\]]+)\]\((model|skill|term|snippet|material|outlineChapter|outlineAct|chapter|act|continuation|image):([^)]+)\)/g

function UserMessageContent({ content }: { content: string }) {
    const onNavigate = useContext(AgentNavContext)

    const nodes = useMemo(() => {
        const out: ReactNode[] = []
        const regex = new RegExp(USER_MENTION_RE)
        let lastIndex = 0
        let key = 0
        let match: RegExpExecArray | null
        while ((match = regex.exec(content)) !== null) {
            if (match.index > lastIndex) {
                out.push(<span key={`text-${key++}`}>{content.slice(lastIndex, match.index)}</span>)
            }
            const label = match[1]
            const kind = match[2]
            const target = match[3]
            if (kind === 'model' || kind === 'skill' || kind === 'term' || kind === 'snippet' || kind === 'material' || kind === 'outlineChapter' || kind === 'outlineAct' || kind === 'image') {
                out.push(
                    <span
                        key={`mention-${key++}`}
                        className="inline-flex items-center gap-1 rounded-md bg-ss-accent/15 px-1.5 py-0.5 text-[0.85em] font-medium text-ss-accent-text"
                    >
                        {kind === 'skill' ? <Sparkles className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'term' ? <BookMarked className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'snippet' ? <StickyNote className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'material' ? <FileText className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'outlineChapter' || kind === 'outlineAct' ? <ListTree className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'image' ? <ImageIcon className="h-3 w-3 shrink-0" /> : null}
                        {kind === 'skill' ? '/' : '@'}{label}
                    </span>
                )
            } else if (kind === 'act' || kind === 'chapter') {
                // Volume/chapter mentions from the composer render as a pill (like terms/snippets) but
                // stay clickable, so the author can jump to the referenced volume/chapter.
                const navTarget = resolveNavTarget(kind, target)
                const clickable = Boolean(onNavigate && navTarget)
                out.push(
                    <span
                        key={`mention-${key++}`}
                        role={clickable ? 'button' : undefined}
                        tabIndex={clickable ? 0 : undefined}
                        className={cn(
                            'inline-flex items-center gap-1 rounded-md bg-ss-accent/15 px-1.5 py-0.5 text-[0.85em] font-medium text-ss-accent-text',
                            clickable ? 'cursor-pointer hover:bg-ss-accent/25' : ''
                        )}
                        onClick={clickable && navTarget ? () => onNavigate?.(navTarget) : undefined}
                    >
                        {kind === 'act' ? <Layers className="h-3 w-3 shrink-0" /> : <BookText className="h-3 w-3 shrink-0" />}
                        @{label}
                    </span>
                )
            } else {
                const navTarget = resolveNavTarget(kind, target)
                out.push(
                    <span
                        key={`nav-${key++}`}
                        role={onNavigate && navTarget ? 'button' : undefined}
                        tabIndex={onNavigate && navTarget ? 0 : undefined}
                        className={cn(
                            'underline underline-offset-2 decoration-current/40',
                            onNavigate && navTarget ? 'cursor-pointer' : ''
                        )}
                        onClick={onNavigate && navTarget ? () => onNavigate(navTarget) : undefined}
                    >
                        {label}
                    </span>
                )
            }
            lastIndex = match.index + match[0].length
        }
        if (lastIndex < content.length) {
            out.push(<span key={`text-${key++}`}>{content.slice(lastIndex)}</span>)
        }
        return out
    }, [content, onNavigate])

    return <div className="whitespace-pre-wrap break-words">{nodes}</div>
}

function AgentMentionMenu({
    items,
    activeIndex,
    loading,
    onSelect,
    onHover,
}: {
    items: MentionItem[]
    activeIndex: number
    /** Some of what can be mentioned is still being fetched, so more may turn up. */
    loading: boolean
    onSelect: (item: MentionItem) => void
    onHover: (index: number) => void
}) {
    const t = useTranslations('editor.agent.mentionMenu')
    return (
        <div className="absolute bottom-full left-2 right-2 z-50 mb-2 overflow-hidden rounded-xl border bg-popover shadow-lg">
            <div className="max-h-60 overflow-y-auto pb-1">
                {!loading && items.length === 0 && (
                    <div className="px-3 py-2 text-sm text-muted-foreground">{t('none')}</div>
                )}
                {items.map((item, index) => {
                    const showHeader = index === 0 || items[index - 1].kind !== item.kind
                    const key =
                        item.kind === 'model'
                            ? `model:${item.model.key}`
                            : item.kind === 'term'
                                ? `term:${item.term.id}`
                                : item.kind === 'snippet'
                                    ? `snippet:${item.snippet.id}`
                                    : item.kind === 'material'
                                        ? `material:${item.material.id}`
                                        : item.kind === 'detailedOutline'
                                            ? `detailedOutline:${item.outline.targetKind === 'chapter' ? `c:${item.outline.chapterId}` : `a:${item.outline.actNumber}`}`
                                            : item.kind === 'act'
                                                ? `act:${item.act.actNumber}`
                                                : `chapter:${item.chapter.chapterId}`
                    return (
                        <Fragment key={key}>
                            {showHeader && (
                                <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    {MENTION_GROUP_LABELS[item.kind]}
                                </div>
                            )}
                            <button
                                type="button"
                                className={cn(
                                    'flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm',
                                    index === activeIndex ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
                                )}
                                onMouseEnter={() => onHover(index)}
                                onMouseDown={(event) => {
                                    event.preventDefault()
                                    onSelect(item)
                                }}
                            >
                                {item.kind === 'model' ? (
                                    <ModelIcon modelId={item.model.modelId} providerType={item.model.providerType} label={item.model.name} className="h-5 w-5" />
                                ) : item.kind === 'term' ? (
                                    <BookMarked className="h-5 w-5 shrink-0 text-muted-foreground" />
                                ) : item.kind === 'snippet' ? (
                                    <StickyNote className="h-5 w-5 shrink-0 text-muted-foreground" />
                                ) : item.kind === 'material' ? (
                                    <FileText className="h-5 w-5 shrink-0 text-muted-foreground" />
                                ) : item.kind === 'detailedOutline' ? (
                                    <ListTree className="h-5 w-5 shrink-0 text-muted-foreground" />
                                ) : item.kind === 'act' ? (
                                    <Layers className="h-5 w-5 shrink-0 text-muted-foreground" />
                                ) : (
                                    <BookText className="h-5 w-5 shrink-0 text-muted-foreground" />
                                )}
                                <span className="min-w-0 flex-1 truncate">{mentionItemName(item)}</span>
                            </button>
                        </Fragment>
                    )
                })}
                {loading && <div className="px-3 py-2 text-sm text-muted-foreground" role="status">{t('loading')}</div>}
            </div>
        </div>
    )
}

type BuiltinSlashCommandName = 'compact'

type BuiltinSlashCommandItem = {
    kind: 'builtin'
    name: BuiltinSlashCommandName
    title: string
    description: string
    disabled: boolean
}

type SkillSlashCommandItem = {
    kind: 'skill'
    name: string
    description: string | null
    skill: Skill
    disabled: boolean
}

type SlashCommandItem = BuiltinSlashCommandItem | SkillSlashCommandItem

function SlashCommandIcon({ item }: { item: SlashCommandItem }) {
    if (item.kind === 'skill') return <Sparkles className="h-5 w-5 shrink-0 text-violet-600 dark:text-violet-300" />
    if (item.name === 'compact') return <FoldVertical className="h-5 w-5 shrink-0 text-muted-foreground" />
    return <ListChecks className="h-5 w-5 shrink-0 text-muted-foreground" />
}

function AgentSlashMenu({
    items,
    activeIndex,
    loadingSkills,
    onSelect,
    onHover,
}: {
    items: SlashCommandItem[]
    activeIndex: number
    loadingSkills: boolean
    onSelect: (item: SlashCommandItem) => void
    onHover: (index: number) => void
}) {
    const firstSkillIndex = items.findIndex((item) => item.kind === 'skill')
    return (
        <div className="absolute bottom-full left-2 right-2 z-50 mb-2 overflow-hidden rounded-xl border bg-popover shadow-lg">
            <div className="max-h-60 overflow-y-auto pb-1">
                {items.length === 0 && !loadingSkills && (
                    <div className="px-3 py-2 text-sm text-muted-foreground">没有匹配的命令或技能</div>
                )}
                {items.map((item, index) => (
                    <Fragment key={item.kind === 'skill' ? `skill:${item.skill.id}` : `builtin:${item.name}`}>
                        {index === 0 && item.kind === 'builtin' && (
                            <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Commands
                            </div>
                        )}
                        {index === firstSkillIndex && item.kind === 'skill' && (
                            <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Skills
                            </div>
                        )}
                        <button
                            type="button"
                            disabled={item.disabled}
                            className={cn(
                                'flex w-full items-center gap-2 px-3 py-2 text-left',
                                item.disabled
                                    ? 'cursor-not-allowed opacity-45'
                                    : index === activeIndex
                                        ? 'bg-accent text-accent-foreground'
                                        : 'hover:bg-accent/60'
                            )}
                            onMouseEnter={() => onHover(index)}
                            onMouseDown={(event) => {
                                event.preventDefault()
                                if (!item.disabled) onSelect(item)
                            }}
                        >
                            <SlashCommandIcon item={item} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">/{item.name}</span>
                                <span className="block truncate text-xs text-muted-foreground">
                                    {item.kind === 'builtin' ? item.description : item.description || '运行此技能'}
                                </span>
                            </span>
                        </button>
                    </Fragment>
                ))}
                {loadingSkills && <div className="px-3 py-2 text-sm text-muted-foreground">正在加载技能…</div>}
            </div>
        </div>
    )
}

// Standalone artifact references become block cards; everything else renders as normal markdown.
// Keeping cards out of paragraphs avoids invalid nested HTML.
const LLM_BLOCK_LINE_RE = /^[ \t]*\[([^\]]+)\]\(llm:([^\s)]+)\)[ \t]*$/
const IMAGE_BLOCK_LINE_RE = /^[ \t]*\[([^\]]+)\]\(image:([^)]+)\)[ \t]*$/

type AgentMarkdownBlock =
    | { type: 'md'; text: string }
    | { type: 'llm'; target: string; label: string }
    | { type: 'image'; target: string; label: string }

function splitArtifactBlocks(content: string): AgentMarkdownBlock[] {
    const lines = content.replace(/\r\n?/g, '\n').split('\n')
    const blocks: AgentMarkdownBlock[] = []
    let buffer: string[] = []

    const flush = () => {
        const text = buffer.join('\n')
        if (text.trim()) blocks.push({ type: 'md', text })
        buffer = []
    }

    for (const line of lines) {
        const llmMatch = line.match(LLM_BLOCK_LINE_RE)
        if (llmMatch) {
            flush()
            blocks.push({ type: 'llm', label: llmMatch[1], target: llmMatch[2] })
            continue
        }
        const imageMatch = line.match(IMAGE_BLOCK_LINE_RE)
        if (imageMatch) {
            flush()
            blocks.push({ type: 'image', label: imageMatch[1], target: imageMatch[2] })
            continue
        }
        buffer.push(line)
    }
    flush()

    return blocks
}

function AgentMarkdown({ content, embedLlm = true, streaming = false, annotationReferences }: { content: string; embedLlm?: boolean; streaming?: boolean; annotationReferences?: AgentResponseAnnotation[] }) {
    const collapsedContent = useMemo(() => collapseRepeatedAssistantText(content), [content])
    const blocks = useMemo(
        () => (embedLlm ? splitArtifactBlocks(collapsedContent) : [{ type: 'md', text: collapsedContent } as AgentMarkdownBlock]),
        [collapsedContent, embedLlm]
    )
    const webReferences = useWebReferences(collapsedContent)
    const onNavigate = useContext(AgentNavContext)
    const renderAnnotationRef = useCallback(
        (index: number, key: string) => <AgentAnnotationReference key={key} index={index} annotation={annotationReferences?.[index - 1]} />,
        [annotationReferences]
    )

    const handleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
        if (!onNavigate) return
        const anchor = (event.target as HTMLElement).closest<HTMLElement>('[data-onw-nav]')
        if (!anchor) return
        const target = resolveNavTarget(anchor.getAttribute('data-onw-nav'), anchor.getAttribute('data-onw-nav-id') ?? '')
        if (!target) return
        event.preventDefault()
        onNavigate(target)
    }

    return (
        <div onClick={onNavigate ? handleClick : undefined} className="min-w-0 max-w-full text-inherit">
            <ImageViewerBoundary className="space-y-3">
                {blocks.map((block, index) =>
                    block.type === 'llm' ? (
                        <AgentLlmArtifactRef key={`llm-${index}`} target={block.target} label={block.label} />
                    ) : block.type === 'image' ? (
                        <AgentImageArtifactRef key={`image-${index}`} target={block.target} label={block.label} />
                    ) : (
                        <div key={`md-${index}`} className={cn('onw-md', streaming && index === blocks.length - 1 && 'agent-streaming')}>
                            <MarkdownBlocks
                                content={block.text}
                                streaming={streaming && index === blocks.length - 1}
                                references={webReferences}
                                renderAnnotationRef={renderAnnotationRef}
                            />
                        </div>
                    )
                )}
                {renderWebReferenceList(webReferences)}
            </ImageViewerBoundary>
        </div>
    )
}

function SelectableAssistantMessage({ message, streaming }: { message: AgentSessionMessage; streaming?: boolean }) {
    const references = useContext(AgentAnnotationReferencesContext)
    return <SelectableAgentResponse messageId={message.id}>
        <AgentMarkdown content={message.content} streaming={streaming} annotationReferences={references.get(message.id)} />
    </SelectableAgentResponse>
}

/** `live` is a plan Agent is working through now: a step that finishes or starts says so with motion. */
function PlanStepIcon({ status, live }: { status: AgentPlanStepStatus; live: boolean }) {
    if (status === 'completed') {
        return (
            <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-ss-accent-border bg-ss-accent-soft text-ss-accent-text', live && 'agent-pop')}>
                <Check className="h-3 w-3" />
            </span>
        )
    }
    if (status === 'inProgress') {
        return (
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-ss-accent">
                <span className={cn('h-2 w-2 rounded-full bg-ss-accent', live && 'agent-breathe')} />
            </span>
        )
    }
    return <span className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-border" />
}

function PlanProgressCard({
    content,
    live,
    onHide,
}: {
    content: string
    live: boolean
    onHide: () => void
}) {
    const t = useTranslations('editor.agent.plan')
    const [collapsed, setCollapsed] = useState(false)
    const update = useMemo(() => parsePlanUpdate(content), [content])
    const summaryStep = update.plan.find((item) => item.status === 'inProgress')
        ?? update.plan.find((item) => item.status === 'pending')
        ?? update.plan.at(-1)
    const completedCount = update.plan.filter((item) => item.status === 'completed').length
    const toggleLabel = t(collapsed ? 'expand' : 'collapse')

    return (
        <div className="rounded-2xl border bg-background px-4 py-3 text-sm text-foreground shadow-sm">
            <div className="flex items-start gap-2">
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => setCollapsed((current) => !current)}
                    aria-expanded={!collapsed}
                >
                    <div className="min-w-0 flex-1">
                        <div className="flex h-7 items-center gap-2">
                            <ListChecks className="h-4 w-4 shrink-0 text-ss-accent" />
                            <span className="text-[13px] font-medium">{t('title')}</span>
                            {update.plan.length > 0 && (
                                <span className="rounded-full bg-ss-accent-soft px-2 py-0.5 text-[11px] font-medium tabular-nums text-ss-accent-text">
                                    {completedCount}/{update.plan.length}
                                </span>
                            )}
                        </div>
                        {collapsed ? (
                            summaryStep ? (
                                <div className="mt-1 truncate text-sm text-foreground">{renderInlineMarkdown(summaryStep.step)}</div>
                            ) : (
                                update.explanation && <div className="mt-1 line-clamp-2 text-sm text-muted-foreground">{renderInlineMarkdown(update.explanation)}</div>
                            )
                        ) : (
                            update.explanation && <div className="onw-md mt-1 text-xs leading-5 text-muted-foreground"><MarkdownBlocks content={update.explanation} /></div>
                        )}
                    </div>
                </button>
                <div className="flex shrink-0 items-center gap-0.5">
                    <Button type="button" variant="ghost" size="icon-sm" className="h-7 w-7 text-muted-foreground max-md:h-10 max-md:w-10" onClick={onHide} title={t('hide')} aria-label={t('hide')}>
                        <EyeOff className="h-4 w-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon-sm" className="h-7 w-7 text-muted-foreground max-md:h-10 max-md:w-10" onClick={() => setCollapsed((current) => !current)} title={toggleLabel} aria-label={toggleLabel} aria-expanded={!collapsed}>
                        <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', !collapsed && 'rotate-180')} />
                    </Button>
                </div>
            </div>
            {update.plan.length > 0 && (
                <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-border/70" aria-hidden="true">
                    <div className="h-full rounded-full bg-ss-accent transition-[width] duration-500 ease-out" style={{ width: `${(completedCount / update.plan.length) * 100}%` }} />
                </div>
            )}
            <Collapse open={!collapsed}>
                <div className="space-y-2.5 pt-3">
                    {update.plan.length === 0 ? (
                        <div className="text-xs text-muted-foreground">{t('empty')}</div>
                    ) : (
                        update.plan.map((item, index) => (
                            <div key={`${index}-${item.step}`} className="flex gap-2.5 text-sm leading-6">
                                <PlanStepIcon key={item.status} status={item.status} live={live} />
                                <span
                                    className={cn(
                                        'min-w-0 break-words text-foreground/80 transition-colors duration-300',
                                        item.status === 'completed' && 'text-muted-foreground',
                                        item.status === 'inProgress' && 'font-medium text-foreground'
                                    )}
                                >
                                    {renderInlineMarkdown(item.step)}
                                </span>
                            </div>
                        ))
                    )}
                </div>
            </Collapse>
        </div>
    )
}

function QueuedMessageRow({
    message,
    disabled,
    notice,
    onSave,
    onDelete,
    onSteer,
}: {
    message: QueuedAgentMessage
    disabled?: boolean
    /** Set on the message that stopped the queue: what went wrong when it was sent. */
    notice?: string
    onSave: (content: string) => void
    onDelete: () => void
    onSteer: () => void
}) {
    const t = useTranslations('editor.agent.queue')
    const tCommon = useTranslations('common')
    const [editing, setEditing] = useState(false)
    const [draftValue, setDraftValue] = useState(message.content)

    const normalizedDraft = draftValue.trim()

    return (
        <div className="rounded-2xl border bg-background px-3 py-2 shadow-sm">
            <div className="flex items-start gap-2.5">
                <CornerDownRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                    {editing ? (
                        <div className="space-y-3">
                            <AutoResizeTextarea
                                value={draftValue}
                                rows={1}
                                disabled={disabled}
                                className="min-h-10 border-0 bg-muted/60 px-3 py-2 text-sm shadow-none focus-visible:ring-0"
                                onChange={(event) => setDraftValue(event.target.value)}
                                onKeyDown={(event) => {
                                    if (isKeyboardEventComposing(event)) return
                                    if (event.key === 'Enter' && !event.shiftKey) {
                                        event.preventDefault()
                                        if (!normalizedDraft || disabled) return
                                        onSave(normalizedDraft)
                                        setEditing(false)
                                    }
                                }}
                            />
                            <div className="flex items-center justify-end gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                        setDraftValue(message.content)
                                        setEditing(false)
                                    }}
                                    disabled={disabled}
                                >
                                    {tCommon('cancel')}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    className="rounded-full px-4"
                                    onClick={() => {
                                        if (!normalizedDraft) return
                                        onSave(normalizedDraft)
                                        setEditing(false)
                                    }}
                                    disabled={disabled || !normalizedDraft}
                                >
                                    {tCommon('save')}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="flex items-center justify-end gap-1 pb-1">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 gap-1 rounded-full px-2.5 text-muted-foreground"
                                    onClick={onSteer}
                                    disabled={disabled}
                                >
                                    <CornerDownRight className="h-4 w-4" />
                                    <span>{t('steer')}</span>
                                </Button>
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    className="h-8 w-8 rounded-full text-muted-foreground"
                                    onClick={onDelete}
                                    disabled={disabled}
                                    title={t('delete')}
                                    aria-label={t('delete')}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button
                                            type="button"
                                            size="icon-sm"
                                            variant="ghost"
                                            className="h-8 w-8 rounded-full text-muted-foreground"
                                            disabled={disabled}
                                            title={t('actions')}
                                            aria-label={t('actions')}
                                        >
                                            <EllipsisVertical className="h-4 w-4" />
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="w-52">
                                        <DropdownMenuItem
                                            onSelect={() => {
                                                setDraftValue(message.content)
                                                setEditing(true)
                                            }}
                                        >
                                            <Pencil className="h-4 w-4" />
                                            <span>{t('edit')}</span>
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                            <div className="whitespace-pre-wrap break-words text-sm leading-5 text-foreground">
                                {message.content}
                            </div>
                            {notice && (
                                <div className="mt-1.5 flex items-start gap-1.5 text-xs leading-5 text-amber-700 dark:text-amber-400" data-queue-notice>
                                    <AlertCircle className="mt-[3px] h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span className="min-w-0 break-words">{notice}</span>
                                </div>
                            )}
                            <ArtifactChips fileNames={message.artifactFiles} inBubble={false} className="mt-2 justify-start" />
                            <ResponseAnnotationSummary annotations={message.responseAnnotations} className="mt-2" />
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}

// Copying a user message should yield what the author sees — `/name` for skill commands, `@name`
// for mention pills, and the plain label for nav links — not the internal `[label](kind:id)` tokens.
export function stripUserMessageTokens(content: string) {
    return content.replace(USER_MENTION_RE, (_match, label: string, kind: string) => {
        if (kind === 'skill') return `/${label}`
        if (kind === 'continuation') return label
        return `@${label}`
    })
}

// Active-turn steering has no skill input channel. Keep the user's canonical slash command as
// ordinary text instead of leaking the internal message token into `turn/steer`.
function flattenSkillCommandsForSteer(content: string) {
    return content.replace(/\[([^\]]+)\]\(skill:[^)]+\)/g, (_match, label: string) => `/${label}`)
}

function MessageActions({ message }: { message: AgentSessionMessage }) {
    const t = useTranslations('editor')
    const novelId = useContext(AgentNovelIdContext)
    const [copied, setCopied] = useState(false)
    const [snippetState, setSnippetState] = useState<'idle' | 'busy' | 'saved'>('idle')
    const isUser = message.role === 'user'

    const copyMessage = () => {
        const text = isUser ? stripUserMessageTokens(message.content) : message.content
        if (!text.trim()) return
        void navigator.clipboard?.writeText(text)
            .then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1200)
            })
            .catch((error) => {
                console.error('Failed to copy Agent message:', error)
            })
    }

    const saveToSnippet = () => {
        const normalizedNovelId = novelId?.trim()
        const text = message.content.trim()
        if (!normalizedNovelId || !text || snippetState !== 'idle') return
        setSnippetState('busy')
        const firstLine = markdownToPlainText(text).split('\n')[0]?.trim() ?? ''
        const title = firstLine ? firstLine.slice(0, 28) : t('infoPanel.chatSnippetTitle')
        void snippetApi.create(normalizedNovelId, {
            title,
            content: text,
            pinned: false,
        })
            .then(() => {
                setSnippetState('saved')
                window.setTimeout(() => setSnippetState('idle'), 1200)
            })
            .catch((error) => {
                console.error('Failed to save Agent message to snippet:', error)
                setSnippetState('idle')
            })
    }

    return (
        <div className="flex items-center gap-0.5 px-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0 text-muted-foreground max-md:h-9 max-md:w-9"
                title={t('infoPanel.chatCopyMessage')}
                aria-label={t('infoPanel.chatCopyMessage')}
                onClick={copyMessage}
            >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
            {!isUser && (
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0 text-muted-foreground max-md:h-9 max-md:w-9"
                    title={t('infoPanel.chatSaveToSnippet')}
                    aria-label={t('infoPanel.chatSaveToSnippet')}
                    disabled={snippetState === 'busy' || !novelId?.trim()}
                    onClick={saveToSnippet}
                >
                    {snippetState === 'saved' ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                </Button>
            )}
        </div>
    )
}

/**
 * What can be done about the failure that ended the conversation's last turn. An older failure
 * is history: it keeps its explanation and loses its buttons.
 */
const AgentErrorActionsContext = createContext<{ actionableId: string | null; handlers: AgentErrorHandlers }>({ actionableId: null, handlers: {} })

function TimelineErrorRow({ message }: { message: AgentSessionMessage }) {
    const actions = useContext(AgentErrorActionsContext)
    return <AgentErrorNotice detail={message.content} handlers={actions.actionableId === message.id ? actions.handlers : undefined} />
}

/** The author's bubble: their own messages, and what they add while a turn runs. */
const AUTHOR_BUBBLE = 'max-w-full overflow-hidden rounded-2xl bg-ss-accent-soft px-3.5 py-2.5 text-sm leading-6 text-foreground break-words [overflow-wrap:anywhere]'

/**
 * One message. The author's sits in a bubble on the right; Agent's is plain text across the
 * panel, so long prose has the whole width. `aside` is a remark Agent made on the way to its
 * reply: it folds with the work and has no actions of its own.
 */
function MessageBubble({ message, streaming = false, aside = false }: { message: AgentSessionMessage; streaming?: boolean; aside?: boolean }) {
    const t = useTranslations('editor')
    const live = useContext(AgentTurnRunningContext)
    if (message.role === 'event') {
        const [title, ...body] = message.content.split(/\n\n/u)
        const eventBody = body.join('\n\n').trim()
        if (message.kind === 'plan_update') {
            return null
        }
        if (message.kind === 'error') return <TimelineErrorRow message={message} />
        // Context compaction (auto at the token threshold, or manual via `/compact`) renders as a
        // centered divider: plain text while running, an icon + label once it lands. The state is
        // carried in the message content ('running' | 'done' | 'skipped' | 'cancelled' | 'failed').
        if (message.kind === 'context_compaction') {
            const state = message.content.trim()
            const done = state === 'done'
            const finishedLabels: Record<string, string> = {
                done: t('agent.compaction.done'),
                skipped: t('agent.compaction.skipped'),
                cancelled: t('agent.compaction.cancelled'),
                failed: t('agent.compaction.failed'),
            }
            return (
                <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
                    <div className="h-px flex-1 bg-border" />
                    <span className="flex items-center gap-1.5">
                        {done && <FoldVertical className="h-3.5 w-3.5 shrink-0" />}
                        {finishedLabels[state] ?? t('agent.compaction.running')}
                    </span>
                    <div className="h-px flex-1 bg-border" />
                </div>
            )
        }
        if (message.kind === 'steer') {
            return (
                <div className="flex justify-end">
                    <div className="flex max-w-[86%] flex-col items-end gap-1.5">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
                            <span>{t('agent.steered')}</span>
                        </div>
                        <div className={AUTHOR_BUBBLE}>
                            <ImageThumbnails urls={message.attachments} className="mb-1.5" />
                            <ArtifactChips fileNames={message.jsonArtifacts} className="mb-1.5" />
                            <ResponseAnnotationSummary
                                annotations={message.responseAnnotations}
                                inverted
                                className="mb-2"
                            />
                            <div className="whitespace-pre-wrap break-words">{eventBody || message.content}</div>
                        </div>
                    </div>
                </div>
            )
        }
        const eventTitle = title || message.kind || 'Event'
        const displayTitle = formatEventTitleForDisplay(eventTitle)
        return (
            <div className="min-w-0 overflow-hidden rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <div className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate" title={eventTitle}>{displayTitle}</span>
                    {message.kind && <Badge variant="secondary" className="h-5 shrink-0 text-[10px]">{message.kind}</Badge>}
                </div>
                {eventBody && (
                    <div className="mt-2 max-h-40 min-w-0 overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-all font-mono text-[11px] leading-5">
                        {eventBody}
                    </div>
                )}
                <ImageThumbnails urls={message.attachments} className="mt-2" />
            </div>
        )
    }

    if (message.role === 'user') {
        return (
            <div className={cn('group flex justify-end', live && 'agent-rise')}>
                <div className="flex min-w-0 max-w-[86%] flex-col items-end gap-0.5">
                    <div className={AUTHOR_BUBBLE}>
                        <ImageThumbnails urls={message.attachments} className={cn(message.content.trim() && 'mb-1.5')} />
                        <ArtifactChips fileNames={message.jsonArtifacts} className={message.content.trim() ? 'mb-1.5' : undefined} />
                        <ResponseAnnotationSummary
                            annotations={message.responseAnnotations}
                            inverted
                            className={message.content.trim() ? 'mb-2' : undefined}
                        />
                        <UserMessageContent content={message.content} />
                    </div>
                    <MessageActions message={message} />
                </div>
            </div>
        )
    }

    return (
        <div className="group min-w-0">
            <div className={cn('min-w-0 text-sm leading-6 break-words [overflow-wrap:anywhere]', aside ? 'text-foreground/80' : 'text-foreground')}>
                <ImageThumbnails urls={message.attachments} className={cn(message.content.trim() && 'mb-1.5')} />
                <SelectableAssistantMessage message={message} streaming={streaming} />
            </div>
            {!aside && !streaming && <div className="-ml-1.5 mt-1"><MessageActions message={message} /></div>}
        </div>
    )
}

/**
 * One line for an edit_chapter_content call: which chapter it changed, how those changes stand now,
 * and the actions on them. The text itself is reviewed in the manuscript.
 */
function ManuscriptEditLine({ result }: { result: ManuscriptEditToolResult }) {
    const t = useTranslations('editor.agent.manuscriptEdit')
    const novelId = useContext(AgentNovelIdContext)
    const onNavigate = useContext(AgentNavContext)
    const review = useContext(ManuscriptEditStatusContext)
    const [busy, setBusy] = useState(false)
    const [confirmingUndo, setConfirmingUndo] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)

    const loading = review?.loading ?? true
    const place = review?.chapters[result.chapterId]
    const count = (status: ManuscriptEditStatus) => result.editIds.filter((id) => review?.statuses[id] === status).length
    const pendingIds = result.editIds.filter((id) => review?.statuses[id] === 'pending')
    const known = result.editIds.some((id) => review?.statuses[id])

    let state: string
    if (result.editIds.length === 0) state = t('restored')
    else if (pendingIds.length > 0) state = t('pending', { count: pendingIds.length })
    else if (count('accepted') + count('rejected') > 0) {
        state = [
            count('accepted') > 0 ? t('accepted', { count: count('accepted') }) : null,
            count('rejected') > 0 ? t('rejected', { count: count('rejected') }) : null,
        ].filter(Boolean).join(' · ')
    } else if (count('merged') > 0) state = t('merged')
    else if (loading && !known) state = t('statusLoading')
    else state = review?.error ?? t('statusUnavailable')

    const resolve = async (action: 'accept' | 'reject') => {
        if (!novelId || !review || pendingIds.length === 0) return
        setBusy(true)
        setNotice(null)
        setConfirmingUndo(false)
        // The store tells the manuscript, and this conversation reads the new statuses back.
        const outcome = await useManuscriptEditsStore.getState().resolveMany(novelId, action, { ids: pendingIds })
        setBusy(false)
        if (!outcome.ok) setNotice(outcome.error ?? t('failed'))
        else if (outcome.failed > 0) setNotice(t('undoFailed', { count: outcome.failed }))
    }

    const actionClass = 'h-6 gap-1 px-1.5 text-[11px]'
    return (
        <div className="rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium text-foreground" title={place?.chapterTitle || undefined}>
                    {place
                        ? t('place', { chapter: place.chapterNumber })
                        : t(loading ? 'placeUnknown' : 'chapterGone')}
                </span>
                <span className="min-w-0 text-muted-foreground">
                    {state}
                    {result.failedCount > 0 && ` · ${t('unmatched', { count: result.failedCount })}`}
                </span>
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    {confirmingUndo ? (
                        <>
                            <span className="px-1 text-[11px] text-foreground">{t('confirmUndo', { count: pendingIds.length })}</span>
                            <Button size="sm" variant="ghost" className={cn(actionClass, 'text-rose-600 hover:text-rose-600 dark:text-rose-400')} disabled={busy} onClick={() => void resolve('reject')}>
                                {t('confirm')}
                            </Button>
                            <Button size="sm" variant="ghost" className={actionClass} disabled={busy} onClick={() => setConfirmingUndo(false)}>
                                {t('cancel')}
                            </Button>
                        </>
                    ) : (
                        <>
                            {place && onNavigate && (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className={actionClass}
                                    onClick={() => onNavigate({ kind: 'edits', chapterId: place.chapterId, editIds: pendingIds })}
                                >
                                    <ArrowUpRight className="h-3 w-3" /> {t('view')}
                                </Button>
                            )}
                            {pendingIds.length > 0 && (
                                <>
                                    <Button size="sm" variant="ghost" className={actionClass} disabled={busy} onClick={() => void resolve('accept')}>
                                        <Check className="h-3 w-3" /> {t('accept')}
                                    </Button>
                                    <Button size="sm" variant="ghost" className={actionClass} disabled={busy} onClick={() => setConfirmingUndo(true)}>
                                        <Undo2 className="h-3 w-3" /> {t('reject')}
                                    </Button>
                                </>
                            )}
                        </>
                    )}
                </div>
            </div>
            {notice && <p role="status" className="mt-1 text-[11px] leading-4 text-rose-600 dark:text-rose-400">{notice}</p>}
        </div>
    )
}

type WorkGroupControls = {
    activityStates: WorkGroupStates
    onActivityChange: ChangeWorkGroup
    reasoningStates: Record<string, boolean>
    onReasoningChange: (id: string, expanded: boolean) => void
}

/** What a running turn shows about itself beyond its messages. */
export type AgentTurnLive = {
    /** A question is waiting for the author, so nothing is running. */
    waiting: boolean
    petSprite: PetSprite | null
    maxThinking: boolean
    /** The provider refused a request and the run is waiting to try again. */
    retry?: AgentRetryNoticeValue | null
}

/** One thing a turn shows after the author's message. `work` folds away once the turn has its reply. */
type TurnPart = { key: string; node: ReactNode; work: boolean }

/**
 * A turn's messages after the author's, in the order they came. Tool calls that follow one
 * another share a step list. Everything before the final reply is work, except what the author
 * must still be able to see: their own steering and the edits made to the manuscript.
 */
function buildTurnParts(messages: AgentSessionMessage[], running: boolean, finalIndex: number, controls: WorkGroupControls): TurnPart[] {
    const parts: TurnPart[] = []
    for (let index = 0; index < messages.length;) {
        const message = messages[index]
        const work = index < finalIndex
        if (message.kind === 'reasoning') {
            parts.push({ key: message.id, work, node: <AgentReasoningBlock message={message} running={running} expanded={controls.reasoningStates[message.id]} onExpandedChange={controls.onReasoningChange} /> })
            index += 1
            continue
        }
        if (isPinnedPlanUpdateMessage(message)) {
            index += 1
            continue
        }
        if (isManuscriptEditToolMessage(message)) {
            const result = parseManuscriptEditToolMessage(message)
            if (result) parts.push({ key: message.id, work: false, node: <ManuscriptEditLine result={result} /> })
            index += 1
            continue
        }
        if (isWorkEvent(message)) {
            const group: AgentSessionMessage[] = []
            let cursor = index
            while (cursor < messages.length && isWorkEvent(messages[cursor]) && !isManuscriptEditToolMessage(messages[cursor])) {
                group.push(messages[cursor])
                cursor += 1
            }
            parts.push({ key: group[0].id, work, node: <AgentWorkEventGroup messages={group} running={running} state={controls.activityStates[group[0].id]} onChange={controls.onActivityChange} /> })
            index = cursor
            continue
        }
        const last = index === messages.length - 1
        const streaming = running && last && message.role === 'assistant'
        // While the turn runs, what already has something after it is a remark, not the reply.
        parts.push({ key: message.id, work: work && message.kind !== 'steer', node: <MessageBubble message={message} streaming={streaming} aside={work || (running && !last)} /> })
        index += 1
    }
    return parts
}

function splitMessagesIntoTurns(messages: AgentSessionMessage[]) {
    const turns: AgentSessionMessage[][] = []
    let current: AgentSessionMessage[] = []

    messages.forEach((message) => {
        if (message.role === 'user' && current.length > 0) {
            turns.push(current)
            current = []
        }
        current.push(message)
    })

    if (current.length > 0) turns.push(current)
    return turns
}

function getLastAssistantIndex(messages: AgentSessionMessage[]) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index]?.role === 'assistant') return index
    }
    return -1
}

/**
 * One turn: the author's message, then what Agent did, in order. While the turn runs, each new
 * piece is added at the end and the status line follows it. Once it has its reply, the work
 * before the reply folds into one line that says how long it took.
 */
/** One list for "no annotations", so the replies that read it are not redrawn on every panel render. */
const NO_RESPONSE_ANNOTATIONS: AgentResponseAnnotation[] = []

/** Whether the model has produced anything to compact: a reply, its reasoning or a tool call (the compact route asks the same). */
function hasModelOutput(messages: AgentSessionMessage[]) {
    return messages.some((message) => message.role === 'assistant' || (message.role === 'event' && (message.kind === 'tool' || message.kind === 'reasoning')))
}

function sameMessages(previous: AgentSessionMessage[], next: AgentSessionMessage[]) {
    if (previous === next) return true
    if (previous.length !== next.length) return false
    for (let index = 0; index < previous.length; index += 1) {
        if (previous[index] !== next[index]) return false
    }
    return true
}

/**
 * Text arrives many times a second, and each arrival gives the conversation a new list of
 * messages. A message that did not change is still the same object, so a turn is drawn again
 * only when one of its own messages is new.
 */
export const AgentTurnGroup = memo(AgentTurnGroupView, (previous, next) =>
    previous.running === next.running
    && previous.showReasoning === next.showReasoning
    && previous.live === next.live
    && sameMessages(previous.messages, next.messages))

function AgentTurnGroupView({
    messages: allMessages,
    running,
    showReasoning,
    live,
}: {
    messages: AgentSessionMessage[]
    running: boolean
    showReasoning: boolean
    live?: AgentTurnLive
}) {
    const t = useTranslations('editor.agent.turn')
    const tAgent = useTranslations('editor.agent')
    const messages = allMessages.filter((message) => message.kind !== 'reasoning' || (showReasoning && message.content.trim()))
    const [reasoningStates, setReasoningStates] = useState<Record<string, boolean>>({})
    const onReasoningChange = useCallback((id: string, expanded: boolean) => {
        setReasoningStates((current) => ({ ...current, [id]: expanded }))
    }, [])
    const [activityStates, setActivityStates] = useState<WorkGroupStates>({})
    const onActivityChange = useCallback<ChangeWorkGroup>((id, state) => {
        setActivityStates((current) => ({ ...current, [id]: state }))
    }, [])
    const [expandedByUser, setExpandedByUser] = useState<boolean | null>(null)
    // The folded line arrives with a small motion only in a turn that was seen running.
    const [seenRunning, setSeenRunning] = useState(running)
    if (running && !seenRunning) setSeenRunning(true)

    const userMessage = messages[0]?.role === 'user' ? messages[0] : null
    const body = userMessage ? messages.slice(1) : messages
    const finalIndex = getLastAssistantIndex(body)
    const parts = buildTurnParts(body, running, finalIndex, { activityStates, onActivityChange, reasoningStates, onReasoningChange })
    const hasWork = parts.some((part) => part.work)
    const work = body.slice(0, Math.max(0, finalIndex))
    // A finished turn folds to one line; its work, thoughts included, is one click away.
    const expanded = running || (expandedByUser ?? false)
    // A turn can end on tool calls alone. Say so, rather than leave the author waiting for a reply.
    const noReply = !running && Boolean(userMessage) && finalIndex === -1 && body.length > 0
        && !body.some((message) => message.kind === 'error')
    const steps = work.filter((message) => isWorkEvent(message) && !isManuscriptEditToolMessage(message)).length
    const duration = getTurnDuration(messages.slice(0, (userMessage ? 1 : 0) + finalIndex + 1))
    const startedAt = getLiveTimerStart(allMessages)

    return (
        <AgentTurnRunningContext.Provider value={running}>
        <div className="flex min-w-0 flex-col">
            {userMessage && <MessageBubble message={userMessage} />}
            {!running && hasWork && (
                <div className={cn('flex', userMessage ? 'pt-1' : 'pb-1')}>
                    <button
                        type="button"
                        className={cn(
                            'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-md:h-9',
                            seenRunning && 'agent-enter'
                        )}
                        aria-expanded={expanded}
                        title={t(expanded ? 'collapse' : 'expand')}
                        onClick={() => setExpandedByUser(!expanded)}
                        data-agent-turn-summary
                    >
                        <Timer aria-hidden="true" className="h-3.5 w-3.5" />
                        <span className="tabular-nums">{duration === null ? t('workedUnknown') : t('worked', { duration: formatDuration(duration) })}</span>
                        {steps > 0 && <>
                            <span aria-hidden="true" className="text-muted-foreground/50">·</span>
                            <span>{t('steps', { count: steps })}</span>
                        </>}
                        <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 transition-transform duration-200', expanded && 'rotate-90')} />
                    </button>
                </div>
            )}
            {parts.map((part, index) => {
                const content = (
                    <div className={cn(index === 0 && !userMessage && !(hasWork && !running) ? undefined : part.work ? 'pt-3' : 'pt-4', running && 'agent-enter')}>
                        {part.node}
                    </div>
                )
                return part.work
                    ? <Collapse key={part.key} open={expanded}>{content}</Collapse>
                    : <Fragment key={part.key}>{content}</Fragment>
            })}
            {noReply && <div className="pt-3 text-xs text-muted-foreground" data-agent-no-reply>{tAgent('noReply')}</div>}
            {running && (
                <div className={messages.length > 0 ? 'pt-3' : undefined}>
                    <AgentStatusLine
                        status={getAgentLiveStatus(allMessages, live?.waiting ?? false)}
                        startedAt={startedAt}
                        petSprite={live?.petSprite}
                        maxThinking={live?.maxThinking}
                    />
                    {live?.retry && <div className="pt-1.5"><AgentRetryNotice notice={live.retry} /></div>}
                </div>
            )}
        </div>
        </AgentTurnRunningContext.Provider>
    )
}

/** The navigator shows a line or two of each message, so only its opening is worth cleaning up. */
const TURN_PREVIEW_SOURCE_LENGTH = 600
const turnPreviewTexts = new WeakMap<AgentSessionMessage, string>()

/** A message's text for the turn navigator, worked out once per message object. */
function agentTurnPreviewText(message: AgentSessionMessage | undefined) {
    if (!message) return ''
    const known = turnPreviewTexts.get(message)
    if (known !== undefined) return known
    const text = message.content
        .slice(0, TURN_PREVIEW_SOURCE_LENGTH)
        .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
        .replace(/[`*_>#~-]+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
    turnPreviewTexts.set(message, text)
    return text
}

const AgentTimeline = memo(function AgentTimeline({
    messages,
    running,
    showReasoning,
    scrollRootRef,
    live,
}: {
    messages: AgentSessionMessage[]
    running: boolean
    scrollRootRef: RefObject<HTMLDivElement | null>
    showReasoning: boolean
    live: AgentTurnLive
}) {
    const annotationReferences = useMemo(() => getAgentAnnotationReferences(messages), [messages])
    const turns = useMemo(() => splitMessagesIntoTurns(messages), [messages])
    const turnRefs = useRef<Array<HTMLDivElement | null>>([])
    const turnOffsetsRef = useRef<number[]>([])
    const animationFrameRef = useRef<number | null>(null)
    const [activeTurnIndex, setActiveTurnIndex] = useState(0)
    const [navigatorHeight, setNavigatorHeight] = useState(0)

    // Which turns the author opened, as one string: it changes when a turn is added, not with each
    // piece of text, so the scroll and size listeners below are set up once per turn.
    const navigableKey = turns.map((turn, index) => (turn[0]?.role === 'user' ? `${index}:${turn[0].id}` : '')).filter(Boolean).join('\n')
    const navigableTurnIndexes = useMemo(
        () => (navigableKey ? navigableKey.split('\n').map((entry) => Number.parseInt(entry, 10)) : []),
        [navigableKey]
    )
    const navigatorEntries = useMemo<ConversationTurnNavigatorEntry[]>(
        () => turns.filter((turn) => turn[0]?.role === 'user').map((turn) => ({
            id: turn[0].id,
            userText: agentTurnPreviewText(turn[0]),
            assistantText: agentTurnPreviewText(turn.findLast((message) => message.role === 'assistant')),
        })),
        [turns]
    )

    useLayoutEffect(() => {
        const root = scrollRootRef.current
        if (!root || navigableTurnIndexes.length === 0) return

        const updateActiveTurn = () => {
            const targetOffset = root.scrollTop + Math.min(root.clientHeight * 0.28, 180)
            let nextActive = 0
            turnOffsetsRef.current.forEach((offset, index) => {
                if (offset <= targetOffset) nextActive = index
            })
            setActiveTurnIndex(nextActive)
        }

        const computeGeometry = () => {
            const rootRect = root.getBoundingClientRect()
            const offsets = navigableTurnIndexes.map((turnIndex) => {
                const element = turnRefs.current[turnIndex]
                if (!element) return 0
                return element.getBoundingClientRect().top - rootRect.top + root.scrollTop
            })
            turnOffsetsRef.current = offsets
            setNavigatorHeight(Math.max(0, root.clientHeight - 24))
            updateActiveTurn()
        }

        const scheduleGeometry = () => {
            if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current)
            animationFrameRef.current = requestAnimationFrame(() => {
                animationFrameRef.current = null
                computeGeometry()
            })
        }
        const scheduleActiveTurn = () => {
            if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current)
            animationFrameRef.current = requestAnimationFrame(() => {
                animationFrameRef.current = null
                updateActiveTurn()
            })
        }

        scheduleGeometry()
        root.addEventListener('scroll', scheduleActiveTurn, { passive: true })
        const resizeObserver = new ResizeObserver(scheduleGeometry)
        resizeObserver.observe(root)
        navigableTurnIndexes.forEach((turnIndex) => {
            const element = turnRefs.current[turnIndex]
            if (element) resizeObserver.observe(element)
        })

        return () => {
            root.removeEventListener('scroll', scheduleActiveTurn)
            resizeObserver.disconnect()
            if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current)
        }
    }, [navigableTurnIndexes, scrollRootRef])

    const jumpToTurn = (navigatorIndex: number) => {
        const root = scrollRootRef.current
        const turnIndex = navigableTurnIndexes[navigatorIndex]
        const element = turnIndex === undefined ? null : turnRefs.current[turnIndex]
        if (!root || !element) return
        const rootRect = root.getBoundingClientRect()
        const elementRect = element.getBoundingClientRect()
        const top = elementRect.top - rootRect.top + root.scrollTop - 16
        root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
        setActiveTurnIndex(navigatorIndex)
    }

    return (
        <AgentAnnotationReferencesContext.Provider value={annotationReferences}>
        <div className="relative min-w-0">
            {/* The marks sit in the panel's own margin, clear of Agent's text. */}
            {navigatorEntries.length > 1 && (
                <div className="pointer-events-none sticky top-3 z-30 -ml-4 h-0">
                    <ConversationTurnNavigator
                        entries={navigatorEntries}
                        activeIndex={activeTurnIndex}
                        height={navigatorHeight}
                        onJump={jumpToTurn}
                        slim
                    />
                </div>
            )}
            <div className="space-y-6">
                {turns.map((turn, index) => (
                    <div
                        key={turn[0]?.id ?? index}
                        ref={(element) => {
                            turnRefs.current[index] = element
                        }}
                        className="scroll-mt-4"
                    >
                        <AgentTurnGroup
                            messages={turn}
                            running={running && index === turns.length - 1}
                            showReasoning={showReasoning}
                            live={index === turns.length - 1 ? live : undefined}
                        />
                    </div>
                ))}
            </div>
        </div>
        </AgentAnnotationReferencesContext.Provider>
    )
})

const SESSION_SWITCHER_CATEGORIES: AgentSessionCategory[] = ['general', 'chapter_operation', 'chapter_continuation']

/**
 * The novel's sessions as a menu in the panel's header, so a narrow window or a phone can move
 * between them without going back to the list on the left. It reads the session list itself:
 * the panel around it follows only the session on show.
 */
function AgentSessionSwitcher({ novelId }: { novelId?: string }) {
    const t = useTranslations('editor.agent')
    const novelKey = novelId?.trim() || '__default__'
    const sessions = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.sessions)
    const selectedSessionId = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.selectedSessionId ?? null)
    const awaiting = useEditorAgentStore((state) => state.userInputRequestsBySession)
    const selectSession = useEditorAgentStore((state) => state.selectSession)
    const [open, setOpen] = useState(false)
    if (!sessions || sessions.length < 2) return null

    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
                <Button type="button" size="icon-sm" variant="ghost" className="shrink-0 text-muted-foreground" title={t('switchSession')} aria-label={t('switchSession')}>
                    <ChevronsUpDown className="h-4 w-4" />
                </Button>
            </DropdownMenuTrigger>
            {open && (
                <DropdownMenuContent align="start" collisionPadding={8} className="max-h-[min(24rem,70vh)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto">
                    {SESSION_SWITCHER_CATEGORIES.map((category) => {
                        const rows = sessions.filter((session) => session.category === category)
                        if (rows.length === 0) return null
                        return (
                            <Fragment key={category}>
                                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t(`categories.${category}`)}</DropdownMenuLabel>
                                {rows.map((session) => {
                                    const status = session.status === 'running'
                                        ? (awaiting[session.id]?.length ? 'awaiting' : 'running')
                                        : session.status === 'error' ? 'error' : null
                                    return (
                                        <DropdownMenuItem
                                            key={session.id}
                                            className={cn('gap-2', session.id === selectedSessionId && 'bg-accent/60')}
                                            onSelect={() => selectSession(novelId, session.id)}
                                        >
                                            <span className="min-w-0 flex-1 truncate">{getAgentSessionPreviewTitle(session, t('untitled'))}</span>
                                            {status && <AgentStatusChip status={status} />}
                                            {session.id === selectedSessionId && <Check className="h-3.5 w-3.5 shrink-0" />}
                                        </DropdownMenuItem>
                                    )
                                })}
                            </Fragment>
                        )
                    })}
                </DropdownMenuContent>
            )}
        </DropdownMenu>
    )
}

/** Where a session stands, in a word: running, waiting for the author, being stopped, or failed. */
function AgentStatusChip({ status }: { status: 'running' | 'awaiting' | 'stopping' | 'error' }) {
    const t = useTranslations('editor.agent.statusChip')
    return (
        <span
            role="status"
            data-agent-status={status}
            className={cn(
                'inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium leading-none',
                status === 'error'
                    ? 'bg-destructive/10 text-destructive'
                    : status === 'awaiting'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        : 'bg-ss-accent-soft text-ss-accent-text'
            )}
        >
            {(status === 'running' || status === 'stopping') && <span className="agent-breathe h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
            {t(status)}
        </span>
    )
}

/** Continuation hand-off files ride on the author's message; the conversation does not list them. */
const CONTINUATION_FILE = /^continuation-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(?:md|json)$/i
const withoutContinuationFiles = new WeakMap<AgentSessionMessage, AgentSessionMessage>()

/** The message without its hand-off files: the same object each time, so its turn is not redrawn. */
function hideContinuationFiles(message: AgentSessionMessage) {
    if (!message.jsonArtifacts || (message.role !== 'user' && message.kind !== 'steer')) return message
    const known = withoutContinuationFiles.get(message)
    if (known) return known
    const shown = { ...message, jsonArtifacts: message.jsonArtifacts.filter((fileName) => !CONTINUATION_FILE.test(fileName)) }
    withoutContinuationFiles.set(message, shown)
    return shown
}

export function RightPanelAgent({ novelId, onNavigateToWrite }: RightPanelAgentProps) {
    const { showReasoning, petId } = useAgentNovelSettings(novelId)
    const petSprite = useAgentPetSprite(petId)
    const t = useTranslations('editor')
    const tCommon = useTranslations('common')
    // Only the session on show is read here. Another session's run changes the store many times
    // a second, and none of that is this panel's to draw.
    const novelKey = novelId?.trim() || '__default__'
    const selectedSessionId = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.selectedSessionId ?? null)
    const selectedSession = useEditorAgentStore((state) => {
        const slice = state.sessionsByNovel[novelKey]
        return slice?.sessions.find((session) => session.id === slice.selectedSessionId) ?? null
    })
    const loadSession = useEditorAgentStore((state) => state.loadSession)
    const historyRequests = useEditorAgentStore((state) => state.historyRequestsBySession)
    const loadSessions = useEditorAgentStore((state) => state.loadSessions)
    const createSession = useEditorAgentStore((state) => state.createSession)
    const selectSession = useEditorAgentStore((state) => state.selectSession)
    const renameSession = useEditorAgentStore((state) => state.renameSession)
    const markSessionRead = useEditorAgentStore((state) => state.markSessionRead)
    const updateDraft = useEditorAgentStore((state) => state.updateDraft)
    const updateModelSettings = useEditorAgentStore((state) => state.updateModelSettings)
    const updateImageAttachments = useEditorAgentStore((state) => state.updateImageAttachments)
    const updateDraftArtifacts = useEditorAgentStore((state) => state.updateDraftArtifacts)
    const imageAttachmentsBySession = useEditorAgentStore((state) => state.imageAttachmentsBySession)
    const artifactUploadingBySession = useEditorAgentStore((state) => state.artifactUploadingBySession)
    const setArtifactUploading = useEditorAgentStore((state) => state.setArtifactUploading)
    const queuedMessagesBySession = useEditorAgentStore((state) => state.queuedMessagesBySession)
    const queueingEnabledBySession = useEditorAgentStore((state) => state.queueingEnabledBySession)
    const queuePausedBySession = useEditorAgentStore((state) => state.queuePausedBySession)
    const queuePauseReasonBySession = useEditorAgentStore((state) => state.queuePauseReasonBySession)
    const retryBySession = useEditorAgentStore((state) => state.retryBySession)
    const optimisticSteerMessagesBySession = useEditorAgentStore((state) => state.optimisticSteerMessagesBySession)
    const setQueuedMessages = useEditorAgentStore((state) => state.setQueuedMessages)
    const setQueueingEnabled = useEditorAgentStore((state) => state.setQueueingEnabled)
    const setQueuePaused = useEditorAgentStore((state) => state.setQueuePaused)
    const setOptimisticSteerMessages = useEditorAgentStore((state) => state.setOptimisticSteerMessages)
    const sendMessage = useEditorAgentStore((state) => state.sendMessage)
    const compact = useEditorAgentStore((state) => state.compact)
    const retryTurn = useEditorAgentStore((state) => state.retryTurn)
    const stop = useEditorAgentStore((state) => state.stop)
    const userInputRequestsBySession = useEditorAgentStore((state) => state.userInputRequestsBySession)
    const answerUserInput = useEditorAgentStore((state) => state.answerUserInput)
    const refreshUserInputRequests = useEditorAgentStore((state) => state.refreshUserInputRequests)
    const liveContextWindowBySession = useEditorAgentStore((state) => state.liveContextWindowBySession)
    const usageByConnection = useEditorAgentStore((state) => state.usageByConnection)
    const loadConnectionUsage = useEditorAgentStore((state) => state.loadConnectionUsage)
    const [agentModels, setAgentModels] = useState<{ groups: AgentConnectionModelGroup[]; defaultModels: AgentDefaultModels } | null>(null)
    const [dismissedPlanUpdateId, setDismissedPlanUpdateId] = useState<string | null>(null)
    const [responseAnnotationsBySession, setResponseAnnotationsBySession] = useState<Record<string, AgentResponseAnnotation[]>>({})
    const [manuscriptEditStatusRevision, setManuscriptEditStatusRevision] = useState(0)
    const [manuscriptEditStatusSnapshot, setManuscriptEditStatusSnapshot] = useState<{
        key: string
        statuses: Record<string, ManuscriptEditStatus>
        chapters: Record<string, ManuscriptEditChapterPlace>
        loading: boolean
        error: string | null
    }>({ key: '', statuses: {}, chapters: {}, loading: false, error: null })
    const scrollRef = useRef<HTMLDivElement | null>(null)
    const timelineContentRef = useRef<HTMLDivElement | null>(null)
    const imageEditorRef = useRef<AgentImageEditorHandle>(null)
    const [markupActive, setMarkupActive] = useState(false)
    const imageEditTriggerRef = useRef<HTMLElement | null>(null)
    const [editingImage, setEditingImage] = useState<(AgentEditingImage & { sessionId: string }) | null>(null)
    const [imageEditorLayout, setImageEditorLayout] = useState<'focused' | 'gallery'>('focused')
    const commentSaveRequests = useRef(new Map<string, object>())
    const [savingImageComment, setSavingImageComment] = useState(false)
    const [imageEditorToolbar, setImageEditorToolbar] = useState<HTMLDivElement | null>(null)
    const [imageCatalog, setImageCatalog] = useState<Record<string, { sessionId: string; images: AgentEditingImage[] }>>({})
    const pendingImageRequests = useRef(new Map<string, { sessionId: string; imageId: string }>())
    const resolvedEditingImages = useRef(new Map<string, Promise<string>>())
    const [pendingImageSelections, setPendingImageSelections] = useState<{ sessionId: string; imageId: string }[]>([])
    const sendingImageEditRef = useRef(false)
    const [sendingImageEdit, setSendingImageEdit] = useState(false)
    const previousRunningRef = useRef(false)
    const panelRef = useRef<HTMLDivElement | null>(null)
    // Narrower than this, the model picker needs the whole bottom row.
    const [narrowPanel, setNarrowPanel] = useState(false)
    const [connectionSettingsOpen, setConnectionSettingsOpen] = useState(false)
    const [modelPickerOpen, setModelPickerOpen] = useState(false)
    // The title being typed over, while the author renames the session.
    const [titleDraft, setTitleDraft] = useState<{ sessionId: string; value: string } | null>(null)
    const composerRef = useRef<HTMLTextAreaElement | null>(null)
    const composerFileInputRef = useRef<HTMLInputElement | null>(null)
    const composerDragDepthRef = useRef(0)
    const selectedSessionIdRef = useRef<string | null>(null)
    // What went wrong, per session ('' while none is selected). Shown above the message box until
    // the next attempt clears it or the author dismisses it. `run` marks a message that did not
    // go out: that one is explained and can be sent again, anything else shows as it is.
    const [runErrors, setRunErrors] = useState<Record<string, { message: string; run: boolean }>>({})
    // A session's stored lastError the author has dismissed, until its next run.
    const [dismissedLastErrors, setDismissedLastErrors] = useState<Record<string, string>>({})
    const setRunError = useCallback((message: string | null, sessionId?: string | null, run = false) => {
        const key = sessionId ?? selectedSessionIdRef.current ?? ''
        setRunErrors((current) => {
            if (message === null) {
                if (!(key in current)) return current
                const next = { ...current }
                delete next[key]
                return next
            }
            return current[key]?.message === message && current[key].run === run ? current : { ...current, [key]: { message, run } }
        })
    }, [])
    // The server answered again, so a notice that it could not be reached no longer holds.
    const clearConnectionErrors = useCallback(() => {
        setRunErrors((current) => {
            const stale = Object.keys(current).filter((key) => isBrowserFetchFailure(current[key].message))
            if (stale.length === 0) return current
            const next = { ...current }
            for (const key of stale) delete next[key]
            return next
        })
    }, [])
    // What is typed while no session is selected. The first keystroke starts creating a session;
    // until it is selected the message box shows this text, and the session then takes it over.
    const [unboundDraft, setUnboundDraft] = useState('')
    const unboundDraftRef = useRef('')
    const setUnbound = useCallback((value: string) => {
        unboundDraftRef.current = value
        setUnboundDraft(value)
    }, [])
    // Sessions being stopped: the stop request has gone out and the run has not ended yet.
    const [stoppingSessionIds, setStoppingSessionIds] = useState<ReadonlySet<string>>(() => new Set())
    const stoppingSessionIdsRef = useRef(new Set<string>())
    const [composerDragActive, setComposerDragActive] = useState(false)
    const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
    const [mentionIndex, setMentionIndex] = useState(0)
    const [slash, setSlash] = useState<{ start: number; query: string } | null>(null)
    const [slashIndex, setSlashIndex] = useState(0)
    // Dismiss the slash menu for the current keystroke (Escape); reset on the next edit.
    const [slashCommandDismissed, setSlashCommandDismissed] = useState(false)
    // Shown models for `@` mentions; null until first needed and after a model change in settings.
    const [modelOptions, setModelOptions] = useState<ModelOption[] | null>(null)
    const modelLabel = useModelLabel()
    const modelMentions = useMemo<ModelMention[]>(
        () => (modelOptions ?? []).map((model) => ({ model, label: modelLabel(model) })),
        [modelLabel, modelOptions]
    )
    const [skills, setSkills] = useState<Skill[] | null>(null)
    // Terms are `@`-mentionable so the author can point Agent at a glossary entry's projected file
    // (`novel/terms/<file>.md`) instead of making it hunt for the term itself.
    const termEntries = useStoredTermEntries(novelId)
    // Snippets are `@`-mentionable too, pointing Agent at `novel/snippets/<id>.md`.
    const [snippets, setSnippets] = useState<Snippet[] | null>(null)
    // Imported materials (资料) are `@`-mentionable, pointing Agent at `novel/materials/<id>/`. A
    // mention tells Agent how to read that material: all of a short one, a search of a large one.
    const [materials, setMaterials] = useState<MaterialSummary[] | null>(null)
    // Volumes (acts) and chapters are `@`-mentionable so the author can point Agent at a whole volume
    // (its outline section) or a chapter's projected file. They can be matched by title or by number.
    const [acts, setActs] = useState<Act[] | null>(null)
    const [chapters, setChapters] = useState<ChapterListItem[] | null>(null)
    // Detailed outlines (细纲) are `@`-mentionable too: the author can point Agent at a chapter's 章纲
    // or a volume's 卷纲. Only chapters/acts that have a non-empty 细纲 surface as mentions.
    const [outlines, setOutlines] = useState<OutlineSummary[] | null>(null)
    const mentionDataRevisionRef = useRef(0)
    const [mentionDataRevision, setMentionDataRevision] = useState(0)

    const handleAttachmentError = (error: ImageAttachmentError) => {
        const key = (
            {
                type: 'attachmentErrorType',
                size: 'attachmentErrorSize',
                count: 'attachmentErrorCount',
                disabled: 'attachmentErrorVision',
                upload: 'attachmentErrorUpload',
            } as const
        )[error]
        setRunError(t(`infoPanel.${key}`))
    }
    // The panel's content is rebuilt when the author moves to another session, so nothing of the
    // previous one lingers. Going from no session to one is not such a move: the first keystroke
    // in an empty panel creates the session, and the message box must keep its focus and caret.
    const [contentScope, setContentScope] = useState({ sessionId: selectedSessionId, key: selectedSessionId ?? '' })
    if (contentScope.sessionId !== selectedSessionId) {
        setContentScope({
            sessionId: selectedSessionId,
            key: contentScope.sessionId === null ? contentScope.key : selectedSessionId ?? '',
        })
    }
    const availableSkills = useMemo(
        () => (skills ?? []).filter((skill) => isSkillAvailableInSession(skill, selectedSession?.category ?? 'general')),
        [skills, selectedSession?.category]
    )
    const historyLoaded = selectedSession?.historyLoaded ?? false
    // A dismissed error comes back for the session's next failure: forget it once the session runs again.
    const selectedStatus = selectedSession?.status
    const selectedLastError = selectedSession?.lastError ?? null
    useEffect(() => {
        if (!selectedSessionId) return
        setDismissedLastErrors((current) => {
            const dismissed = current[selectedSessionId]
            if (dismissed === undefined || (selectedStatus !== 'running' && dismissed === selectedLastError)) return current
            const next = { ...current }
            delete next[selectedSessionId]
            return next
        })
    }, [selectedLastError, selectedSessionId, selectedStatus])
    useEffect(() => {
        const element = panelRef.current
        if (!element) return
        const observer = new ResizeObserver(([entry]) => setNarrowPanel(entry.contentRect.width < 300))
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    const historyError = selectedSessionId ? historyRequests[selectedSessionId]?.error : null
    useEffect(() => {
        if (selectedSessionId && !historyLoaded) void loadSession(novelId, selectedSessionId)
    }, [historyLoaded, loadSession, novelId, selectedSessionId])
    const activeEditingImage = editingImage?.sessionId === selectedSessionId ? editingImage : null
    const openContinuationPanel = () => {
        const panelId = selectedSession?.continuationPanelId
        if (!panelId) return
        void continuationDraftApi.get(panelId).then(({ draft }) => {
            if (draft) onNavigateToWrite?.({ kind: 'continuation', chapterId: draft.chapterId, panelId })
        }).catch((error) => setRunError(String(error)))
    }
    const registerGeneratedImages = useCallback((key: string, images: AgentEditingImage[]) => {
        if (!selectedSessionId) return () => {}
        setImageCatalog((current) => ({ ...current, [key]: { sessionId: selectedSessionId, images } }))
        return () => setImageCatalog((current) => {
            const next = { ...current }
            delete next[key]
            return next
        })
    }, [selectedSessionId])
    const generatedImages = useMemo(() => {
        const images = new Map<string, AgentEditingImage>()
        Object.values(imageCatalog).filter((entry) => entry.sessionId === selectedSessionId)
            .flatMap((entry) => entry.images).forEach((image) => {
                if (!images.has(image.id)) images.set(image.id, image)
            })
        return [...images.values()]
    }, [imageCatalog, selectedSessionId])
    const preparingEditingImage = pendingImageSelections.some((item) => item.sessionId === selectedSessionId)
    const resolveEditingImageUrl = async (image: AgentEditingImage) => {
        if (!image.src.startsWith('blob:')) return image.src
        let upload = resolvedEditingImages.current.get(image.id)
        if (!upload) {
            upload = fetch(image.src).then((response) => response.blob()).then((blob) =>
                uploadApi.image(new File([blob], 'editing-image.png', { type: blob.type }))
            ).then((result) => result.url)
            resolvedEditingImages.current.set(image.id, upload)
        }
        try {
            return await upload
        } catch (error) {
            resolvedEditingImages.current.delete(image.id)
            throw error
        }
    }
    const selectEditingImage = async (image: AgentEditingImage, mode: 'focus' | 'single' | 'multi') => {
        if (!selectedSessionId) return
        image = generatedImages.find((item) => item.id === image.id) ?? image
        const sessionId = selectedSessionId
        setEditingImage({ ...image, sessionId })
        if (mode === 'focus') return
        const attachmentId = `${EDITING_IMAGE_ATTACHMENT_PREFIX}${image.id}`
        const requestKey = `${sessionId}:${attachmentId}`
        const syncPending = () => setPendingImageSelections([...pendingImageRequests.current.values()])
        const currentItems = useEditorAgentStore.getState().imageAttachmentsBySession[sessionId] ?? []
        if (mode === 'multi' && (currentItems.some((item) => item.id === attachmentId) || pendingImageRequests.current.has(requestKey))) {
            pendingImageRequests.current.delete(requestKey)
            syncPending()
            updateImageAttachments(novelId, sessionId, currentItems.filter((item) => item.id !== attachmentId))
            return
        }
        const otherItems = mode === 'multi' ? currentItems : currentItems.filter((item) => !item.id.startsWith(EDITING_IMAGE_ATTACHMENT_PREFIX))
        const pendingCount = mode === 'multi' ? [...pendingImageRequests.current.values()].filter((item) => item.sessionId === sessionId).length : 0
        if (otherItems.length + pendingCount >= ATTACHMENT_MAX_COUNT) {
            handleAttachmentError('count')
            return
        }
        if (mode === 'single') {
            for (const [key, request] of pendingImageRequests.current) {
                if (request.sessionId === sessionId) pendingImageRequests.current.delete(key)
            }
        }
        const request = { sessionId, imageId: image.id }
        pendingImageRequests.current.set(requestKey, request)
        syncPending()
        setRunError(null)
        updateImageAttachments(novelId, sessionId, otherItems)
        try {
            const url = await resolveEditingImageUrl(image)
            if (pendingImageRequests.current.get(requestKey) !== request) return
            const latestItems = useEditorAgentStore.getState().imageAttachmentsBySession[sessionId] ?? []
            if (latestItems.length >= ATTACHMENT_MAX_COUNT) {
                handleAttachmentError('count')
                return
            }
            updateImageAttachments(novelId, sessionId, [...latestItems, {
                id: attachmentId, status: 'ready', url, previewUrl: url,
            }])
            return url
        } catch (error) {
            if (pendingImageRequests.current.get(requestKey) === request) setRunError(error instanceof Error ? error.message : String(error))
        } finally {
            if (pendingImageRequests.current.get(requestKey) === request) {
                pendingImageRequests.current.delete(requestKey)
                syncPending()
            }
        }
    }
    const removeCommentAttachments = () => {
        if (!selectedSessionId) return
        commentSaveRequests.current.delete(selectedSessionId)
        const current = useEditorAgentStore.getState().imageAttachmentsBySession[selectedSessionId] ?? []
        updateImageAttachments(novelId, selectedSessionId, current.filter((item) => !item.id.startsWith(COMMENT_IMAGE_ATTACHMENT_PREFIX)))
    }
    const saveImageComment = async (comment: ImagePointComment) => {
        if (!selectedSessionId || !activeEditingImage) return false
        const sessionId = selectedSessionId
        const image = generatedImages.find((item) => item.id === activeEditingImage.id) ?? activeEditingImage
        const attachmentId = `${COMMENT_IMAGE_ATTACHMENT_PREFIX}${image.id}`
        const galleryId = `${EDITING_IMAGE_ATTACHMENT_PREFIX}${image.id}`
        const request = {}
        commentSaveRequests.current.set(sessionId, request)
        setSavingImageComment(true)
        setRunError(null)
        try {
            const url = await resolveEditingImageUrl(image)
            if (commentSaveRequests.current.get(sessionId) !== request) return false
            const current = useEditorAgentStore.getState().imageAttachmentsBySession[sessionId] ?? []
            const existing = current.find((item) => item.id === attachmentId)
            const otherItems = current.filter((item) => item.id !== attachmentId && item.id !== galleryId)
            if (otherItems.length >= ATTACHMENT_MAX_COUNT) {
                handleAttachmentError('count')
                return false
            }
            const comments = [...(existing?.comments ?? [])]
            const index = comments.findIndex((item) => item.id === comment.id)
            if (index >= 0) comments[index] = comment
            else comments.push(comment)
            updateImageAttachments(novelId, sessionId, [...otherItems, {
                id: attachmentId, status: 'ready', url, previewUrl: url, comments,
            }])
            return true
        } catch (error) {
            setRunError(error instanceof Error ? error.message : String(error))
            return false
        } finally {
            if (commentSaveRequests.current.get(sessionId) === request) commentSaveRequests.current.delete(sessionId)
            setSavingImageComment(false)
        }
    }
    const changeImageEditorLayout = (layout: 'focused' | 'gallery', commenting: boolean) => {
        if (layout === 'gallery' && imageEditorLayout !== 'gallery' && activeEditingImage) {
            const current = selectedSessionId ? useEditorAgentStore.getState().imageAttachmentsBySession[selectedSessionId] ?? [] : []
            if (commenting || current.some((item) => item.comments?.length)) {
                removeCommentAttachments()
                void selectEditingImage(activeEditingImage, 'single')
            }
        }
        setImageEditorLayout(layout)
    }
    const openImageEditor = (image: AgentEditingImage) => {
        imageEditTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        setImageEditorLayout('focused')
        void selectEditingImage(image, 'focus')
    }
    const closeImageEditor = () => {
        if (selectedSessionId) {
            for (const [key, request] of pendingImageRequests.current) {
                if (request.sessionId === selectedSessionId) pendingImageRequests.current.delete(key)
            }
            setPendingImageSelections([...pendingImageRequests.current.values()])
            const current = useEditorAgentStore.getState().imageAttachmentsBySession[selectedSessionId] ?? []
            updateImageAttachments(novelId, selectedSessionId, current.filter((item) => !item.id.startsWith(EDITING_IMAGE_ATTACHMENT_PREFIX)))
        }
        setEditingImage(null)
        requestAnimationFrame(() => imageEditTriggerRef.current?.focus({ preventScroll: true }))
    }
    const sessionTitle = selectedSession
        ? getAgentSessionPreviewTitle(selectedSession, t('agent.untitled'))
        : t('agent.untitled')
    const responseAnnotations = selectedSessionId
        ? responseAnnotationsBySession[selectedSessionId] ?? NO_RESPONSE_ANNOTATIONS
        : NO_RESPONSE_ANNOTATIONS
    const imageItems = selectedSessionId ? imageAttachmentsBySession[selectedSessionId] ?? [] : []
    const imageCommentPrompt = formatImageComments(imageItems)
    const imageCommentCount = imageItems.reduce((count, item) => count + (item.comments?.length ?? 0), 0)
    const activeImageComments = activeEditingImage ? imageItems.find((item) => item.id === `${COMMENT_IMAGE_ATTACHMENT_PREFIX}${activeEditingImage.id}`)?.comments ?? [] : []
    const artifactUploading = selectedSessionId
        ? artifactUploadingBySession[selectedSessionId] ?? false
        : false
    selectedSessionIdRef.current = selectedSessionId

    const updateResponseAnnotations = useCallback((annotations: AgentResponseAnnotation[]) => {
        if (!selectedSessionId) return
        setResponseAnnotationsBySession((current) => ({ ...current, [selectedSessionId]: annotations }))
    }, [selectedSessionId])

    const clearResponseAnnotations = (sessionId: string) => {
        setResponseAnnotationsBySession((current) => {
            if (!(sessionId in current)) return current
            const next = { ...current }
            delete next[sessionId]
            return next
        })
    }
    const imageAttachments = useImageAttachments({
        items: imageItems,
        scopeId: selectedSessionId,
        onItemsChange: (sessionId, updater) => {
            const current = useEditorAgentStore.getState().imageAttachmentsBySession[sessionId] ?? []
            const updated = updater(current)
            const nextItems = [
                ...updated.filter((item) => !item.id.startsWith(EDITING_IMAGE_ATTACHMENT_PREFIX)),
                ...updated.filter((item) => item.id.startsWith(EDITING_IMAGE_ATTACHMENT_PREFIX)),
            ]
            updateImageAttachments(novelId, sessionId, nextItems)
            return nextItems
        },
        onError: handleAttachmentError,
    })

    const handleComposerDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        composerDragDepthRef.current += 1
        setComposerDragActive(true)
    }

    const handleComposerDragOver = (event: React.DragEvent<HTMLDivElement>) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
    }

    const handleComposerDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return
        composerDragDepthRef.current = Math.max(0, composerDragDepthRef.current - 1)
        if (composerDragDepthRef.current === 0) setComposerDragActive(false)
    }

    const handleComposerDrop = (event: React.DragEvent<HTMLDivElement>) => {
        composerDragDepthRef.current = 0
        setComposerDragActive(false)
        const files = Array.from(event.dataTransfer.files)
        if (files.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        void addComposerFiles(files)
    }

    const addComposerFiles = async (files: File[]) => {
        const images = files.filter((file) => file.type.startsWith('image/'))
        const artifactFiles = files.filter((file) => isAgentArtifactFileName(file.name))
        const unsupported = files.length - images.length - artifactFiles.length
        if (unsupported > 0) setRunError(t('agent.artifactUnsupported'))
        if (images.length === 0 && artifactFiles.length === 0) return
        const sessionId = selectedSession?.id ?? await ensureSession()
        if (!sessionId) return
        selectedSessionIdRef.current = sessionId
        if (images.length > 0) imageAttachments.addFiles(images, sessionId)
        if (artifactFiles.length === 0) return
        const state = useEditorAgentStore.getState()
        if (state.artifactUploadingBySession[sessionId]) return
        const currentSession = state.sessionsByNovel[novelId?.trim() || '__default__']?.sessions.find((item) => item.id === sessionId)
        if ((currentSession?.draftArtifacts.length ?? 0) + artifactFiles.length > AGENT_ARTIFACT_MAX_COUNT) {
            setRunError(t('agent.artifactCount'))
            return
        }
        setArtifactUploading(sessionId, true)
        try {
            for (const file of artifactFiles) {
                const result = await agentSessionApi.uploadArtifact(sessionId, file)
                const novelKey = novelId?.trim() || '__default__'
                const session = useEditorAgentStore
                    .getState()
                    .sessionsByNovel[novelKey]?.sessions.find((item) => item.id === sessionId)
                updateDraftArtifacts(novelId, sessionId, [...(session?.draftArtifacts ?? []), result.artifact])
            }
        } catch (error) {
            setRunError(error instanceof Error ? error.message : String(error))
        } finally {
            setArtifactUploading(sessionId, false)
        }
    }

    const handleComposerPaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const files = Array.from(event.clipboardData.files)
        if (files.length === 0) return
        event.preventDefault()
        void addComposerFiles(files)
    }

    // Refresh on return and while tasks run so interrupted streams can recover.
    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === 'hidden') return
            void loadSessions(novelId, { force: true }).then(() => {
                const state = useEditorAgentStore.getState().sessionsByNovel[novelId?.trim() || '__default__']
                if (state && !state.error) clearConnectionErrors()
                const selected = state?.sessions.find((session) => session.id === state.selectedSessionId)
                if (selected) void loadSession(novelId, selected.id, { force: selected.status === 'running' })
            })
        }
        refresh()
        const timer = window.setInterval(() => {
            const sessions = useEditorAgentStore.getState().sessionsByNovel[novelId?.trim() || '__default__']?.sessions
            if (sessions?.some((session) => session.status === 'running')) refresh()
        }, 5000)
        document.addEventListener('visibilitychange', refresh)
        window.addEventListener('pageshow', refresh)
        window.addEventListener('online', refresh)
        return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', refresh)
            window.removeEventListener('pageshow', refresh)
            window.removeEventListener('online', refresh)
        }
    }, [clearConnectionErrors, loadSession, loadSessions, novelId])

    useEffect(() => {
        const refreshMentions = (event: Event) => {
            const detail = (event as CustomEvent<NovelRefreshRequestedEventDetail>).detail
            if (!novelId || detail?.novelId !== novelId) return
            mentionDataRevisionRef.current += 1
            setMentionDataRevision(mentionDataRevisionRef.current)
            setSnippets(null)
            setMaterials(null)
            setActs(null)
            setChapters(null)
            setOutlines(null)
        }
        window.addEventListener(NOVEL_REFRESH_REQUESTED_EVENT, refreshMentions)
        return () => window.removeEventListener(NOVEL_REFRESH_REQUESTED_EVENT, refreshMentions)
    }, [novelId])

    useEffect(() => {
        if (mention === null) return
        let cancelled = false
        const revision = mentionDataRevisionRef.current
        if (modelOptions === null) {
            void loadModelOptions()
                .then((options) => {
                    if (!cancelled) setModelOptions(options.filter((option) => option.shown))
                })
                .catch(() => {
                    if (!cancelled) setModelOptions([])
                })
        }
        if (snippets === null && novelId) {
            void snippetApi.list(novelId)
                .then((list) => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setSnippets(Array.isArray(list) ? list : [])
                })
                .catch(() => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setSnippets([])
                })
        }
        if (materials === null && novelId) {
            void materialApi.list(novelId)
                .then((list) => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setMaterials(Array.isArray(list) ? list : [])
                })
                .catch(() => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setMaterials([])
                })
        }
        if (acts === null && novelId) {
            void actApi.list(novelId)
                .then((list) => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setActs(Array.isArray(list) ? list : [])
                })
                .catch(() => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setActs([])
                })
        }
        if (chapters === null && novelId) {
            void chapterApi.list(novelId)
                .then((list) => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setChapters(Array.isArray(list) ? list : [])
                })
                .catch(() => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setChapters([])
                })
        }
        if (outlines === null && novelId) {
            void outlineApi.list(novelId)
                .then((list) => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setOutlines(Array.isArray(list) ? list : [])
                })
                .catch(() => {
                    if (!cancelled && revision === mentionDataRevisionRef.current) setOutlines([])
                })
        }
        return () => {
            cancelled = true
        }
    }, [mention, modelOptions, snippets, materials, acts, chapters, outlines, novelId, mentionDataRevision])

    const snippetMentions = useMemo(() => buildSnippetMentionList(snippets ?? []), [snippets])
    const materialMentions = useMemo(() => buildMaterialMentionList(materials ?? []), [materials])
    const actMentions = useMemo(() => buildActMentionList(acts ?? [], chapters ?? []), [acts, chapters])
    const chapterMentions = useMemo(() => buildChapterMentionList(chapters ?? []), [chapters])
    const detailedOutlineMentions = useMemo(
        () => buildDetailedOutlineMentionList(outlines ?? [], chapters ?? [], acts ?? []),
        [outlines, chapters, acts]
    )

    const mentionMatches = useMemo<MentionItem[]>(() => {
        if (mention === null) return []
        const rawQuery = mention.query
        const query = rawQuery.toLocaleLowerCase()
        const isNumericQuery = /^\d+$/.test(rawQuery)
        const target = isNumericQuery ? Number(rawQuery) : NaN

        // A bare number is meant for volume/chapter lookup, so skip the name-matched categories — a
        // model like "gemini-3-1-pro" would otherwise match "@1" and crowd the volumes/chapters out.
        const modelItems: MentionItem[] = isNumericQuery ? [] : modelMentions
            .filter(({ label, model }) => !query || label.toLocaleLowerCase().includes(query) || model.modelId.toLocaleLowerCase().includes(query))
            .map(({ label, model }) => ({ kind: 'model', model, label }))
        const termItems: MentionItem[] = isNumericQuery ? [] : termEntries
            .filter((term) => term.title.trim() && (!query || term.title.toLocaleLowerCase().includes(query)))
            .map((term) => ({ kind: 'term', term }))
        const snippetItems: MentionItem[] = isNumericQuery ? [] : snippetMentions
            .filter((snippet) => !query || snippet.label.toLocaleLowerCase().includes(query))
            .map((snippet) => ({ kind: 'snippet', snippet }))
        // Materials are often named with bare numbers (a chapter number like "1832", a year, …), so —
        // unlike the other name-matched categories — they must still match a numeric query by label.
        const materialItems: MentionItem[] = materialMentions
            .filter((material) => !query || material.label.toLocaleLowerCase().includes(query))
            .map((material) => ({ kind: 'material', material }))
        // Detailed outlines match by the chapter/act number for a numeric query (exact match first),
        // otherwise by label — same behavior as the chapter/volume mentions they mirror.
        const detailedOutlineItems: MentionItem[] = detailedOutlineMentions
            .filter((outline) => {
                if (!query) return true
                if (isNumericQuery) return String(outline.number).startsWith(rawQuery)
                return outline.label.toLocaleLowerCase().includes(query)
            })
            .sort((a, b) => {
                if (!isNumericQuery) return 0
                const aExact = a.number === target ? 0 : 1
                const bExact = b.number === target ? 0 : 1
                return aExact !== bExact ? aExact - bExact : a.number - b.number
            })
            .map((outline) => ({ kind: 'detailedOutline', outline }))

        // Volumes/chapters match by number prefix for a numeric query (with the exact number first),
        // otherwise by title.
        const actItems: MentionItem[] = actMentions
            .filter((act) => {
                if (!query) return true
                if (isNumericQuery) return String(act.actNumber).startsWith(rawQuery)
                return act.title.toLocaleLowerCase().includes(query)
            })
            .sort((a, b) => {
                if (!isNumericQuery) return 0
                const aExact = a.actNumber === target ? 0 : 1
                const bExact = b.actNumber === target ? 0 : 1
                return aExact !== bExact ? aExact - bExact : a.actNumber - b.actNumber
            })
            .map((act) => ({ kind: 'act', act }))
        const chapterItems: MentionItem[] = chapterMentions
            .filter((chapter) => {
                if (!query) return true
                if (isNumericQuery) return String(chapter.number).startsWith(rawQuery)
                return chapter.title.toLocaleLowerCase().includes(query)
            })
            .sort((a, b) => {
                if (!isNumericQuery) return 0
                const aExact = a.number === target ? 0 : 1
                const bExact = b.number === target ? 0 : 1
                return aExact !== bExact ? aExact - bExact : a.number - b.number
            })
            .map((chapter) => ({ kind: 'chapter', chapter }))

        // The manuscript first, models last. With nothing typed yet each kind shows a few, so every
        // kind is in sight; for chapters, volumes and their outlines those are the latest ones.
        const groups = [
            { items: chapterItems, latest: true },
            { items: actItems, latest: true },
            { items: detailedOutlineItems, latest: true },
            { items: termItems, latest: false },
            { items: snippetItems, latest: false },
            { items: materialItems, latest: false },
            { items: modelItems, latest: false },
        ]
        if (query) return groups.flatMap((group) => group.items).slice(0, MENTION_MATCH_LIMIT)
        return groups.flatMap(({ items, latest }) => latest ? items.slice(-MENTION_GROUP_PREVIEW) : items.slice(0, MENTION_GROUP_PREVIEW))
    }, [mention, modelMentions, termEntries, snippetMentions, materialMentions, detailedOutlineMentions, actMentions, chapterMentions])
    const mentionLoading = modelOptions === null
        || (Boolean(novelId) && (snippets === null || materials === null || acts === null || chapters === null || outlines === null))

    useEffect(() => {
        setMentionIndex(0)
    }, [mention?.query])

    const closeMention = () => setMention(null)

    const ensureModelOptions = async (): Promise<ModelOption[]> => {
        if (modelOptions) return modelOptions
        try {
            const shown = (await loadModelOptions()).filter((option) => option.shown)
            setModelOptions(shown)
            return shown
        } catch {
            setModelOptions([])
            return []
        }
    }

    const ensureSkills = async (): Promise<Skill[]> => {
        try {
            const { skills: list } = await skillApi.list()
            setSkills(list)
            return list.filter(
                (skill) => isSkillAvailableInSession(skill, selectedSession?.category ?? 'general')
            )
        } catch {
            setSkills([])
            return []
        }
    }

    const slashMenuOpen = slash !== null && !slashCommandDismissed

    // Refresh skills when opening the menu or switching session categories.
    useEffect(() => {
        if (!slashMenuOpen) return
        let cancelled = false
        setSkills(null)
        void skillApi.list()
            .then(({ skills: list }) => {
                if (cancelled) return
                setSkills(list)
            })
            .catch(() => {
                if (!cancelled) setSkills([])
            })
        return () => {
            cancelled = true
        }
    }, [slashMenuOpen, selectedSession?.category])

    const ensureSnippets = async (): Promise<Snippet[]> => {
        if (snippets) return snippets
        if (!novelId) return []
        const revision = mentionDataRevisionRef.current
        try {
            const list = await snippetApi.list(novelId)
            const next = Array.isArray(list) ? list : []
            if (revision === mentionDataRevisionRef.current) setSnippets(next)
            return next
        } catch {
            if (revision === mentionDataRevisionRef.current) setSnippets([])
            return []
        }
    }

    const ensureMaterials = async (): Promise<MaterialSummary[]> => {
        if (materials) return materials
        if (!novelId) return []
        const revision = mentionDataRevisionRef.current
        try {
            const list = await materialApi.list(novelId)
            const next = Array.isArray(list) ? list : []
            if (revision === mentionDataRevisionRef.current) setMaterials(next)
            return next
        } catch {
            if (revision === mentionDataRevisionRef.current) setMaterials([])
            return []
        }
    }

    const ensureActs = async (): Promise<Act[]> => {
        if (acts) return acts
        if (!novelId) return []
        const revision = mentionDataRevisionRef.current
        try {
            const list = await actApi.list(novelId)
            const next = Array.isArray(list) ? list : []
            if (revision === mentionDataRevisionRef.current) setActs(next)
            return next
        } catch {
            if (revision === mentionDataRevisionRef.current) setActs([])
            return []
        }
    }

    const ensureChapters = async (): Promise<ChapterListItem[]> => {
        if (chapters) return chapters
        if (!novelId) return []
        const revision = mentionDataRevisionRef.current
        try {
            const list = await chapterApi.list(novelId)
            const next = Array.isArray(list) ? list : []
            if (revision === mentionDataRevisionRef.current) setChapters(next)
            return next
        } catch {
            if (revision === mentionDataRevisionRef.current) setChapters([])
            return []
        }
    }

    const ensureOutlines = async (): Promise<OutlineSummary[]> => {
        if (outlines) return outlines
        if (!novelId) return []
        const revision = mentionDataRevisionRef.current
        try {
            const list = await outlineApi.list(novelId)
            const next = Array.isArray(list) ? list : []
            if (revision === mentionDataRevisionRef.current) setOutlines(next)
            return next
        } catch {
            if (revision === mentionDataRevisionRef.current) setOutlines([])
            return []
        }
    }

    const handleComposerChange = (value: string, caret: number) => {
        setMention(detectMentionAtCaret(value, caret))
        setSlash(detectSlashAtCaret(value, caret))
        setSlashCommandDismissed(false)
        if (value.includes('@')) {
            if (modelOptions === null) void ensureModelOptions()
            if (snippets === null) void ensureSnippets()
            if (materials === null) void ensureMaterials()
            if (acts === null) void ensureActs()
            if (chapters === null) void ensureChapters()
            if (outlines === null) void ensureOutlines()
        }
    }

    const insertMentionItem = (item: MentionItem, sessionId: string) => {
        if (mention === null) return
        const name = mentionItemName(item)
        const value = selectedSession?.draftContent ?? draft
        // The textarea shows a clean `@name`. Which item it stands for is recorded now, so the
        // message carries this item even if the name later reads as another one.
        const token = `@${name} `
        const nextValue = `${value.slice(0, mention.start)}${token}${value.slice(mention.start + 1 + mention.query.length)}`
        recordMentionBinding(sessionId, { name, target: mentionItemTarget(item) }, nextValue)
        updateDraft(novelId, sessionId, nextValue)
        setMention(null)
        const caret = mention.start + token.length
        requestAnimationFrame(() => {
            const textarea = composerRef.current
            if (!textarea) return
            textarea.focus()
            textarea.setSelectionRange(caret, caret)
        })
    }

    const confirmMention = async () => {
        const item = mentionMatches[mentionIndex]
        if (!item) return
        const sessionId = selectedSession?.id ?? (await ensureSession())
        if (sessionId) insertMentionItem(item, sessionId)
    }

    const insertSlashSkill = (skill: Skill, sessionId: string) => {
        if (slash === null) return
        const value = selectedSession?.draftContent ?? draft
        const token = `/${skill.name} `
        const tokenEnd = slash.start + 1 + slash.query.length
        const nextValue = `${value.slice(0, slash.start)}${token}${value.slice(tokenEnd)}`
        updateDraft(novelId, sessionId, nextValue)
        setSlash(null)
        const caret = slash.start + token.length
        requestAnimationFrame(() => {
            const textarea = composerRef.current
            if (!textarea) return
            textarea.focus()
            textarea.setSelectionRange(caret, caret)
        })
    }

    const refreshAgentModels = useCallback(() => {
        void agentConnectionApi.listModels()
            .then(setAgentModels)
            .catch((error) => {
                console.error('Failed to load agent models:', error)
            })
    }, [])

    useEffect(() => {
        refreshAgentModels()
    }, [novelId, refreshAgentModels])

    // Settings changed which models exist or are shown: reload the mention list and the picker.
    useEffect(() => {
        const handleModelsChanged = () => {
            setModelOptions(null)
            refreshAgentModels()
        }
        window.addEventListener(MODELS_CHANGED_EVENT, handleModelsChanged)
        return () => window.removeEventListener(MODELS_CHANGED_EVENT, handleModelsChanged)
    }, [refreshAgentModels])

    const draft = selectedSession ? selectedSession.draftContent : unboundDraft
    const running = selectedSession?.status === 'running'
    const questionSessionId = selectedSession?.id
    const questionSessionRunning = selectedSession?.status === 'running'
    useEffect(() => {
        if (!questionSessionId || !questionSessionRunning) return
        let disposed = false
        let timeout: ReturnType<typeof setTimeout>
        const refresh = async () => {
            // The stream delivers questions itself while this page holds it.
            if (!isAgentRunStreaming(questionSessionId)) await refreshUserInputRequests(questionSessionId).catch(() => {})
            if (!disposed) timeout = setTimeout(refresh, 2000)
        }
        void refresh()
        return () => { disposed = true; clearTimeout(timeout) }
    }, [questionSessionId, questionSessionRunning, refreshUserInputRequests])
    const queuedMessages = selectedSession ? queuedMessagesBySession[selectedSession.id] ?? [] : []
    const queueingEnabled = selectedSession ? queueingEnabledBySession[selectedSession.id] ?? true : true
    const queuePaused = selectedSession ? queuePausedBySession[selectedSession.id] ?? false : false
    const queuePauseReason = selectedSession ? queuePauseReasonBySession[selectedSession.id] ?? null : null
    const draftArtifacts = selectedSession?.draftArtifacts ?? []
    const draftIsEmpty = !draft.trim() && !imageCommentPrompt && !markupActive
        && responseAnnotations.length === 0 && draftArtifacts.length === 0

    // Load reference data when a restored draft already contains an `@` mention so its pills remain
    // highlighted without reopening the menu.
    useEffect(() => {
        if (!draft.includes('@')) return
        if (modelOptions === null) void ensureModelOptions()
        if (snippets === null) void ensureSnippets()
        if (materials === null) void ensureMaterials()
        if (acts === null) void ensureActs()
        if (chapters === null) void ensureChapters()
        if (outlines === null) void ensureOutlines()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft, modelOptions, snippets, materials, acts, chapters, outlines, mentionDataRevision])

    // Load skills to highlight slash commands in restored drafts.
    useEffect(() => {
        // An open slash menu owns its refresh request; do not issue a duplicate fetch here.
        if (!draft.includes('/') || skills !== null || slashMenuOpen) return
        void ensureSkills()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draft, skills, slashMenuOpen])

    const mentionTargets = useMemo<ComposerMentionTarget[]>(
        () => [
            ...modelMentions.map(({ label }) => ({ name: label, kind: 'model' as const })),
            ...termEntries
                .map((term) => term.title)
                .filter(Boolean)
                .map((name) => ({ name, kind: 'term' as const })),
            ...snippetMentions.map((snippet) => ({ name: snippet.label, kind: 'snippet' as const })),
            ...materialMentions.map((material) => ({ name: material.label, kind: 'material' as const })),
            ...detailedOutlineMentions.map((outline) => ({ name: outline.label, kind: 'detailedOutline' as const })),
            ...actMentions.map((act) => ({ name: act.label, kind: 'act' as const })),
            ...chapterMentions.map((chapter) => ({ name: chapter.label, kind: 'chapter' as const })),
        ],
        [modelMentions, termEntries, snippetMentions, materialMentions, detailedOutlineMentions, actMentions, chapterMentions]
    )

    const skillTargets = useMemo<ComposerMentionTarget[]>(
        () => availableSkills.map((skill) => ({ name: skill.name, kind: 'skill' as const })),
        [availableSkills]
    )

    const composerSegments = useMemo(
        () => buildComposerSegments(draft, mentionTargets, skillTargets),
        [draft, mentionTargets, skillTargets]
    )

    const timelineMessages = useMemo(() => {
        if (!selectedSession) return []
        const messages = mergeTimelineMessages(
            selectedSession.messages,
            optimisticSteerMessagesBySession[selectedSession.id] ?? []
        )
        if (!selectedSession.continuationPanelId) return messages
        return messages.map(hideContinuationFiles)
    }, [optimisticSteerMessagesBySession, selectedSession])
    const latestImageEditorTurn = useMemo(
        () => activeEditingImage ? (splitMessagesIntoTurns(timelineMessages).at(-1) ?? [])
            .filter((message) => message.role === 'assistant') : [],
        [activeEditingImage, timelineMessages]
    )
    // The edit records and the chapters this conversation's edit lines stand for.
    const manuscriptEditRefsJson = useMemo(() => {
        const ids = new Set<string>()
        const chapterIds = new Set<string>()
        for (const message of timelineMessages) {
            const result = parseManuscriptEditToolMessage(message)
            if (!result) continue
            chapterIds.add(result.chapterId)
            result.editIds.forEach((id) => ids.add(id))
        }
        return JSON.stringify({ ids: [...ids], chapterIds: [...chapterIds] })
    }, [timelineMessages])
    const manuscriptEditStatusKey = `${selectedSession?.id ?? ''}:${manuscriptEditRefsJson}`

    useEffect(() => {
        if (!novelId) return
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<ManuscriptEditsChangedDetail>).detail
            if (detail?.novelId && detail.novelId !== novelId) return
            setManuscriptEditStatusRevision((current) => current + 1)
        }
        window.addEventListener(MANUSCRIPT_EDITS_CHANGED_EVENT, handler as EventListener)
        return () => window.removeEventListener(MANUSCRIPT_EDITS_CHANGED_EVENT, handler as EventListener)
    }, [novelId])

    useEffect(() => {
        let cancelled = false
        const refs = JSON.parse(manuscriptEditRefsJson) as { ids: string[]; chapterIds: string[] }
        if (!novelId || refs.chapterIds.length === 0) {
            setManuscriptEditStatusSnapshot({ key: manuscriptEditStatusKey, statuses: {}, chapters: {}, loading: false, error: null })
            return
        }

        setManuscriptEditStatusSnapshot((current) => ({
            key: manuscriptEditStatusKey,
            statuses: current.key === manuscriptEditStatusKey ? current.statuses : {},
            chapters: current.key === manuscriptEditStatusKey ? current.chapters : {},
            loading: true,
            error: null,
        }))
        void manuscriptEditApi.statuses(novelId, refs.ids, refs.chapterIds)
            .then((response) => {
                if (cancelled) return
                setManuscriptEditStatusSnapshot({
                    key: manuscriptEditStatusKey,
                    statuses: Object.fromEntries(response.statuses.map((entry) => [entry.id, entry.status])),
                    chapters: Object.fromEntries(response.chapters.map((chapter) => [chapter.chapterId, chapter])),
                    loading: false,
                    error: null,
                })
            })
            .catch((error) => {
                if (cancelled) return
                setManuscriptEditStatusSnapshot((current) => ({
                    key: manuscriptEditStatusKey,
                    statuses: current.key === manuscriptEditStatusKey ? current.statuses : {},
                    chapters: current.key === manuscriptEditStatusKey ? current.chapters : {},
                    loading: false,
                    error: error instanceof Error ? error.message : null,
                }))
            })
        return () => {
            cancelled = true
        }
    }, [novelId, manuscriptEditRefsJson, manuscriptEditStatusKey, manuscriptEditStatusRevision])

    const manuscriptEditStatusContextValue = useMemo(() => {
        const current = manuscriptEditStatusSnapshot.key === manuscriptEditStatusKey
        return {
            statuses: current ? manuscriptEditStatusSnapshot.statuses : {},
            chapters: current ? manuscriptEditStatusSnapshot.chapters : {},
            loading: !current || manuscriptEditStatusSnapshot.loading,
            error: current ? manuscriptEditStatusSnapshot.error : null,
        }
    }, [manuscriptEditStatusKey, manuscriptEditStatusSnapshot])
    const latestContextWindow = selectedSession
        ? liveContextWindowBySession[selectedSession.id] ?? getLatestContextWindowFromMessages(selectedSession.messages)
        : null
    const latestPlanUpdateMessage = selectedSession
        ? [...selectedSession.messages].reverse().find(isPinnedPlanUpdateMessage) ?? null
        : null
    const showPlanProgressCard = Boolean(
        latestPlanUpdateMessage
        && latestPlanUpdateMessage.id !== dismissedPlanUpdateId
    )
    // The draft becomes a general session. A chapter category without its own default follows general.
    const sessionCategory = selectedSession?.category ?? 'general'
    const categoryDefaultModel = agentModels ? agentModels.defaultModels[sessionCategory] ?? agentModels.defaultModels.general : null
    // A session without a model shows the new-session default it would get; the picker sets the session's own.
    const pickerValue = selectedSession
        ? { connectionId: selectedSession.connectionId, modelId: selectedSession.modelId, thinkingLevel: selectedSession.reasoningEffort }
        : categoryDefaultModel
    const sessionConnectionId = pickerValue?.connectionId ?? null
    const sessionGroup = agentModels?.groups.find((group) => group.connectionId === sessionConnectionId) ?? null
    const sessionThinkingLevels = sessionGroup?.models.find((model) => model.id === pickerValue?.modelId)?.thinkingLevels ?? []
    // The session thinks at its model's top level, the one the thinking bar lights up for.
    const maxThinking = sessionThinkingLevels.length > 1 && pickerValue?.thinkingLevel === sessionThinkingLevels.at(-1)
    const pendingQuestions = selectedSession ? userInputRequestsBySession[selectedSession.id] : undefined
    const queuedEntries = usePresenceList(queuedMessages, (message) => message.id, selectedSession?.id)
    const questionEntries = usePresenceList(pendingQuestions ?? [], (request) => request.id, selectedSession?.id)
    const planEntries = usePresenceList(showPlanProgressCard && latestPlanUpdateMessage ? [latestPlanUpdateMessage] : [], () => 'plan', selectedSession?.id)
    // What was attached stays in view while its row closes, after a send or the last removal.
    const attachmentEntries = usePresenceList(imageAttachments.items, (item) => item.id, selectedSession?.id)
    const hasAttachments = imageAttachments.items.length > 0
    const shownAttachments = hasAttachments ? imageAttachments.items : attachmentEntries.map((entry) => entry.item)
    const artifactEntries = usePresenceList(draftArtifacts, (artifact) => artifact.fileName, selectedSession?.id)
    const hasDraftArtifacts = draftArtifacts.length > 0
    const shownDraftArtifacts = hasDraftArtifacts ? draftArtifacts : artifactEntries.map((entry) => entry.item)
    const applyStarter = (prompt: string, append = false) => {
        void (async () => {
            const sessionId = await ensureSession()
            if (!sessionId) return
            const current = useEditorAgentStore.getState().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)?.draftContent.trimEnd() ?? ''
            updateDraft(novelId, sessionId, append && current ? `${current}\n${prompt}` : prompt)
            composerRef.current?.focus()
        })()
    }
    const chatGptUsageConnectionId = sessionGroup?.providerType === 'chatgpt' && sessionGroup.ready ? sessionGroup.connectionId : null
    const sessionUsage = chatGptUsageConnectionId ? usageByConnection[chatGptUsageConnectionId] ?? null : null
    const slashOccupiesWholeDraft = Boolean(
        slash
        && !draft.slice(0, slash.start).trim()
        && !draft.slice(slash.start + 1 + slash.query.length).trim()
    )
    const canCompact = selectedSession ? hasModelOutput(selectedSession.messages) : false
    const builtinSlashCommands = useMemo<BuiltinSlashCommandItem[]>(() => {
        const items: BuiltinSlashCommandItem[] = [
            {
                kind: 'builtin',
                name: 'compact',
                title: t('agent.slashCompact.title'),
                description: t('agent.slashCompact.description'),
                disabled: running || !canCompact || !slashOccupiesWholeDraft,
            },
        ]
        return items
    }, [running, canCompact, slashOccupiesWholeDraft, t])
    const slashMatches = useMemo<SlashCommandItem[]>(() => {
        if (!slashMenuOpen || !slash) return []
        const query = slash.query.toLocaleLowerCase()
        const matches = (value: string) => !query || value.toLocaleLowerCase().includes(query)
        const builtins = builtinSlashCommands.filter((item) =>
            matches(`${item.name} ${item.title} ${item.description}`)
        )
        const skillItems: SlashCommandItem[] = availableSkills
            .filter((skill) => matches(`${skill.name} ${skill.description ?? ''}`))
            .map((skill) => ({
                kind: 'skill',
                name: skill.name,
                description: skill.description,
                skill,
                disabled: running && !queueingEnabled,
            }))
        return [...builtins, ...skillItems].slice(0, 12)
    }, [builtinSlashCommands, queueingEnabled, running, availableSkills, slash, slashMenuOpen])

    useEffect(() => {
        const firstEnabled = slashMatches.findIndex((item) => !item.disabled)
        setSlashIndex(firstEnabled >= 0 ? firstEnabled : 0)
    }, [slash?.query, slashMatches])
    const quotaSummary = useMemo(
        () =>
            getAgentRateLimitSummary(
                sessionUsage,
                (key, values) => t(`agent.${key}` as never, values as never)
            ),
        [sessionUsage, t]
    )
    const quotaSummaryText = quotaSummary.join(', ')
    const showQuotaSummary = hasMeaningfulAgentRateLimits(sessionUsage) && quotaSummary.length > 0
    // While a question is pending the run waits on it, so what is typed here answers it.
    const answeringQuestion = running && Boolean(pendingQuestions?.length)
    const stopping = selectedSession ? stoppingSessionIds.has(selectedSession.id) : false
    // A running session always shows stop; send joins it once there is something to send.
    const showSendButton = !running || (!draftIsEmpty && !(markupActive && sendingImageEdit))
    const sendButtonTitle = !running
        ? t('agent.send')
        : answeringQuestion
            ? t('agent.composer.answer')
            : queueingEnabled
                ? t('agent.composer.queue')
                : t('agent.composer.steer')
    const errorKey = selectedSessionId ?? ''
    // A failed run is recorded in the conversation and explained there, with what to do about it.
    // The failure that can still be acted on is the one nothing has followed yet.
    const actionableError = useMemo(() => {
        if (running) return null
        for (let index = timelineMessages.length - 1; index >= 0; index -= 1) {
            const message = timelineMessages[index]
            if (message.kind === 'error') return message
            if (message.role === 'user' || message.role === 'assistant') return null
        }
        return null
    }, [running, timelineMessages])
    const lastUserMessage = useMemo(
        () => selectedSession?.messages.findLast((message) => message.role === 'user') ?? null,
        [selectedSession?.messages]
    )
    // The stored error is shown above the message box only when the conversation holds no record
    // of it (a failed compaction, for one).
    const lastError = selectedSession?.lastError
        && actionableError?.content !== selectedSession.lastError
        && dismissedLastErrors[selectedSession.id] !== selectedSession.lastError
        ? selectedSession.lastError
        : null
    const runNotice = runErrors[errorKey] ?? null
    const shownNotice = runNotice ?? (lastError ? { message: lastError, run: true } : null)
    // Whether a message can go out at all. Asked only while idle: a running turn takes answers,
    // additions and queued messages whatever the picker shows.
    const sendBlocked = running || !agentModels
        ? null
        : !pickerValue?.connectionId
            ? 'noModel' as const
            : sessionGroup && !sessionGroup.ready
                ? 'notReady' as const
                : null
    const anyModelUsable = agentModels ? agentModels.groups.some((group) => group.ready && group.models.length > 0) : true
    const tErrors = useTranslations('editor.agent.errors')
    const describeError = (detail: string) => {
        // A queued message held back because the manuscript could not be saved first.
        if (detail === MANUSCRIPT_NOT_SAVED_MESSAGE) return t('agent.queue.manuscriptNotSaved')
        const code = classifyAgentError(detail)
        return code === 'unknown' ? detail : tErrors(`${code}.title`)
    }
    // The queue stops either because its first message would not go out, or because the run that
    // message started failed. The second is already explained in the conversation.
    const queueRunFailed = Boolean(queuePauseReason) && actionableError?.content === queuePauseReason
    const retryNotice = selectedSession ? retryBySession[selectedSession.id] ?? null : null
    const waitingOnAuthor = Boolean(pendingQuestions?.length)
    const turnLive = useMemo<AgentTurnLive>(
        () => ({ waiting: waitingOnAuthor, petSprite, maxThinking, retry: retryNotice }),
        [maxThinking, petSprite, retryNotice, waitingOnAuthor]
    )
    const headerStatus = !selectedSession
        ? null
        : stopping
            ? 'stopping' as const
            : running
                ? (waitingOnAuthor ? 'awaiting' as const : 'running' as const)
                : selectedSession.status === 'error' ? 'error' as const : null
    const dismissError = () => {
        setRunError(null, errorKey)
        if (selectedSession?.lastError) {
            const { id, lastError: dismissed } = selectedSession
            setDismissedLastErrors((current) => ({ ...current, [id]: dismissed }))
        }
    }

    // ChatGPT usage: read when the panel shows a ChatGPT model, and again (uncached) after each run.
    useEffect(() => {
        if (!chatGptUsageConnectionId) return
        void loadConnectionUsage(chatGptUsageConnectionId).catch((error) => {
            console.error('Failed to load ChatGPT usage:', error)
        })
    }, [chatGptUsageConnectionId, loadConnectionUsage])

    useEffect(() => {
        const wasRunning = previousRunningRef.current
        previousRunningRef.current = running
        if (!wasRunning || running || !chatGptUsageConnectionId) return
        void loadConnectionUsage(chatGptUsageConnectionId, { fresh: true }).catch((error) => {
            console.error('Failed to refresh ChatGPT usage:', error)
        })
    }, [chatGptUsageConnectionId, running, loadConnectionUsage])

    // The view follows new content only while the author is at the bottom. Once they scroll up
    // to read, it stays where they put it, and a button offers the way back.
    const followRef = useRef(true)
    const lastScrollTopRef = useRef(0)
    const timelineHeightRef = useRef(0)
    const [timelinePosition, setTimelinePosition] = useState<'latest' | 'away' | 'unseen'>('latest')
    const scrollToLatest = (smooth: boolean) => {
        const root = scrollRef.current
        if (!root) return
        followRef.current = true
        root.scrollTo({ top: root.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    }
    const handleTimelineScroll = () => {
        const root = scrollRef.current
        if (!root) return
        const distance = root.scrollHeight - root.scrollTop - root.clientHeight
        if (distance <= 4) followRef.current = true
        else if (root.scrollTop < lastScrollTopRef.current - 1) followRef.current = false
        lastScrollTopRef.current = root.scrollTop
        setTimelinePosition((current) => distance <= TIMELINE_AWAY_DISTANCE ? 'latest' : current === 'unseen' ? 'unseen' : 'away')
    }
    const handleTimelineResize = useEffectEvent(() => {
        const root = scrollRef.current
        const content = timelineContentRef.current
        if (!root || !content) return
        const grew = content.offsetHeight > timelineHeightRef.current
        timelineHeightRef.current = content.offsetHeight
        if (followRef.current) {
            root.scrollTop = root.scrollHeight
            setTimelinePosition('latest')
            return
        }
        const distance = root.scrollHeight - root.scrollTop - root.clientHeight
        setTimelinePosition((current) => distance <= TIMELINE_AWAY_DISTANCE ? 'latest' : (grew && running) || current === 'unseen' ? 'unseen' : 'away')
    })
    // The timeline is mounted afresh for each conversation, so the observer follows the element.
    const [timelineRoot, setTimelineRoot] = useState<HTMLDivElement | null>(null)
    const attachTimelineRoot = useCallback((element: HTMLDivElement | null) => {
        scrollRef.current = element
        setTimelineRoot(element)
    }, [])
    useEffect(() => {
        const content = timelineContentRef.current
        if (!timelineRoot || !content) return
        const observer = new ResizeObserver(() => handleTimelineResize())
        observer.observe(timelineRoot)
        observer.observe(content)
        return () => observer.disconnect()
    }, [timelineRoot])
    // Opening a conversation, and sending into it, both bring the latest message into view.
    const lastOwnMessageId = timelineMessages.findLast((message) => message.role === 'user' || message.kind === 'steer')?.id
    useEffect(() => {
        const root = scrollRef.current
        if (!root) return
        followRef.current = true
        root.scrollTop = root.scrollHeight
    }, [selectedSession?.id, historyLoaded, lastOwnMessageId])

    // A fresh session (or the empty one already there). Text typed with none selected goes with it.
    const startSession = async () => {
        const sessionId = await createSession(novelId, { draft: () => unboundDraftRef.current })
        if (sessionId) setUnbound('')
        return sessionId
    }

    const ensureSession = async () => {
        if (selectedSession) {
            selectedSessionIdRef.current = selectedSession.id
            return selectedSession.id
        }
        const sessionId = await startSession()
        if (sessionId) {
            selectedSessionIdRef.current = sessionId
            selectSession(novelId, sessionId)
        }
        return sessionId
    }

    // The message box's text changed: typed, or put there from another tab.
    const changeComposerText = (value: string, caret: number) => {
        handleComposerChange(value, caret)
        if (!selectedSession) {
            // Keep the text here; the session being created picks it up as it is then.
            setUnbound(value)
            void ensureSession().then(
                () => setRunError(null, ''),
                (error) => setRunError(error instanceof Error ? error.message : String(error), '')
            )
            return
        }
        updateDraft(novelId, selectedSession.id, value)
    }

    // Text sent here from another tab (a quote from a material) while this panel was not mounted.
    // It waits for the sessions, so it lands in the session the box will show.
    const composerInsert = useInfoPanelStore((state) => state.agentComposerInsert)
    const sessionsLoaded = useEditorAgentStore((state) => state.sessionsByNovel[novelKey]?.loaded ?? false)
    const takeComposerInsert = useEffectEvent((text: string) => {
        const value = appendToComposerDraft(draft, text)
        changeComposerText(value, value.length)
        requestAnimationFrame(() => {
            const textarea = composerRef.current
            if (!textarea) return
            textarea.focus()
            textarea.setSelectionRange(value.length, value.length)
        })
    })
    useEffect(() => {
        if (!composerInsert || !novelId || composerInsert.novelId !== novelId || !sessionsLoaded) return
        useInfoPanelStore.getState().clearAgentComposerInsert()
        takeComposerInsert(composerInsert.text)
    }, [composerInsert, novelId, sessionsLoaded])

    // A failure's text for the notice above the message box. A message held back because the
    // manuscript could not be saved first is explained; anything else shows as it is.
    const failureText = (error: unknown) => error instanceof ManuscriptNotSavedError
        ? t('agent.manuscriptNotSaved')
        : error instanceof Error ? error.message : String(error)

    const sendContent = async (
        content: string,
        sessionId?: string | null,
        skillIds?: string[],
        attachments?: string[],
        artifactFiles?: string[],
        responseAnnotations?: AgentResponseAnnotation[]
    ) => {
        if ((!content.trim() && !responseAnnotations?.length && !artifactFiles?.length) || running) return { accepted: false, error: null }
        setRunError(null, sessionId)
        const targetSessionId = sessionId ?? await ensureSession()
        if (!targetSessionId) return { accepted: false, error: null }
        try {
            await sendMessage(novelId, targetSessionId, content.trim(), {
                skillIds,
                attachments,
                artifactFiles,
                responseAnnotations,
            })
            return { accepted: true, error: null }
        } catch (error) {
            // Nothing went out, and the message is still in the box.
            if (error instanceof ManuscriptNotSavedError) {
                setRunError(failureText(error), targetSessionId)
                return { accepted: false, error: error.message }
            }
            const detail = error instanceof Error ? error.message : String(error)
            // A failure the server recorded is already in the conversation, with what to do about it.
            const recorded = useEditorAgentStore.getState().sessionsByNovel[novelKey]?.sessions
                .find((session) => session.id === targetSessionId)?.messages.findLast((message) => message.kind === 'error')?.content === detail
            if (!recorded) setRunError(detail, targetSessionId, true)
            return { accepted: error instanceof AgentSendError && error.accepted, error: detail }
        }
    }

    const enqueueQueuedMessage = (
        sessionId: string,
        content: string,
        attachments: string[],
        responseAnnotations: AgentResponseAnnotation[],
        artifactFiles: string[] = []
    ) => {
        setQueuedMessages(sessionId, (current) => [
            ...current,
            createQueuedAgentMessage(content, attachments, responseAnnotations, artifactFiles),
        ])
    }

    const updateQueuedMessage = (sessionId: string, messageId: string, content: string) => {
        setQueuedMessages(sessionId, (current) =>
            current.map((message) =>
                message.id === messageId
                    ? { ...message, content }
                    : message
            )
        )
    }

    const removeQueuedMessage = (sessionId: string, messageId: string) => {
        setQueuedMessages(sessionId, (current) => current.filter((message) => message.id !== messageId))
    }

    const toggleQueueing = async (sessionId: string, enabled: boolean) => {
        setRunError(null, sessionId)
        if (enabled) {
            setQueueingEnabled(sessionId, true)
            return
        }

        const currentQueue = queuedMessagesBySession[sessionId] ?? []
        if (currentQueue.length === 0) {
            setQueueingEnabled(sessionId, false)
            return
        }

        const merged = mergeQueuedAgentMessages(currentQueue)
        setQueuePaused(sessionId, true)
        setQueuedMessages(sessionId, () => [])
        setQueueingEnabled(sessionId, false)

        try {
            if (running) {
                await steerContent(merged.content, sessionId, merged.attachments, merged.responseAnnotations, merged.artifactFiles)
            } else if (merged.content || merged.responseAnnotations.length > 0 || merged.artifactFiles.length > 0) {
                const result = await sendContent(
                    merged.content,
                    sessionId,
                    undefined,
                    merged.attachments,
                    merged.artifactFiles,
                    merged.responseAnnotations
                )
                if (!result.accepted) {
                    setQueuedMessages(sessionId, (current) => [...currentQueue, ...current])
                    setQueueingEnabled(sessionId, true)
                    return
                }
                if (result.error) return
            }
            setQueuePaused(sessionId, false)
        } catch (error) {
            setQueuedMessages(sessionId, (current) => [...currentQueue, ...current])
            setQueueingEnabled(sessionId, true)
            setRunError(failureText(error), sessionId)
        }
    }

    const steerContent = async (
        content: string,
        sessionId?: string | null,
        attachments: string[] = [],
        responseAnnotations: AgentResponseAnnotation[] = [],
        artifactFiles: string[] = []
    ) => {
        const normalizedContent = flattenSkillCommandsForSteer(content).trim()
        if (!normalizedContent && responseAnnotations.length === 0 && artifactFiles.length === 0) return
        setRunError(null, sessionId)
        const targetSessionId = sessionId ?? await ensureSession()
        if (!targetSessionId) return
        const optimisticMessage = createOptimisticSteerMessage(normalizedContent, attachments, responseAnnotations, artifactFiles)
        setOptimisticSteerMessages(targetSessionId, (current) => [...current, optimisticMessage])

        try {
            const linked = useEditorAgentStore.getState().sessionsByNovel[novelId ?? '']?.sessions.find((session) => session.id === targetSessionId)
            await requestManuscriptFlush()
            await flushContinuationPanel(linked?.continuationPanelId)
            await agentSessionApi.steerMessage(targetSessionId, normalizedContent, attachments, responseAnnotations, artifactFiles)
            updateDraft(novelId, targetSessionId, '')
        } catch (error) {
            setOptimisticSteerMessages(targetSessionId, (current) =>
                current.filter((message) => message.id !== optimisticMessage.id)
            )
            setRunError(failureText(error), targetSessionId)
            throw error
        }
    }

    /**
     * Add to the running turn. If the run will not take it (it ended meanwhile, or the server
     * cannot be reached), the message is queued with everything attached, so nothing typed or
     * attached is lost. If the manuscript could not be saved first, it is neither added nor
     * queued: the box keeps it, under the notice that says why. Returns whether the run took it.
     */
    const steerOrQueue = async (
        content: string,
        sessionId: string,
        attachments: string[],
        responseAnnotations: AgentResponseAnnotation[],
        artifactFiles: string[]
    ) => {
        let steered = true
        try {
            await steerContent(content, sessionId, attachments, responseAnnotations, artifactFiles)
        } catch (error) {
            if (error instanceof ManuscriptNotSavedError) return false
            steered = false
            enqueueQueuedMessage(sessionId, content, attachments, responseAnnotations, artifactFiles)
            setRunError(null, sessionId)
            updateDraft(novelId, sessionId, '')
        }
        // Only now is it safe to clear what the message carried.
        imageAttachments.clear()
        clearResponseAnnotations(sessionId)
        clearMentionBindings(sessionId)
        const current = useEditorAgentStore.getState().sessionsByNovel[novelKey]?.sessions.find((session) => session.id === sessionId)
        updateDraftArtifacts(novelId, sessionId, (current?.draftArtifacts ?? []).filter((artifact) => !artifactFiles.includes(artifact.fileName)))
        return steered
    }

    const stopTurn = async (sessionId?: string | null) => {
        const targetSessionId = sessionId ?? selectedSession?.id
        const stopping = stoppingSessionIdsRef.current
        if (!targetSessionId || stopping.has(targetSessionId)) return
        stopping.add(targetSessionId)
        setStoppingSessionIds(new Set(stopping))
        setRunError(null, targetSessionId)

        try {
            await stop(novelId, targetSessionId)
        } catch (error) {
            setRunError(error instanceof Error ? error.message : String(error), targetSessionId)
        } finally {
            stopping.delete(targetSessionId)
            setStoppingSessionIds(new Set(stopping))
        }
    }

    const runCompaction = () => {
        const sessionId = selectedSession?.id
        if (!sessionId || running) return
        setSlash(null)
        setSlashCommandDismissed(false)
        setRunError(null, sessionId)
        // The store action clears the draft and flips to the running (stop) state optimistically.
        void compact(novelId, sessionId).catch((error) => {
            setRunError(error instanceof Error ? error.message : String(error), sessionId)
        })
    }

    const activateSlashItem = (item: SlashCommandItem) => {
        if (!slash || item.disabled) return
        if (item.kind === 'builtin') {
            runCompaction()
            return
        }

        void (async () => {
            const sessionId = selectedSession?.id ?? await ensureSession()
            if (sessionId) insertSlashSkill(item.skill, sessionId)
        })().catch((error) => {
            setRunError(error instanceof Error ? error.message : String(error))
        })
    }

    const confirmSlash = () => {
        const item = slashMatches[slashIndex]
        if (item) activateSlashItem(item)
    }

    const moveSlashSelection = (direction: 1 | -1) => {
        if (slashMatches.length === 0) return
        setSlashIndex((current) => {
            for (let offset = 1; offset <= slashMatches.length; offset += 1) {
                const candidate = (current + direction * offset + slashMatches.length) % slashMatches.length
                if (!slashMatches[candidate]?.disabled) return candidate
            }
            return current
        })
    }

    const submit = () => {
        const exactBuiltin = slash && slash.query
            ? builtinSlashCommands.find((item) => item.name === slash.query.toLocaleLowerCase() && !item.disabled)
            : null
        if (exactBuiltin && !markupActive) {
            activateSlashItem(exactBuiltin)
            return
        }
        if (draftIsEmpty || imageAttachments.uploading || artifactUploading || preparingEditingImage || savingImageComment || (markupActive && sendingImageEditRef.current)) return
        const markupEditor = markupActive ? imageEditorRef.current : null
        if (markupActive && (running || !markupEditor)) return
        if (markupEditor) {
            sendingImageEditRef.current = true
            setSendingImageEdit(true)
            setRunError(null)
        }

        void (async () => {
            const targetSessionId = selectedSession?.id ?? await ensureSession()
            if (!targetSessionId) return

            // What the author picked from the `@` menu already has its id. The lists are only
            // needed for a name typed by hand.
            const boundText = applyMentionBindings(draft, getMentionBindings(targetSessionId))
            const hasMention = /(^|\s)@/.test(boundText)
            const hasSkillCommand = draft.includes('/')
            const [models, skillList, snippetList, materialList, actList, chapterList, outlineList] = await Promise.all([
                hasMention ? ensureModelOptions() : [],
                hasSkillCommand ? ensureSkills() : [],
                hasMention ? ensureSnippets() : [],
                hasMention ? ensureMaterials() : [],
                hasMention ? ensureActs() : [],
                hasMention ? ensureChapters() : [],
                hasMention ? ensureOutlines() : [],
            ])
            const expandedModels = expandModelMentions(boundText, models.map((model) => ({ model, label: modelLabel(model) })))
            const { text: expandedSkills, skillIds } = expandSkillCommands(expandedModels, skillList)
            const expandedTerms = expandTermMentions(expandedSkills, hasMention ? termEntries : [])
            const expandedSnippets = expandSnippetMentions(expandedTerms, hasMention ? buildSnippetMentionList(snippetList) : [])
            const expandedMaterials = expandMaterialMentions(expandedSnippets, hasMention ? buildMaterialMentionList(materialList) : [])
            // 细纲 must expand before volumes/chapters: its label is a superstring of the chapter label,
            // so doing it first stops the chapter/volume passes from clipping "第 5 章 标题 细纲".
            const expandedOutlines = expandDetailedOutlineMentions(expandedMaterials, hasMention ? buildDetailedOutlineMentionList(outlineList, chapterList, actList) : [])
            const expandedActs = expandActMentions(expandedOutlines, hasMention ? buildActMentionList(actList, chapterList) : [])
            const expandedText = expandChapterMentions(expandedActs, hasMention ? buildChapterMentionList(chapterList) : [])
            const content = markupEditor ? expandedText.trim() : [expandedText.trim(), imageCommentPrompt].filter(Boolean).join('\n\n')
            const annotations = responseAnnotationsBySession[targetSessionId] ?? []
            if (!content && !markupEditor && annotations.length === 0 && draftArtifacts.length === 0) return
            if (markupEditor) {
                const blob = await markupEditor.exportMarkup()
                const { url } = await uploadApi.image(new File([blob], 'markup.png', { type: 'image/png' }))
                const finish = () => {
                    const current = useEditorAgentStore.getState().sessionsByNovel[novelId?.trim() || '__default__']?.sessions.find((session) => session.id === targetSessionId)
                    // The box was kept during the run; it is cleared only if it still holds what was sent.
                    if (current?.draftContent === draft) {
                        updateDraft(novelId, targetSessionId, '')
                        clearMentionBindings(targetSessionId)
                    }
                    markupEditor.finishMarkup()
                }
                try {
                    await sendMessage(novelId, targetSessionId, content, { attachments: [url], skillIds, preserveComposer: true })
                    finish()
                } catch (error) {
                    if (error instanceof AgentSendError && error.accepted) finish()
                    throw error
                }
                return
            }
            const attachments = imageAttachments.readyUrls
            const artifactFiles = draftArtifacts.map((artifact) => artifact.fileName)

            if (running) {
                // The run is waiting on its question, so a queued or steered message would wait with it.
                const question = useEditorAgentStore.getState().userInputRequestsBySession[targetSessionId]?.[0]
                const plainText = attachments.length === 0 && artifactFiles.length === 0 && annotations.length === 0 && skillIds.length === 0
                if (question && plainText && content) {
                    const answered = await answerUserInput(targetSessionId, question.id, { answers: {}, reply: content }).then(() => true, () => false)
                    if (answered) {
                        const current = useEditorAgentStore.getState().sessionsByNovel[novelId?.trim() || '__default__']?.sessions.find((session) => session.id === targetSessionId)
                        if (current?.draftContent === draft) updateDraft(novelId, targetSessionId, '')
                        clearMentionBindings(targetSessionId)
                        return
                    }
                    // The question was settled elsewhere meanwhile: send this the usual way.
                    await refreshUserInputRequests(targetSessionId).catch(() => {})
                } else if (question) {
                    // Attachments cannot ride on an answer: steer them in, then let the run move on to read them.
                    const steered = await steerOrQueue(content, targetSessionId, attachments, annotations, artifactFiles)
                    if (steered) await answerUserInput(targetSessionId, question.id, { answers: {} }).catch(() => {})
                    return
                }
                if (queueingEnabled) {
                    // This becomes a normal turn after the active one finishes, so retain the
                    // structured token for the messages route to resolve into a skill input item.
                    enqueueQueuedMessage(targetSessionId, content, attachments, annotations, artifactFiles)
                    updateDraftArtifacts(novelId, targetSessionId, [])
                    imageAttachments.clear()
                    clearResponseAnnotations(targetSessionId)
                    clearMentionBindings(targetSessionId)
                    updateDraft(novelId, targetSessionId, '')
                    return
                }

                await steerOrQueue(content, targetSessionId, attachments, annotations, artifactFiles)
                return
            }

            if (sendBlocked) return
            clearResponseAnnotations(targetSessionId)
            // The picks go with the message now: the send only returns when the run ends, and by
            // then the box may hold the next message with picks of its own.
            const sentBindings = getMentionBindings(targetSessionId)
            clearMentionBindings(targetSessionId)
            const result = await sendContent(
                content,
                targetSessionId,
                skillIds,
                attachments,
                artifactFiles,
                annotations
            )
            // A refused message is back in the box, so its picks and annotations come back with it.
            if (!result.accepted && sentBindings.length > 0) {
                setMentionBindings(targetSessionId, [...sentBindings, ...getMentionBindings(targetSessionId)])
            }
            if (!result.accepted && annotations.length > 0) {
                setResponseAnnotationsBySession((current) => ({
                    ...current,
                    [targetSessionId]: [...annotations, ...(current[targetSessionId] ?? [])],
                }))
            }
        })().catch((error) => {
            setRunError(failureText(error))
        }).finally(() => {
            if (markupEditor) {
                sendingImageEditRef.current = false
                setSendingImageEdit(false)
            }
        })
    }

    /**
     * Run the failed turn again. Its message is not sent a second time: the run goes on from where
     * it stopped, or, when the message never reached the agent, the server sends it as it was.
     */
    const retryLastTurn = () => {
        if (!selectedSession || running) return
        const sessionId = selectedSession.id
        setRunError(null, sessionId)
        void retryTurn(novelId, sessionId).catch((error) => {
            const detail = error instanceof Error ? error.message : String(error)
            // A failure the server recorded is already in the conversation, with what to do about it.
            const recorded = useEditorAgentStore.getState().sessionsByNovel[novelKey]?.sessions
                .find((session) => session.id === sessionId)?.messages.findLast((message) => message.kind === 'error')?.content === detail
            if (!recorded) setRunError(failureText(error), sessionId)
        })
    }

    /** Put the failed turn's text back in the message box, still pointing at what it mentioned. */
    const editLastTurn = () => {
        if (!selectedSession || !lastUserMessage) return
        const { text, bindings } = composerTextFromMessage(lastUserMessage.content)
        setMentionBindings(selectedSession.id, bindings)
        updateDraft(novelId, selectedSession.id, text)
        requestAnimationFrame(() => {
            const textarea = composerRef.current
            if (!textarea) return
            textarea.focus()
            textarea.setSelectionRange(text.length, text.length)
        })
    }

    // What each failure can offer. A notice above the message box is about a message that did
    // not go out and is back in the box, so its retry sends the box; it has nothing to edit.
    const commonErrorHandlers: AgentErrorHandlers = {
        model: () => setModelPickerOpen(true),
        connections: () => setConnectionSettingsOpen(true),
        compact: canCompact ? () => runCompaction() : undefined,
        newSession: () => void startSession().catch((error) => setRunError(error instanceof Error ? error.message : String(error))),
        refresh: selectedSession ? () => void loadSession(novelId, selectedSession.id, { force: true }) : undefined,
    }
    const timelineErrorActions = {
        actionableId: actionableError?.id ?? null,
        handlers: { ...commonErrorHandlers, retry: lastUserMessage ? retryLastTurn : undefined, edit: lastUserMessage ? editLastTurn : undefined },
    }
    const noticeHandlers: AgentErrorHandlers = { ...commonErrorHandlers, retry: runNotice?.run && !draftIsEmpty ? () => submit() : undefined }

    const startRenaming = () => {
        if (!selectedSession) return
        setTitleDraft({ sessionId: selectedSession.id, value: selectedSession.messageCount > 0 || selectedSession.title ? sessionTitle : '' })
    }

    const submitTitle = () => {
        if (!titleDraft) return
        const { sessionId, value } = titleDraft
        const title = value.trim()
        setTitleDraft(null)
        if (!title || title === sessionTitle) return
        void renameSession(novelId, sessionId, title).catch((error) => {
            setRunError(error instanceof Error ? error.message : String(error), sessionId)
        })
    }

    const sendImageEdit = async (prompt: string, mask?: Blob) => {
        if (!selectedSessionId || !activeEditingImage || running || preparingEditingImage || sendingImageEditRef.current) return false
        sendingImageEditRef.current = true
        setSendingImageEdit(true)
        setRunError(null)
        try {
            const url = await resolveEditingImageUrl(activeEditingImage)
            const maskUrl = mask ? (await uploadApi.image(new File([mask], 'removal-mask.png', { type: 'image/png' }))).url : null
            await sendMessage(novelId, selectedSessionId, prompt, {
                attachments: maskUrl ? [url, maskUrl] : [url],
                preserveComposer: true,
            })
            return true
        } catch (error) {
            setRunError(failureText(error))
            return false
        } finally {
            sendingImageEditRef.current = false
            setSendingImageEdit(false)
        }
    }

    useEffect(() => {
        if (!selectedSession?.id) return

        const committedSteerContents = new Set(
            selectedSession.messages
                .filter((message) => message.role === 'event' && message.kind === 'steer')
                .map((message) => message.content)
        )
        if (committedSteerContents.size === 0) return

        setOptimisticSteerMessages(selectedSession.id, (current) =>
            current.filter((message) => !committedSteerContents.has(message.content))
        )
    }, [selectedSession, setOptimisticSteerMessages])

    const selectSessionModel = (choice: AgentModelChoice) => {
        void (async () => {
            const sessionId = selectedSession?.id ?? await ensureSession()
            if (!sessionId) return
            await updateModelSettings(novelId, sessionId, {
                connectionId: choice.connectionId,
                modelId: choice.modelId,
                reasoningEffort: choice.thinkingLevel,
            })
        })().catch((error) => {
            setRunError(error instanceof Error ? error.message : String(error))
        })
    }

    const setDefaultModel = (choice: AgentModelChoice) => {
        void agentConnectionApi.setDefaultModel(sessionCategory, choice)
            .then(({ defaultModels }) => setAgentModels((current) => current ? { ...current, defaultModels } : current))
            .catch((error) => {
                setRunError(error instanceof Error ? error.message : String(error))
            })
    }

    return (
        <AgentNovelIdContext.Provider value={novelId}>
        <AgentSessionIdContext.Provider value={selectedSession?.id ?? null}>
        <AgentResponseAnnotationsProvider key={contentScope.key} annotations={responseAnnotations} onChange={updateResponseAnnotations}>
        <AgentNavContext.Provider value={onNavigateToWrite}>
        <ManuscriptEditStatusContext.Provider value={manuscriptEditStatusContextValue}>
        <ImageViewerExtraActionsProvider render={(src) => <TermGalleryImportButton novelId={novelId} src={src} />}>
        <AgentImageEditContext.Provider value={openImageEditor}>
        <AgentImageCatalogContext.Provider value={registerGeneratedImages}>
        <div ref={panelRef} className="flex h-full min-h-0 flex-col bg-background">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                    {activeEditingImage ? <ImageIcon className="h-4 w-4 shrink-0 text-primary" /> : <Bot className="h-4 w-4 shrink-0 text-primary" />}
                    {selectedSession && titleDraft?.sessionId === selectedSession.id ? (
                        <input
                            value={titleDraft.value}
                            autoFocus
                            maxLength={120}
                            aria-label={t('agent.renameSession')}
                            placeholder={t('agent.untitled')}
                            className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm font-medium outline-none focus-visible:border-ss-accent-border focus-visible:ring-2 focus-visible:ring-ss-accent/15"
                            onFocus={(event) => event.target.select()}
                            onChange={(event) => setTitleDraft({ sessionId: selectedSession.id, value: event.target.value })}
                            onBlur={(event) => {
                                // Enter and Escape close the field themselves; leaving it saves.
                                if (!event.currentTarget.dataset.closed) submitTitle()
                            }}
                            onKeyDown={(event) => {
                                if (isKeyboardEventComposing(event)) return
                                if (event.key === 'Enter') {
                                    event.preventDefault()
                                    event.currentTarget.dataset.closed = 'true'
                                    submitTitle()
                                } else if (event.key === 'Escape') {
                                    event.preventDefault()
                                    event.stopPropagation()
                                    event.currentTarget.dataset.closed = 'true'
                                    setTitleDraft(null)
                                }
                            }}
                        />
                    ) : selectedSession && !activeEditingImage ? (
                        <button
                            type="button"
                            className="-mx-1 min-w-0 truncate rounded px-1 text-left text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
                            title={`${sessionTitle} · ${t('agent.renameHint')}`}
                            onClick={startRenaming}
                        >
                            {sessionTitle}
                        </button>
                    ) : (
                        <span className="truncate text-sm font-medium" title={sessionTitle}>{sessionTitle}</span>
                    )}
                    {headerStatus && !activeEditingImage && <AgentStatusChip status={headerStatus} />}
                    {activeEditingImage && (
                        <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            className="shrink-0"
                            autoFocus
                            disabled={markupActive && sendingImageEdit}
                            onClick={() => imageEditorRef.current?.requestLeave(closeImageEditor)}
                            title={t('agent.imageEditor.close')}
                            aria-label={t('agent.imageEditor.close')}
                        >
                            <X className="h-4 w-4" />
                        </Button>
                    )}
                </div>
                {activeEditingImage ? (
                    <div ref={setImageEditorToolbar} className="shrink-0" />
                ) : (
                    <div className="flex shrink-0 items-center gap-1">
                        <AgentSessionSwitcher novelId={novelId} />
                        {selectedSession?.continuationPanelId && (
                            <Button type="button" size="sm" variant="ghost" className="gap-1.5" onClick={openContinuationPanel} title={t('continuation.attachment')}>
                                <ArrowUpRight className="h-4 w-4" />
                                {t('continuation.attachment')}
                            </Button>
                        )}
                        <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => void startSession().catch((error) => setRunError(error instanceof Error ? error.message : String(error)))}
                            title={t('agent.newSession')}
                            aria-label={t('agent.newSession')}
                        >
                            <Plus className="h-4 w-4" />
                        </Button>
                    </div>
                )}
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col">
            {activeEditingImage && <AgentImageEditorCanvas
                key={activeEditingImage.sessionId}
                ref={imageEditorRef}
                onMarkupChange={setMarkupActive}
                image={activeEditingImage}
                images={generatedImages}
                toolbar={imageEditorToolbar}
                layout={imageEditorLayout}
                onLayoutChange={changeImageEditorLayout}
                comments={activeImageComments}
                commentCount={imageCommentCount}
                onSaveComment={saveImageComment}
                onSendComments={submit}
                selectedImageIds={[
                    ...imageItems.filter((item) => item.id.startsWith(EDITING_IMAGE_ATTACHMENT_PREFIX)).map((item) => item.id.slice(EDITING_IMAGE_ATTACHMENT_PREFIX.length)),
                    ...pendingImageSelections.filter((item) => item.sessionId === selectedSessionId).map((item) => item.imageId),
                ]}
                onSelect={(image, mode) => void selectEditingImage(image, mode)}
                onRemoveBackground={() => void sendImageEdit(REMOVE_IMAGE_BACKGROUND_PROMPT)}
                onResize={(ratio) => void sendImageEdit(`Make the aspect ratio ${ratio}`)}
                onRemoveArea={(mask) => sendImageEdit(REMOVE_IMAGE_AREA_PROMPT, mask)}
                busy={running || sendingImageEdit || preparingEditingImage || savingImageComment || imageAttachments.uploading}
            />}
            <div
                ref={attachTimelineRoot}
                className={cn('min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain', activeEditingImage && 'invisible pointer-events-none')}
                inert={activeEditingImage ? true : undefined}
                aria-hidden={activeEditingImage ? true : undefined}
                onScroll={handleTimelineScroll}
                onWheel={() => {
                    if (selectedSession) markSessionRead(novelId, selectedSession.id)
                }}
            >
                <div ref={timelineContentRef} className="flex min-h-full w-full min-w-0 flex-col px-4 py-4">
                    {selectedSession && !historyLoaded && timelineMessages.length === 0 ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground" role="status">
                            {historyError ? <>
                                <span>{historyError}</span>
                                <Button variant="outline" size="sm" onClick={() => void loadSession(novelId, selectedSession.id)}>{tCommon('retry')}</Button>
                            </> : <><Loader2 className="h-5 w-5 animate-spin" /><span>{tCommon('loading')}</span></>}
                        </div>
                    ) : !selectedSession || timelineMessages.length === 0 ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-2 text-center">
                            <div className="agent-halo relative flex h-14 w-14 items-center justify-center rounded-full border border-ss-accent-border bg-ss-accent-soft text-ss-accent-text">
                                <Sparkles className="h-6 w-6" />
                            </div>
                            <div className="text-sm font-medium text-foreground">{t('agent.startTitle')}</div>
                            {sendBlocked ? (
                                // Nothing can be sent yet: say what is missing and where to fix it.
                                <div className="flex max-w-xs flex-col items-center gap-3" data-agent-no-model>
                                    <div className="text-[13px] leading-5 text-muted-foreground">
                                        <div className="font-medium text-amber-700 dark:text-amber-400">{anyModelUsable ? t(`agent.sendBlocked.${sendBlocked}`) : t('agent.noModel.title')}</div>
                                        {!anyModelUsable && <div className="mt-1">{t('agent.noModel.hint')}</div>}
                                    </div>
                                    <div className="flex flex-wrap justify-center gap-2">
                                        {anyModelUsable && (
                                            <Button type="button" size="sm" onClick={() => setModelPickerOpen(true)}>{t('agent.noModel.chooseModel')}</Button>
                                        )}
                                        <Button type="button" size="sm" variant={anyModelUsable ? 'outline' : 'default'} onClick={() => setConnectionSettingsOpen(true)}>
                                            {t('agent.noModel.openConnections')}
                                        </Button>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex max-w-sm flex-wrap justify-center gap-2">
                                    {(sessionCategory === 'general' ? AGENT_STARTERS : CHAPTER_STARTERS[sessionCategory]).map(({ key, icon: Icon }, index) => {
                                        const group = sessionCategory === 'general' ? 'starters' : 'chapterStarters'
                                        const prompt = t(`agent.${group}.${key}.prompt` as never)
                                        return (
                                            <button
                                                key={key}
                                                type="button"
                                                className="agent-enter inline-flex h-8 items-center gap-1.5 rounded-full border bg-background px-3 text-[13px] text-foreground/80 transition-colors hover:border-ss-accent-border hover:bg-ss-accent-soft hover:text-ss-accent-text focus-visible:outline-2 focus-visible:outline-ring max-md:h-10"
                                                style={{ animationDelay: `${80 + index * 60}ms` }}
                                                title={prompt}
                                                onClick={() => applyStarter(prompt, sessionCategory === 'chapter_operation')}
                                            >
                                                <Icon className="h-3.5 w-3.5" />
                                                {t(`agent.${group}.${key}.label` as never)}
                                            </button>
                                        )
                                    })}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div key={selectedSession.id} className="agent-fade space-y-4">
                            <AgentErrorActionsContext.Provider value={timelineErrorActions}>
                                <AgentTimeline
                                    messages={timelineMessages}
                                    running={running}
                                    showReasoning={showReasoning}
                                    scrollRootRef={scrollRef}
                                    live={turnLive}
                                />
                            </AgentErrorActionsContext.Provider>
                        </div>
                    )}
                </div>
            </div>

            {timelinePosition !== 'latest' && !activeEditingImage && (
                <div className="relative z-20 h-0">
                    <button
                        type="button"
                        className={cn(
                            'agent-enter absolute bottom-2 left-1/2 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border bg-background px-3 text-xs shadow-md transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring max-md:h-10',
                            timelinePosition === 'unseen' ? 'border-ss-accent-border text-ss-accent-text' : 'text-muted-foreground'
                        )}
                        onClick={() => scrollToLatest(true)}
                    >
                        <ArrowDown className="h-3.5 w-3.5" />
                        {t(timelinePosition === 'unseen' ? 'agent.newContent' : 'agent.jumpToLatest')}
                    </button>
                </div>
            )}
            <div className={cn('shrink-0 p-3', activeEditingImage && 'relative z-10 mx-auto max-h-[85%] w-full max-w-4xl overflow-y-auto')}>
                {activeEditingImage && (
                    <AgentImageLatestTurn key={`${activeEditingImage.sessionId}:${activeEditingImage.src}`}>
                        <AgentTurnGroup messages={latestImageEditorTurn} running={running} showReasoning={showReasoning} />
                    </AgentImageLatestTurn>
                )}
                {selectedSession && queuedEntries.length > 0 && (
                    <div className="mb-3">
                        <div className="flex h-7 items-center gap-2 px-1 text-[13px] font-medium text-muted-foreground">
                            <CornerDownRight className="h-4 w-4 shrink-0" />
                            <span className="truncate">{t('agent.queue.title')}</span>
                            <Badge variant="secondary" className="h-5 shrink-0 text-[10px] tabular-nums">
                                {queuedMessages.length}
                            </Badge>
                            {queuePaused && <span className="shrink-0 text-xs font-normal text-amber-700 dark:text-amber-400" data-queue-paused>{t('agent.queue.paused')}</span>}
                            {queuePaused && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="ml-auto"
                                    onClick={() => setQueuePaused(selectedSession.id, false)}
                                >
                                    <Play className="h-3.5 w-3.5" />
                                    {t('agent.resumeQueue')}
                                </Button>
                            )}
                        </div>
                        {queuePaused && queueRunFailed && (
                            <div className="px-1 pt-1 text-xs leading-5 text-amber-700 dark:text-amber-400" data-queue-notice>{t('agent.queue.pausedRunFailed')}</div>
                        )}
                        {queuedEntries.map(({ key, item: message, leaving }) => (
                            <Collapse key={key} open={!leaving} appear>
                                <div className="pt-2" inert={leaving ? true : undefined}>
                                    <QueuedMessageRow
                                        message={message}
                                        notice={queuePaused && queuePauseReason && !queueRunFailed && message.id === queuedMessages[0]?.id
                                            ? t('agent.queue.pausedNotSent', { reason: describeError(queuePauseReason) })
                                            : undefined}
                                        onSave={(content) => updateQueuedMessage(selectedSession.id, message.id, content)}
                                        onDelete={() => removeQueuedMessage(selectedSession.id, message.id)}
                                        onSteer={() => {
                                            void (async () => {
                                                const targetSessionId = selectedSession.id
                                                removeQueuedMessage(targetSessionId, message.id)
                                                try {
                                                    await steerContent(
                                                        message.content,
                                                        targetSessionId,
                                                        message.attachments,
                                                        message.responseAnnotations,
                                                        message.artifactFiles
                                                    )
                                                } catch {
                                                    enqueueQueuedMessage(
                                                        targetSessionId,
                                                        message.content,
                                                        message.attachments,
                                                        message.responseAnnotations,
                                                        message.artifactFiles
                                                    )
                                                }
                                            })()
                                        }}
                                    />
                                </div>
                            </Collapse>
                        ))}
                    </div>
                )}
                {planEntries.map(({ key, item: planMessage, leaving }) => (
                    <Collapse key={key} open={!leaving} appear>
                        <div className="pb-3" inert={leaving ? true : undefined}>
                            <PlanProgressCard
                                content={planMessage.content.split(/\n\n/u).slice(1).join('\n\n') || planMessage.content}
                                live={running}
                                onHide={() => setDismissedPlanUpdateId(planMessage.id)}
                            />
                        </div>
                    </Collapse>
                ))}
                {selectedSession && questionEntries.map(({ key, item: request, leaving }) => (
                    <Collapse key={key} open={!leaving} appear>
                        <div inert={leaving ? true : undefined}>
                            <AgentUserInputPanel
                                request={request}
                                onAnswer={(response) => answerUserInput(selectedSession.id, request.id, response)}
                                onExpired={() => refreshUserInputRequests(selectedSession.id)}
                            />
                        </div>
                    </Collapse>
                ))}
                    <>
                    {shownNotice && (
                        <AgentErrorNotice
                            key={shownNotice.message}
                            detail={shownNotice.message}
                            classify={shownNotice.run}
                            handlers={noticeHandlers}
                            onDismiss={dismissError}
                            dismissLabel={t('agent.dismissError')}
                            className={cn('mb-2', activeEditingImage && 'bg-background')}
                        />
                    )}
                    {sendBlocked && selectedSession && timelineMessages.length > 0 && (
                        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-700 dark:text-amber-400" role="status" data-agent-send-blocked>
                            <span className="min-w-0 flex-1">{t(`agent.sendBlocked.${sendBlocked}`)}</span>
                            <button type="button" className="shrink-0 font-medium underline underline-offset-2 hover:no-underline" onClick={() => (sendBlocked === 'noModel' ? setModelPickerOpen(true) : setConnectionSettingsOpen(true))}>
                                {t(sendBlocked === 'noModel' ? 'agent.noModel.chooseModel' : 'agent.noModel.openConnections')}
                            </button>
                        </div>
                    )}
                    <div
                        className={cn(
                            'relative rounded-2xl border bg-background px-3 py-3 shadow-sm transition-[border-color,box-shadow] has-[textarea:focus]:border-ss-accent-border has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-ss-accent/15',
                            composerDragActive && 'border-ss-accent'
                        )}
                        onDrop={handleComposerDrop}
                        onDragEnter={handleComposerDragEnter}
                        onDragOver={handleComposerDragOver}
                        onDragLeave={handleComposerDragLeave}
                    >
                    {composerDragActive && (
                        <div className="pointer-events-none absolute inset-0 z-[60] flex items-center justify-center rounded-2xl border-2 border-dashed border-ss-accent bg-background/95 px-6 text-center shadow-sm backdrop-blur-sm">
                            <div className="flex items-center gap-3 text-ss-accent-text">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ss-accent-soft">
                                    <Paperclip className="h-5 w-5" />
                                </span>
                                <div className="text-left">
                                    <div className="text-sm font-medium">{t('agent.dropFilesTitle')}</div>
                                    <div className="mt-0.5 text-xs text-muted-foreground">{t('agent.dropFilesDescription')}</div>
                                </div>
                            </div>
                        </div>
                    )}
                    <ResponseAnnotationSummary
                        annotations={responseAnnotations}
                        editable
                        className="mb-2"
                    />
                    {selectedSession?.continuationPanelId && historyLoaded && !selectedSession.messages.some((message) => message.role === 'user') && (
                        <button type="button" className="mb-2 flex max-w-full items-center gap-2 rounded-md border bg-muted/60 px-3 py-2 text-sm" onClick={openContinuationPanel}>
                            <FileText className="h-4 w-4 shrink-0" />
                            <span className="truncate">{t('continuation.attachment')}</span>
                        </button>
                    )}
                    <Collapse open={hasAttachments} appear>
                        <div className="flex flex-wrap items-end gap-2 pb-2" inert={!hasAttachments}>
                            <AttachmentStrip items={shownAttachments} onRemove={imageAttachments.removeItem} />
                            <ImageCommentSummary items={shownAttachments} onRemove={removeCommentAttachments} />
                        </div>
                    </Collapse>
                    <Collapse open={hasDraftArtifacts} appear>
                        <div className="flex flex-wrap gap-1.5 pb-2" inert={!hasDraftArtifacts}>
                            {shownDraftArtifacts.map((artifact) => (
                                <span
                                    key={artifact.fileName}
                                    className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md border bg-muted/60 px-2 py-1 text-xs text-foreground"
                                >
                                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{artifact.originalName}</span>
                                    <button
                                        type="button"
                                        className="shrink-0 text-muted-foreground hover:text-foreground max-md:-m-2 max-md:p-2"
                                        title={t('agent.artifactRemove')}
                                        aria-label={t('agent.artifactRemove')}
                                        onClick={() => {
                                            if (!selectedSessionId) return
                                            updateDraftArtifacts(
                                                novelId,
                                                selectedSessionId,
                                                draftArtifacts.filter((item) => item.fileName !== artifact.fileName)
                                            )
                                        }}
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </span>
                            ))}
                        </div>
                    </Collapse>
                    {mention !== null && (
                        <AgentMentionMenu
                            items={mentionMatches}
                            activeIndex={mentionIndex}
                            loading={mentionLoading}
                            onHover={setMentionIndex}
                            onSelect={(item) => {
                                const sessionId = selectedSession?.id
                                if (sessionId) {
                                    insertMentionItem(item, sessionId)
                                    return
                                }
                                void confirmMention()
                            }}
                        />
                    )}
                    {slashMenuOpen && mention === null && (
                        <AgentSlashMenu
                            items={slashMatches}
                            activeIndex={slashIndex}
                            loadingSkills={skills === null}
                            onHover={setSlashIndex}
                            onSelect={activateSlashItem}
                        />
                    )}
                    <div className="onw-editor-scrollbar grid max-h-48 min-h-10 overflow-auto">
                    <div
                        aria-hidden
                        className="pointer-events-none col-start-1 row-start-1 z-[2] min-w-0 self-start"
                    >
                        <div
                            className="whitespace-pre-wrap break-words px-1 py-1 text-sm text-transparent"
                        >
                            {composerSegments.map((segment, index) =>
                                segment.type === 'mention' ? (
                                    <span
                                        key={index}
                                        className={cn(
                                            'rounded-sm bg-muted [box-decoration-break:clone]',
                                            getComposerMentionTextClass(segment.kind)
                                        )}
                                    >
                                        {segment.text}
                                    </span>
                                ) : (
                                    <span key={index}>{segment.text}</span>
                                )
                            )}
                        </div>
                    </div>
                    <AutoResizeTextarea
                        ref={composerRef}
                        value={draft}
                        rows={1}
                        placeholder={t(answeringQuestion ? 'agent.composerAnswerPlaceholder' : 'agent.composerPlaceholder')}
                        className="relative col-start-1 row-start-1 z-[1] min-h-10 overflow-hidden border-0 bg-transparent px-1 py-1 text-sm text-foreground shadow-none selection:bg-primary/30 focus-visible:ring-0 dark:bg-transparent"
                        onPointerDown={() => {
                            if (selectedSession) markSessionRead(novelId, selectedSession.id)
                        }}
                        onFocus={() => {
                            if (selectedSession) markSessionRead(novelId, selectedSession.id)
                        }}
                        onChange={(event) => {
                            const { value, selectionStart } = event.target
                            changeComposerText(value, selectionStart ?? value.length)
                        }}
                        onPaste={handleComposerPaste}
                        onBlur={() => {
                            // Delay so a menu click (mousedown) can fire before close.
                            window.setTimeout(() => {
                                closeMention()
                                setSlash(null)
                            }, 120)
                        }}
                        onKeyDown={(event) => {
                            if (isKeyboardEventComposing(event)) return
                            if (slashMenuOpen && mention === null) {
                                if (event.key === 'ArrowDown') {
                                    event.preventDefault()
                                    moveSlashSelection(1)
                                    return
                                }
                                if (event.key === 'ArrowUp') {
                                    event.preventDefault()
                                    moveSlashSelection(-1)
                                    return
                                }
                                if (slashMatches.length > 0 && (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey))) {
                                    event.preventDefault()
                                    confirmSlash()
                                    return
                                }
                                if (event.key === 'Escape') {
                                    event.preventDefault()
                                    setSlashCommandDismissed(true)
                                    setSlash(null)
                                    return
                                }
                            }
                            if (mention !== null && event.key === 'Escape') {
                                event.preventDefault()
                                closeMention()
                                return
                            }
                            if (mention !== null && mentionMatches.length > 0) {
                                if (event.key === 'ArrowDown') {
                                    event.preventDefault()
                                    setMentionIndex((index) => (index + 1) % mentionMatches.length)
                                    return
                                }
                                if (event.key === 'ArrowUp') {
                                    event.preventDefault()
                                    setMentionIndex((index) => (index - 1 + mentionMatches.length) % mentionMatches.length)
                                    return
                                }
                                if (event.key === 'Enter' || event.key === 'Tab') {
                                    event.preventDefault()
                                    void confirmMention()
                                    return
                                }
                                if (event.key === 'Escape') {
                                    event.preventDefault()
                                    closeMention()
                                    return
                                }
                            }
                            // Backspace at a reference edge deletes the whole `@reference` or
                            // `/skill` token at once.
                            if (event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey) {
                                const { selectionStart, selectionEnd } = event.currentTarget
                                if (selectionStart !== null && selectionStart === selectionEnd) {
                                    const removal = findMentionTokenToDeleteBeforeCaret(
                                        draft,
                                        selectionStart,
                                        mentionTargets,
                                        skillTargets
                                    )
                                    if (removal) {
                                        event.preventDefault()
                                        const nextValue = draft.slice(0, removal.start) + draft.slice(removal.end)
                                        const caret = removal.start
                                        setMention(detectMentionAtCaret(nextValue, caret))
                                        setSlash(detectSlashAtCaret(nextValue, caret))
                                        const applyCaret = () => requestAnimationFrame(() => {
                                            const textarea = composerRef.current
                                            if (!textarea) return
                                            textarea.focus()
                                            textarea.setSelectionRange(caret, caret)
                                        })
                                        if (selectedSession) {
                                            updateDraft(novelId, selectedSession.id, nextValue)
                                            applyCaret()
                                        } else {
                                            void (async () => {
                                                const sessionId = await ensureSession()
                                                if (sessionId) updateDraft(novelId, sessionId, nextValue)
                                                applyCaret()
                                            })()
                                        }
                                        return
                                    }
                                }
                            }
                            if (event.key === 'Enter' && !event.shiftKey) {
                                event.preventDefault()
                                submit()
                                return
                            }
                            // Escape stops the run. The image editor keeps the key for itself.
                            if (event.key === 'Escape' && running && !activeEditingImage && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
                                event.preventDefault()
                                void stopTurn(selectedSession?.id)
                            }
                        }}
                    />
                    </div>
                    <div className={cn('mt-2 flex min-w-0 items-center gap-0', running && showSendButton ? 'pr-20' : 'pr-10')}>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    type="button"
                                    size="icon-sm"
                                    variant="ghost"
                                    title={t('agent.composerSettings')}
                                    aria-label={t('agent.composerSettings')}
                                >
                                    <SlidersHorizontal className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" className="w-52">
                                <DropdownMenuItem
                                    disabled={!selectedSession}
                                    onSelect={() => {
                                        if (!selectedSession) return
                                        void toggleQueueing(selectedSession.id, !queueingEnabled)
                                    }}
                                >
                                    {queueingEnabled ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
                                    <span>{queueingEnabled ? t('agent.turnOffQueueing') : t('agent.turnOnQueueing')}</span>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                        <input
                            ref={composerFileInputRef}
                            type="file"
                            accept={`image/jpeg,image/png,image/webp,${AGENT_ARTIFACT_ACCEPT}`}
                            multiple
                            className="hidden"
                            onChange={(event) => {
                                void addComposerFiles(Array.from(event.target.files ?? []))
                                event.target.value = ''
                            }}
                        />
                        <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            title={t('agent.artifactAdd')}
                            aria-label={t('agent.artifactAdd')}
                            disabled={artifactUploading}
                            aria-busy={artifactUploading}
                            onClick={() => composerFileInputRef.current?.click()}
                        >
                            {artifactUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                        </Button>
                        {showQuotaSummary && !narrowPanel && (
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-center">
                                    <div
                                        className="group relative min-w-0 max-w-full focus-visible:outline-none"
                                        tabIndex={0}
                                        aria-label={`${t('agent.remainingQuota')}: ${quotaSummaryText}`}
                                    >
                                        <div className="max-w-full truncate rounded-full bg-muted px-2 py-1 text-[11px] leading-none text-muted-foreground">
                                            {quotaSummaryText}
                                        </div>
                                        <div
                                            role="tooltip"
                                            className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 hidden w-max max-w-64 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-center text-popover-foreground shadow-lg group-hover:block group-focus-visible:block"
                                        >
                                            <div className="text-xs font-medium">{t('agent.remainingQuota')}</div>
                                            {quotaSummary.map((line) => (
                                                <div key={line} className="mt-1 whitespace-nowrap text-xs text-muted-foreground">
                                                    {line}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                        <div className="ml-auto flex min-w-0 max-w-[55%] items-center gap-0">
                            <ContextWindowIndicator
                                contextWindow={latestContextWindow}
                                onCompact={runCompaction}
                                compactBlocked={running ? t('agent.contextWindow.compactRunning') : canCompact ? null : t('agent.contextWindow.compactEmpty')}
                            />
                            <div className="min-w-0 flex-1 overflow-hidden">
                                <AgentModelPicker
                                    key={selectedSession?.id ?? "new"}
                                    value={pickerValue ?? { connectionId: null, modelId: '', thinkingLevel: 'off' }}
                                    groups={agentModels?.groups ?? null}
                                    category={sessionCategory}
                                    defaultModel={categoryDefaultModel}
                                    disabled={running}
                                    open={modelPickerOpen}
                                    onOpenChange={setModelPickerOpen}
                                    onOpen={refreshAgentModels}
                                    onChange={selectSessionModel}
                                    onSetDefault={setDefaultModel}
                                />
                            </div>
                        </div>
                    </div>
                    <div className="absolute bottom-3 right-3 flex items-center gap-2">
                        {running && (
                            <button
                                type="button"
                                className="agent-stop"
                                data-quiet={showSendButton || undefined}
                                disabled={stopping}
                                aria-busy={stopping}
                                onClick={() => void stopTurn(selectedSession?.id)}
                                title={stopping ? t('agent.composer.stopping') : t('agent.composer.stopWithKey')}
                                aria-label={stopping ? t('agent.composer.stopping') : t('agent.composer.stop')}
                            >
                                {stopping ? <Loader2 className="animate-spin" /> : <span aria-hidden="true" className="agent-stop-mark" />}
                            </button>
                        )}
                        {showSendButton && (
                            <button
                                type="button"
                                className="agent-send"
                                disabled={preparingEditingImage || savingImageComment || (!running && sendingImageEdit) || (!running && draftIsEmpty) || Boolean(sendBlocked)}
                                onClick={submit}
                                title={sendBlocked ? t(`agent.sendBlocked.${sendBlocked}`) : sendButtonTitle}
                                aria-label={sendButtonTitle}
                            >
                                <ArrowUp strokeWidth={2.4} />
                            </button>
                        )}
                    </div>
                    </div>
                    </>
            </div>
        </div>
        {connectionSettingsOpen && <SettingsDialog open onOpenChange={setConnectionSettingsOpen} />}
        </div>
        </AgentImageCatalogContext.Provider>
        </AgentImageEditContext.Provider>
        </ImageViewerExtraActionsProvider>
        </ManuscriptEditStatusContext.Provider>
        </AgentNavContext.Provider>
        </AgentResponseAnnotationsProvider>
        </AgentSessionIdContext.Provider>
        </AgentNovelIdContext.Provider>
    )
}
