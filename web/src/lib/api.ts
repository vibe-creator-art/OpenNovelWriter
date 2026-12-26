import type { AgentWorkMetadata } from '@/lib/agent-work-events'
import type { AgentUserInputRequest, AgentUserInputResponse } from '@/lib/agent-user-input'
import { useAuthStore } from './store'
import type { ModelRef } from './model-refs'
import type { ModelPurposeName, ModelPurposeSetting } from './model-purposes'
import { DEFAULT_PROMPT_SELECTION_CATEGORIES, type DefaultPromptSelectionCategory } from './prompt-default-categories'
import type { PromptAgentCallMode, PromptCategory, PromptMessage } from './prompts'
import type { PromptInputDefinition } from './prompt-inputs'
import type { OptionalBuiltinSkill, SkillCategory } from './skills'
import type { StoredTerms, TermEntryGalleryItem } from '@/components/editor/terms/types'
import type { RevisionHistoryItem } from '@/lib/revision-history'
import type { PromptBundleV2 } from './prompt-bundle'
import type { SkillPresetAssetV1 } from './skill-preset'
import type { AgentPresetAssetV1 } from './agent-preset'
import type { LibraryKind } from './library-cleanup'
import type { AgentResponseAnnotation } from './agent-response-annotations'
import type { ExternalWorkspaceState, WorkspaceLocation } from './external-workspace'
import type { StoryStateFact, StoryStateSnapshot } from './story-state-model'
import type {
    AgentBuiltinConnectionType,
    AgentCatalogModel,
    AgentConnectionModelGroup,
    AgentConnectionModels,
    AgentConnectionSummary,
    AgentConnectionType,
    AgentCustomApi,
    AgentDefaultModels,
    AgentModelChoice,
    AgentSessionCategory,
    AgentThinkingLevel,
    AgentUpstreamModel,
    ChatGptLoginMethod,
    ChatGptLoginStatus,
} from './agent-models'
import type { PetSummary } from './pets'
import { parseContentDispositionFilename } from '@/lib/export/filename'
import type { NovelExportRequest } from '@/lib/export/types'
import { dispatchNovelOutlineDataChanged } from '@/lib/novel-outline-events'
import type {
    MaterialDocument,
    MaterialFormat,
    MaterialListItem,
    MaterialPage,
    MaterialSearchResult,
    MaterialSummary,
    NovelMaterialSearchResult,
} from './materials'

const API_BASE = '/api'

export class ApiError extends Error {
    constructor(
        public status: number,
        message: string,
        public data?: unknown
    ) {
        super(message)
        this.name = 'ApiError'
    }
}

/** One request to the API, with the author signed in. Plugins call their own routes with it. */
export async function fetchApi<T>(
    endpoint: string,
    options: RequestInit = {},
    requiresAuth: boolean = true
): Promise<T> {
    const token = useAuthStore.getState().token

    // Check if authentication is required but no token is available
    if (requiresAuth && !token) {
        throw new ApiError(401, 'Not authenticated - no token available')
    }

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(options.headers as Record<string, string>),
    }

    if (token) {
        headers['Authorization'] = `Bearer ${token}`
    }

    const response = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
    })

    if (!response.ok) {
        if (response.status === 401) {
            useAuthStore.getState().logout()
        }
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }))
        throw new ApiError(response.status, error.detail || 'Request failed', error)
    }

    return response.json()
}

// Auth API
export const authApi = {
    register: (data: { username: string; email: string; password: string }) =>
        fetchApi<{ access_token: string; user: { id: string; username: string; email: string } }>(
            '/auth/register',
            { method: 'POST', body: JSON.stringify(data) },
            false // No auth required for registration
        ),

    login: (data: { username: string; password: string }) =>
        fetchApi<{ access_token: string; user: { id: string; username: string; email: string } }>(
            '/auth/login',
            { method: 'POST', body: JSON.stringify(data) },
            false // No auth required for login
        ),

    forgotPassword: (data: { username: string }) =>
        fetchApi<{ ok: true }>(
            '/auth/forgot-password',
            { method: 'POST', body: JSON.stringify(data) },
            false
        ),

    resetPassword: (data: { username: string; code: string; password: string }) =>
        fetchApi<{ access_token: string; user: { id: string; username: string; email: string } }>(
            '/auth/reset-password',
            { method: 'POST', body: JSON.stringify(data) },
            false
        ),
}

// Novel API
export interface Novel {
    id: string
    title: string
    description: string | null
    category: string | null
    coverImage: string | null
    coverCrop: string | null
    authorName: string | null
    series: string | null
    seriesIndex: number | null
    language: string | null
    outlineActSummaryCollapsesChapters: boolean
    termContextIncludesRelations: boolean
    termContextIncludesExperiences: boolean
    retrievalEmbeddingEnabled: boolean
    retrievalRerankerEnabled: boolean
    retrievalAutoEmbedding: boolean
    retrievalTopK: number
    agentSessionAutoCleanup: boolean
    agentSessionRetentionLimit: number
    agentUserInputEnabled: boolean
    agentPetEnabled: boolean
    agentPetId: string
    ownerId: string
    createdAt: string
    updatedAt: string
    _count?: { chapters: number }
}

/** The calls that change something answer with the workspace as it is then. */
export const externalWorkspaceApi = {
    get: (novelId: string) => fetchApi<ExternalWorkspaceState>(`/novels/${novelId}/external-workspace`),

    /** What is in a folder of the machine ONW runs on, and where the workspace would be if it went there. */
    locate: (novelId: string, at?: string) =>
        fetchApi<WorkspaceLocation>(`/novels/${novelId}/external-workspace/location${at === undefined ? '' : `?at=${encodeURIComponent(at)}`}`),

    /** Makes it, in this folder, or makes the files of the one there is again. */
    make: (novelId: string, parent?: string) =>
        fetchApi<ExternalWorkspaceState>(`/novels/${novelId}/external-workspace`, { method: 'POST', body: JSON.stringify({ parent }) }),

    /** Moves it into this folder. */
    move: (novelId: string, parent: string) =>
        fetchApi<ExternalWorkspaceState>(`/novels/${novelId}/external-workspace`, { method: 'PATCH', body: JSON.stringify({ parent }) }),

    deleteDrafts: (novelId: string, names: string[]) =>
        fetchApi<ExternalWorkspaceState>(`/novels/${novelId}/external-workspace`, { method: 'PATCH', body: JSON.stringify({ deleteDrafts: names }) }),

    remove: (novelId: string) => fetchApi<ExternalWorkspaceState>(`/novels/${novelId}/external-workspace`, { method: 'DELETE' }),

    /** How often an agent has changed the novel through it, null without one. */
    countWrites: (novelId: string) => fetchApi<number | null>(`/novels/${novelId}/external-workspace/writes`),
}

export const novelApi = {
    list: () => fetchApi<Novel[]>('/novels'),

    get: (id: string) => fetchApi<Novel & { chapters: Chapter[] }>(`/novels/${id}`),

    create: (data: { title: string; description?: string; category?: string; coverImage?: string; coverCrop?: string | null; language?: string }) =>
        fetchApi<Novel>('/novels', { method: 'POST', body: JSON.stringify(data) }),

    update: (id: string, data: Partial<Novel>) =>
        fetchApi<Novel>(`/novels/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

    delete: (id: string) =>
        fetchApi<{ message: string }>(`/novels/${id}`, { method: 'DELETE' }),

    export: async (id: string, data: NovelExportRequest) => {
        const token = useAuthStore.getState().token
        if (!token) {
            throw new ApiError(401, 'Not authenticated - no token available')
        }

        const response = await fetch(`${API_BASE}/novels/${id}/export`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(data),
        })

        if (!response.ok) {
            if (response.status === 401) {
                useAuthStore.getState().logout()
            }
            const error = await response.json().catch(() => ({ detail: 'Unknown error' }))
            throw new ApiError(response.status, error.detail || 'Request failed', error)
        }

        const blob = await response.blob()
        const filename = parseContentDispositionFilename(response.headers.get('Content-Disposition'))
            || `export.${data.format}`
        return { blob, filename }
    },
}

type ChapterEmbeddingStatus = 'fresh' | 'stale' | 'missing' | 'error'
type StoryStateEmbeddingSourceKind = 'ENTITY' | 'FACT' | 'EPISODE'
type EmbeddingStatusCounts = Record<ChapterEmbeddingStatus, number>

export type RetrievalStatusResponse = {
    embeddingEnabled: boolean
    cachedCount: number
    statuses: Array<{
        chapterId: string
        status: ChapterEmbeddingStatus
        embeddedAt: string | null
        error: string | null
    }>
    counts: EmbeddingStatusCounts
    storyStateCounts: Record<StoryStateEmbeddingSourceKind, EmbeddingStatusCounts>
}

export const retrievalApi = {
    status: (novelId: string) =>
        fetchApi<RetrievalStatusResponse>(`/novels/${encodeURIComponent(novelId)}/retrieval/status`),

    updateEmbeddings: (novelId: string, chapterId?: string) =>
        fetchApi<{ updated: number; skipped: number }>(
            `/novels/${encodeURIComponent(novelId)}/retrieval/embeddings`,
            {
                method: 'POST',
                body: JSON.stringify(chapterId ? { chapterId } : {}),
            }
        ),
}

export const storyStateApi = {
    /** Everything the right panel and the middle view show of a novel's Story State. */
    snapshot: (novelId: string) =>
        fetchApi<StoryStateSnapshot>(`/novels/${encodeURIComponent(novelId)}/story-state`),

    editFact: (novelId: string, factId: string, data: { factText: string }) =>
        fetchApi<{ fact: StoryStateFact }>(
            `/novels/${encodeURIComponent(novelId)}/story-state/facts/${encodeURIComponent(factId)}`,
            { method: 'PATCH', body: JSON.stringify(data) }
        ),

    deleteFact: (novelId: string, factId: string) =>
        fetchApi<{ id: string }>(
            `/novels/${encodeURIComponent(novelId)}/story-state/facts/${encodeURIComponent(factId)}`,
            { method: 'DELETE' }
        ),
}

export const petApi = {
    list: () => fetchApi<{ pets: PetSummary[] }>('/pets'),

    delete: (id: string) =>
        fetchApi<{ ok: true }>(`/pets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}

export type NovelWritingDay = {
    dateKey: string
    netWordCount: number
    endingWordCount: number
}

/** How often Agent called one tool for this novel on one day. */
export type AgentToolUsageDay = {
    dateKey: string
    toolName: string
    calls: number
    errors: number
}

/** What one model was sent and wrote for this novel's Agent sessions on one day. */
export type AgentModelUsageDay = {
    dateKey: string
    modelId: string
    requests: number
    /** Input the provider did not read from its cache. */
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    outputTokens: number
}

export type NovelReviewData = {
    totalWordCount: number
    todayWordCount: number
    /** The server's date for "today", so recent-day windows line up with todayWordCount. */
    todayDateKey: string
    days: NovelWritingDay[]
    agent: {
        /** Oldest day first. */
        toolDays: AgentToolUsageDay[]
        /** Oldest day first. */
        modelDays: AgentModelUsageDay[]
    }
}

export const novelReviewApi = {
    get: (novelId: string) => fetchApi<NovelReviewData>(`/novels/${novelId}/review`),
}

// Labels API
export interface NovelLabel {
    id: string
    name: string
    color: string | null
    sortOrder: number
    novelId: string
    createdAt: string
    updatedAt: string
}

export const labelApi = {
    list: (novelId: string) => fetchApi<NovelLabel[]>(`/novels/${novelId}/labels`),

    create: (novelId: string, data: { name: string }) =>
        fetchApi<NovelLabel>(`/novels/${novelId}/labels`, { method: 'POST', body: JSON.stringify(data) }),

    update: (novelId: string, labelId: string, data: { name?: string; sortOrder?: number; color?: string | null }) =>
        fetchApi<NovelLabel>(`/novels/${novelId}/labels/${labelId}`, { method: 'PUT', body: JSON.stringify(data) }),

    delete: (novelId: string, labelId: string) =>
        fetchApi<{ message: string }>(`/novels/${novelId}/labels/${labelId}`, { method: 'DELETE' }),
}

// Chapter API
export interface Chapter {
    id: string
    title: string
    actNumber: number
    order: number
    /** The prose, as Tiptap HTML. An `<hr>` is a section break. */
    content: string
    /** A recap of the written prose (the chapter outline, written before it, is an `Outline`). */
    summary: string | null
    /** The count of `content`; a section break adds nothing. */
    wordCount: number
    labelIds: string[]
    termIds: string[]
    novelId: string
    createdAt: string
    updatedAt: string
}

/** A chapter in the novel's chapter list: what it is called and where it stands. */
export interface ChapterListItem {
    id: string
    title: string
    actNumber: number
    order: number
}

export const chapterApi = {
    /** The novel's chapters in reading order, without their prose or other fields (see `get`). */
    list: (novelId: string) => fetchApi<ChapterListItem[]>(`/novels/${novelId}/chapters`),

    /** `content` and `summary` create a finished chapter; its prose counts as written today, as a save would. */
    create: (novelId: string, data: { title?: string; content?: string; summary?: string; actNumber?: number; order?: number }) =>
        fetchApi<Chapter>(`/novels/${novelId}/chapters`, { method: 'POST', body: JSON.stringify(data) }),

    /** Everything but the prose, which `updateContent` saves. */
    update: (id: string, data: { title?: string; actNumber?: number; order?: number; summary?: string; labelIds?: string[]; termIds?: string[] }) =>
        fetchApi<Chapter>(`/chapters/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

    /**
     * `baseContent` goes with `content` from the editor: the stored content the edit started from.
     * If the chapter was changed since (by Agent), the server merges the edit in, so the returned
     * `content` can differ from what was sent. `overriddenAgentChanges` counts Agent changes that
     * touched the same paragraphs and gave way to the author's text. `undoneEditIds` names the
     * Agent edits the author undid in the text being saved, and `reopenEditIds` those undone
     * earlier whose text this save brings back: they wait for review again. `pendingEdits` comes
     * with a save to a chapter that had Agent edits waiting, or that reopens some: those waiting
     * once the save is in, in reading order.
     */
    updateContent: (id: string, data: { content?: string; baseContent?: string; undoneEditIds?: string[]; reopenEditIds?: string[] }) =>
        fetchApi<Chapter & { overriddenAgentChanges: number; pendingEdits?: ManuscriptEdit[] }>(`/chapters/${id}/content`, { method: 'PUT', body: JSON.stringify(data) }),

    /** Deleting undoes the manuscript changes of the Agent sessions paired with its continuation panels; `chapters` are the other chapters that rewrote. */
    delete: (id: string) =>
        fetchApi<{ message: string; deletedAgentSessionIds: string[]; chapters: ManuscriptEditChapterContent[] }>(`/chapters/${id}`, { method: 'DELETE' }),

    reorder: (novelId: string, updates: { id: string; order: number; actNumber?: number }[]) =>
        fetchApi<{ ok: true }>(`/novels/${novelId}/chapters/reorder`, {
            method: 'PATCH',
            body: JSON.stringify({ updates }),
        }),
}

// Act API
export interface Act {
    id: string
    number: number
    title: string | null
    summary: string | null
    labelIds: string[]
    novelId: string
    createdAt: string
    updatedAt: string
}

export const actApi = {
    list: (novelId: string) => fetchApi<Act[]>(`/novels/${novelId}/acts`),

    upsert: (novelId: string, data: { number: number; title?: string; summary?: string; labelIds?: string[] }) =>
        fetchApi<Act>(`/novels/${novelId}/acts`, { method: 'POST', body: JSON.stringify(data) }),

    delete: (novelId: string, actNumber: number) =>
        fetchApi<{ message: string }>(`/novels/${novelId}/acts/${actNumber}`, { method: 'DELETE' }),
}

// Snippets API
export interface Snippet {
    id: string
    title: string
    content: string
    pinned: boolean
    wordCount: number
    history?: RevisionHistoryItem[]
    novelId: string
    createdAt: string
    updatedAt: string
}

export const snippetApi = {
    list: (novelId: string) => fetchApi<Snippet[]>(`/novels/${novelId}/snippets`),

    create: (novelId: string, data?: { title?: string; content?: string; pinned?: boolean }) =>
        fetchApi<Snippet>(`/novels/${novelId}/snippets`, { method: 'POST', body: JSON.stringify(data ?? {}) }),

    get: (id: string) => fetchApi<Snippet>(`/snippets/${id}`),

    update: (id: string, data: Partial<Pick<Snippet, 'title' | 'content' | 'pinned'>>) =>
        fetchApi<Snippet>(`/snippets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

    delete: (id: string) =>
        fetchApi<{ message: string }>(`/snippets/${id}`, { method: 'DELETE' }),
}

// Materials (资料): read-only reference documents attached to a novel. The shapes are in lib/materials.
export type {
    MaterialDocument,
    MaterialFormat,
    MaterialHeading,
    MaterialListItem,
    MaterialPage,
    MaterialPageInfo,
    MaterialSearchHit,
    MaterialSearchResult,
    MaterialSummary,
    NovelMaterialSearchResult,
} from './materials'

export const materialApi = {
    list: (novelId: string) => fetchApi<MaterialListItem[]>(`/novels/${novelId}/materials`),

    /**
     * Upload a text that is already decoded. `onProgress` gets the part of the upload that has been
     * sent, 0 to 1. A refusal is an ApiError whose `data.code` is a MaterialImportErrorCode.
     */
    import: (
        novelId: string,
        data: { name: string; format: MaterialFormat; text: string },
        onProgress?: (fraction: number) => void
    ): Promise<MaterialListItem> =>
        new Promise((resolve, reject) => {
            const token = useAuthStore.getState().token
            if (!token) {
                reject(new ApiError(401, 'Not authenticated - no token available'))
                return
            }
            const form = new FormData()
            form.append('name', data.name)
            form.append('format', data.format)
            form.append('file', new Blob([data.text], { type: 'text/plain;charset=utf-8' }), 'material.txt')

            // XMLHttpRequest, because fetch does not report how much of an upload has been sent.
            const request = new XMLHttpRequest()
            request.open('POST', `${API_BASE}/novels/${novelId}/materials`)
            request.setRequestHeader('Authorization', `Bearer ${token}`)
            request.responseType = 'json'
            request.upload.onprogress = (event) => {
                if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total)
            }
            request.onerror = () => reject(new ApiError(0, 'Network error'))
            request.onabort = () => reject(new ApiError(0, 'Upload aborted'))
            request.onload = () => {
                const body = request.response as (MaterialListItem & { detail?: string }) | null
                if (request.status >= 200 && request.status < 300 && body) {
                    resolve(body)
                    return
                }
                if (request.status === 401) useAuthStore.getState().logout()
                reject(new ApiError(request.status, body?.detail || 'Request failed', body ?? undefined))
            }
            request.send(form)
        }),

    /** The material without its text: where the pages and headings are. */
    get: (id: string) => fetchApi<MaterialDocument>(`/materials/${id}`),

    page: (id: string, index: number, signal?: AbortSignal) =>
        fetchApi<MaterialPage>(`/materials/${id}/pages/${index}`, { signal }),

    /** `from` is a character offset into the text: the answer's `fromIndex` is the first match at or after it. */
    search: (id: string, query: string, options: { offset?: number; limit?: number; from?: number; signal?: AbortSignal } = {}) => {
        const params = new URLSearchParams({ q: query })
        if (options.offset !== undefined) params.set('offset', String(options.offset))
        if (options.limit !== undefined) params.set('limit', String(options.limit))
        if (options.from !== undefined) params.set('from', String(options.from))
        return fetchApi<MaterialSearchResult>(`/materials/${id}/search?${params}`, { signal: options.signal })
    },

    searchNovel: (novelId: string, query: string, signal?: AbortSignal) =>
        fetchApi<NovelMaterialSearchResult>(`/novels/${novelId}/materials/search?${new URLSearchParams({ q: query })}`, { signal }),

    update: (id: string, data: { name?: string; note?: string; readOffset?: number }) =>
        fetchApi<MaterialSummary>(`/materials/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

    delete: (id: string) =>
        fetchApi<{ message: string }>(`/materials/${id}`, { method: 'DELETE' }),
}

/** `merged`: a later Agent edit to the chapter replaced this record with a new set that covers it. */
export type ManuscriptEditStatus = 'pending' | 'accepted' | 'rejected' | 'merged'

/** An Agent edit to a chapter's prose that waits for the author's review. */
export interface ManuscriptEdit {
    id: string
    chapterId: string
    /** The Agent session that made the change; null once that session is gone, or when an agent outside ONW made it. */
    sessionId: string | null
    /** Plain text of the paragraphs the edit replaced, and of what it put there. Either may be empty. */
    beforeText: string
    afterText: string
    /** The same paragraphs as HTML. */
    beforeHtml: string
    afterHtml: string
    /**
     * The blocks that follow the edit in the stored chapter, as HTML: as many as tell its place
     * apart from any other (all the rest of the chapter, when only its end does). Empty at the end
     * of the chapter.
     */
    afterAnchorHtml: string
    /** False when the edit can no longer be found in the chapter: it can then only be accepted. */
    revertible: boolean
    /** The edit is all the chapter holds: prose written into an empty chapter. */
    wholeChapter: boolean
}

/** A chapter whose stored text an undo changed. */
export interface ManuscriptEditChapterContent {
    id: string
    content: string
    wordCount: number
}

/** Where a chapter sits in the book now. */
export interface ManuscriptEditChapterPlace {
    chapterId: string
    chapterNumber: number
    chapterTitle: string
}

type ManuscriptEditBulkResult = {
    ok: boolean
    processed: number
    failed: { id: string; error: string }[]
    /** The chapters an undo rewrote, as they are stored now. Empty for an accept. */
    chapters: ManuscriptEditChapterContent[]
}

export const manuscriptEditApi = {
    /** Pending edits in reading order. */
    list: (novelId: string) => fetchApi<ManuscriptEdit[]>(`/novels/${novelId}/manuscript-edits`),

    /** Each record's status and each chapter's place, as they are now. Chapters that are gone are left out. */
    statuses: (novelId: string, ids: string[], chapterIds: string[]) =>
        fetchApi<{ statuses: { id: string; status: ManuscriptEditStatus }[]; chapters: ManuscriptEditChapterPlace[] }>(`/novels/${novelId}/manuscript-edits/statuses`, {
            method: 'POST',
            body: JSON.stringify({ ids, chapterIds }),
        }),

    /** Resolve the pending edits of one chapter, the given ids, or with neither the whole novel. */
    resolveMany: (novelId: string, action: 'accept' | 'reject', scope: { chapterId?: string; ids?: string[] } = {}) =>
        fetchApi<ManuscriptEditBulkResult>(`/novels/${novelId}/manuscript-edits`, { method: 'POST', body: JSON.stringify({ action, ...scope }) }),
}

export type OutlineType = 'ACT' | 'CHAPTER'

export type OutlineSummary = {
    id: string
    type: OutlineType
    actNumber: number | null
    chapterId: string | null
    wordCount: number
    novelId: string
    createdAt: string
    updatedAt: string
}

export type Outline = OutlineSummary & {
    content: string
    history?: RevisionHistoryItem[]
}

export type OutlineCreatePayload =
    | { type: 'ACT'; actNumber: number }
    | { type: 'CHAPTER'; chapterId: string }

export const outlineApi = {
    list: (novelId: string) => fetchApi<OutlineSummary[]>(`/novels/${novelId}/outlines`),

    create: (novelId: string, data: OutlineCreatePayload) =>
        fetchApi<OutlineSummary>(`/novels/${novelId}/outlines`, { method: 'POST', body: JSON.stringify(data) }),

    get: (id: string) => fetchApi<Outline>(`/outlines/${id}`),

    update: async (id: string, data: Partial<Pick<Outline, 'content'>>) => {
        const outline = await fetchApi<Outline>(`/outlines/${id}`, { method: 'PUT', body: JSON.stringify(data) })
        dispatchNovelOutlineDataChanged({ novelId: outline.novelId })
        return outline
    },

    delete: (id: string) =>
        fetchApi<{ message: string }>(`/outlines/${id}`, { method: 'DELETE' }),

    deleteActOutline: (novelId: string, actNumber: number) =>
        fetchApi<{ message: string }>(`/novels/${novelId}/outlines/acts/${actNumber}`, { method: 'DELETE' }),

    remapActNumbers: (novelId: string, mapping: Record<number, number>) =>
        fetchApi<{ ok: true }>(`/novels/${novelId}/outlines/acts/remap`, {
            method: 'POST',
            body: JSON.stringify({ mapping }),
        }),
}

// Terms API (server-backed term state)
export type NovelTermsStateResponse = {
    exists: boolean
    /** Null when it is still the one of `knownUpdatedAt`. */
    state: StoredTerms | null
    /** Names the state: two states of a novel never have the same. */
    updatedAt: string | null
}

export const termsApi = {
    getState: (novelId: string, knownUpdatedAt?: string | null) =>
        fetchApi<NovelTermsStateResponse>(`/novels/${novelId}/terms${knownUpdatedAt ? `?knownUpdatedAt=${encodeURIComponent(knownUpdatedAt)}` : ''}`),

    /**
     * Saves all terms as one piece. `baseUpdatedAt` is the `updatedAt` of the state they were made
     * from, null when there was none. When the terms were written since, nothing is saved: the
     * error has code TERMS_CHANGED, and in its `data` the terms as they are now.
     */
    saveState: (novelId: string, state: StoredTerms, baseUpdatedAt: string | null) =>
        fetchApi<NovelTermsStateResponse>(`/novels/${novelId}/terms`, {
            method: 'PUT',
            body: JSON.stringify({ state, baseUpdatedAt }),
        }),

    addGalleryImage: (novelId: string, entryId: string, url: string) =>
        fetchApi<{ entryId: string; gallery: TermEntryGalleryItem[] }>(`/novels/${novelId}/terms/gallery`, {
            method: 'POST',
            body: JSON.stringify({ entryId, url }),
        }),

    addGalleryArtifactImage: (
        novelId: string,
        entryId: string,
        artifact: { sessionId: string; imagePath: string }
    ) =>
        fetchApi<{ entryId: string; gallery: TermEntryGalleryItem[] }>(`/novels/${novelId}/terms/gallery`, {
            method: 'POST',
            body: JSON.stringify({ entryId, artifact }),
        }),
}

// Prompts API (cross-novel, synced to server)
export interface Prompt {
    id: string
    name: string
    category: PromptCategory | string
    description: string | null
    messages: PromptMessage[]
    inputs: PromptInputDefinition[]
    /** Models the prompt runs on, in order; the first is the current one. */
    modelRefs: ModelRef[]
    /** Model sets the prompt is tagged with; their members are copied into modelRefs. */
    modelSetIds: string[]
    agentCallMode: PromptAgentCallMode
    history?: RevisionHistoryItem[]
    isNsfw: boolean
    sortOrder: number
    sourcePresetId: string | null
    sourcePresetRevision: number | null
    ownerId: string
    createdAt: string
    updatedAt: string
}

export interface Skill {
    id: string
    name: string
    description: string | null
    category: SkillCategory | string
    enabled: boolean
    content: string
    sourcePresetId: string | null
    sourcePresetRevision: number | null
    createdAt: string
    updatedAt: string
}

export interface SkillFileTreeNode {
    name: string
    path: string
    type: 'directory' | 'file'
    size?: number
    previewable?: boolean
    children?: SkillFileTreeNode[]
}

export interface Agent {
    id: string
    name: string
    enabled: boolean
    content: string
    sourcePresetId: string | null
    sourcePresetRevision: number | null
    createdAt: string
    updatedAt: string
}

export const promptApi = {
    list: (params?: { category?: PromptCategory }) => {
        const query = params?.category ? `?category=${encodeURIComponent(params.category)}` : ''
        return fetchApi<{ prompts: Prompt[] }>(`/prompts${query}`)
    },

    create: (data: {
        name: string
        category: PromptCategory
        description?: string
        messages?: PromptMessage[]
        inputs?: PromptInputDefinition[]
        isNsfw?: boolean
        modelRefs?: ModelRef[]
        modelSetIds?: string[]
        agentCallMode?: PromptAgentCallMode
    }) =>
        fetchApi<{ prompt: Prompt }>('/prompts', {
            method: 'POST',
            body: JSON.stringify({
                name: data.name,
                category: data.category,
                description: data.description ?? null,
                messages: data.messages,
                inputs: data.inputs,
                isNsfw: data.isNsfw,
                modelRefs: data.modelRefs,
                modelSetIds: data.modelSetIds,
                agentCallMode: data.agentCallMode,
            }),
        }),

    update: (
        id: string,
        updates: Partial<{
            name: string
            category: PromptCategory
            description: string | null
            messages: PromptMessage[]
            inputs: PromptInputDefinition[]
            sortOrder: number
            isNsfw: boolean
            modelRefs: ModelRef[]
            modelSetIds: string[]
            agentCallMode: PromptAgentCallMode
        }>
    ) =>
        fetchApi<{ prompt: Prompt }>(`/prompts/${id}`, {
            method: 'PUT',
            body: JSON.stringify(updates),
        }),

    // Model bindings are user-local: this works even on preset-sourced (read-only) prompts.
    // The server keeps only models that are on the user's connections.
    updateModelBindings: (id: string, bindings: { modelRefs?: ModelRef[]; modelSetIds?: string[] }) =>
        fetchApi<{ prompt: Prompt }>(`/prompts/${id}/model-bindings`, {
            method: 'PUT',
            body: JSON.stringify(bindings),
        }),

    delete: (id: string) =>
        fetchApi<{ ok: true }>(`/prompts/${id}`, { method: 'DELETE' }),

    clone: (id: string) =>
        fetchApi<{ prompt: Prompt }>(`/prompts/${id}/clone`, { method: 'POST' }),

    import: (data: {
        prompts: Array<{
            name: string
            category: PromptCategory
            description: string | null
            messages: PromptMessage[]
            inputs: PromptInputDefinition[]
            isNsfw?: boolean
            agentCallMode?: PromptAgentCallMode
        }>
        overwriteExisting?: boolean
    }) =>
        fetchApi<{ prompts: Prompt[] }>(`/prompts/import`, {
            method: 'POST',
            body: JSON.stringify(data),
    }),
}

export { DEFAULT_PROMPT_SELECTION_CATEGORIES }
export type { DefaultPromptSelectionCategory }

export type PromptDefaultSelection = {
    promptId: string
}

export interface BuiltinPromptPreset {
    presetId: string
    name: string
    description: string | null
    revision: number
    exportedAt: string
    promptCount: number
    promptCategories: Array<PromptCategory | string>
    /** Names of the prompts the preset ships, in order. */
    promptNames: string[]
    entryPromptName: string
    entryPromptCategory: PromptCategory | string
}

interface PromptPresetPublishResult {
    presetId: string
    revision: number
    preset: PromptPresetAssetV1
}

interface PromptPresetAssetV1 {
    schema: 'open-novel-writer/prompt-preset'
    version: 1
    metadata: {
        presetId: string
        name: string
        description: string | null
        revision: number
        exportedAt: string
    }
    bundle: PromptBundleV2
}

interface PromptPresetListResponse {
    authoringEnabled: boolean
    presets: BuiltinPromptPreset[]
}

export const promptDefaultsApi = {
    get: () =>
        fetchApi<{ defaults: Partial<Record<DefaultPromptSelectionCategory, PromptDefaultSelection>> }>('/prompt-defaults'),

    set: (category: DefaultPromptSelectionCategory, selection: PromptDefaultSelection | null) =>
        fetchApi<{ defaults: Partial<Record<DefaultPromptSelectionCategory, PromptDefaultSelection>> }>('/prompt-defaults', {
            method: 'PUT',
            body: JSON.stringify({
                category,
                promptId: selection?.promptId ?? null,
            }),
        }),
}

export const presetApi = {
    list: () => fetchApi<PromptPresetListResponse>('/presets'),

    clone: (presetId: string, data?: { overwriteExisting?: boolean }) =>
        fetchApi<{ presetId: string; prompts: Prompt[] }>(`/presets/${encodeURIComponent(presetId)}/clone`, {
            method: 'POST',
            body: JSON.stringify({
                ...(data?.overwriteExisting !== undefined ? { overwriteExisting: data.overwriteExisting } : {}),
            }),
        }),

    publish: (data: { promptId: string; presetId?: string; name: string; description?: string | null }) =>
        fetchApi<PromptPresetPublishResult>('/presets/publish', {
            method: 'POST',
            body: JSON.stringify({
                promptId: data.promptId,
                ...(data.presetId ? { presetId: data.presetId } : {}),
                name: data.name,
                description: data.description ?? null,
            }),
        }),

    update: (presetId: string, data: { promptId: string; name?: string; description?: string | null }) =>
        fetchApi<PromptPresetPublishResult>(`/presets/${encodeURIComponent(presetId)}`, {
            method: 'PUT',
            body: JSON.stringify({
                promptId: data.promptId,
                ...(data.name !== undefined ? { name: data.name } : {}),
                ...(data.description !== undefined ? { description: data.description } : {}),
            }),
        }),
}

export const skillApi = {
    list: (params?: { category?: SkillCategory }) => {
        const query = params?.category ? `?category=${encodeURIComponent(params.category)}` : ''
        return fetchApi<{ skills: Skill[] }>(`/skills${query}`)
    },

    create: (data: { name: string; category: SkillCategory }) =>
        fetchApi<{ skill: Skill }>('/skills', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    clone: (id: string) =>
        fetchApi<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}/clone`, {
            method: 'POST',
        }),

    update: (id: string, data: { content: string; category: SkillCategory }) =>
        fetchApi<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    setEnabled: (id: string, enabled: boolean) =>
        fetchApi<{ skill: Skill }>(`/skills/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ enabled }),
        }),

    delete: (id: string) =>
        fetchApi<{ ok: true }>(`/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    listFiles: (id: string) =>
        fetchApi<{ files: SkillFileTreeNode[] }>(`/skills/${encodeURIComponent(id)}/files`),

    readFile: (id: string, filePath: string) =>
        fetchApi<{ path: string; content: string; size: number }>(
            `/skills/${encodeURIComponent(id)}/files?path=${encodeURIComponent(filePath)}`
        ),
}

export const builtinSkillApi = {
    listEnabled: () => fetchApi<{ enabled: OptionalBuiltinSkill[] }>('/builtin-skills'),

    setEnabled: (name: OptionalBuiltinSkill, enabled: boolean) =>
        fetchApi<{ enabled: OptionalBuiltinSkill[] }>('/builtin-skills', {
            method: 'PATCH',
            body: JSON.stringify({ name, enabled }),
        }),
}

export interface BuiltinSkillPreset {
    presetId: string
    name: string
    description: string | null
    revision: number
    enabled: boolean
    exportedAt: string
    skillCount: number
    skillCategories: Array<SkillCategory | string>
    /** Names of the skills the preset ships, in order. */
    skillNames: string[]
    entrySkillName: string
    entrySkillCategory: SkillCategory | string
}

interface SkillPresetListResponse {
    authoringEnabled: boolean
    presets: BuiltinSkillPreset[]
}

interface SkillPresetPublishResult {
    presetId: string
    revision: number
    preset: SkillPresetAssetV1
}

export const skillPresetApi = {
    list: () => fetchApi<SkillPresetListResponse>('/skills/presets'),

    clone: (presetId: string, data?: { overwriteExisting?: boolean }) =>
        fetchApi<{ presetId: string; skills: Skill[] }>(`/skills/presets/${encodeURIComponent(presetId)}/clone`, {
            method: 'POST',
            body: JSON.stringify({
                ...(data?.overwriteExisting !== undefined ? { overwriteExisting: data.overwriteExisting } : {}),
            }),
        }),

    publish: (data: { skillId: string; name: string; description?: string | null; enabled?: boolean }) =>
        fetchApi<SkillPresetPublishResult>('/skills/presets/publish', {
            method: 'POST',
            body: JSON.stringify({
                skillId: data.skillId,
                name: data.name,
                description: data.description ?? null,
                ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
            }),
        }),

    update: (presetId: string, data: { skillId: string; name?: string; description?: string | null; enabled?: boolean }) =>
        fetchApi<SkillPresetPublishResult>(`/skills/presets/${encodeURIComponent(presetId)}`, {
            method: 'PUT',
            body: JSON.stringify({
                skillId: data.skillId,
                ...(data.name !== undefined ? { name: data.name } : {}),
                ...(data.description !== undefined ? { description: data.description } : {}),
                ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
            }),
        }),
}

export interface BuiltinAgentPreset {
    presetId: string
    name: string
    description: string | null
    revision: number
    exportedAt: string
}

interface AgentPresetListResponse {
    authoringEnabled: boolean
    presets: BuiltinAgentPreset[]
}

interface AgentPresetPublishResult {
    presetId: string
    revision: number
    preset: AgentPresetAssetV1
}

export const agentApi = {
    list: () =>
        fetchApi<{ agents: Agent[] }>('/agents'),

    create: (data: { name: string }) =>
        fetchApi<{ agent: Agent }>('/agents', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    clone: (id: string) =>
        fetchApi<{ agent: Agent }>(`/agents/${encodeURIComponent(id)}/clone`, {
            method: 'POST',
        }),

    update: (
        id: string,
        data: Partial<{
            name: string
            content: string
            enabled: boolean
        }>
    ) =>
        fetchApi<{ agent: Agent }>(`/agents/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    delete: (id: string) =>
        fetchApi<{ ok: true }>(`/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}

export const agentPresetApi = {
    list: () => fetchApi<AgentPresetListResponse>('/agents/presets'),

    clone: (presetId: string, data?: { overwriteExisting?: boolean }) =>
        fetchApi<{ presetId: string; agents: Agent[] }>(`/agents/presets/${encodeURIComponent(presetId)}/clone`, {
            method: 'POST',
            body: JSON.stringify({
                ...(data?.overwriteExisting !== undefined ? { overwriteExisting: data.overwriteExisting } : {}),
            }),
        }),

    publish: (data: { agentId: string; name: string; description?: string | null }) =>
        fetchApi<AgentPresetPublishResult>('/agents/presets/publish', {
            method: 'POST',
            body: JSON.stringify({
                agentId: data.agentId,
                name: data.name,
                description: data.description ?? null,
            }),
        }),

    update: (presetId: string, data: { agentId: string; name?: string; description?: string | null }) =>
        fetchApi<AgentPresetPublishResult>(`/agents/presets/${encodeURIComponent(presetId)}`, {
            method: 'PUT',
            body: JSON.stringify({
                agentId: data.agentId,
                ...(data.name !== undefined ? { name: data.name } : {}),
                ...(data.description !== undefined ? { description: data.description } : {}),
            }),
        }),
}

export const libraryCleanupApi = {
    /** Deletes the given items of a library, except any that turn out to be clones of a current official preset. */
    run: (kind: LibraryKind, ids: string[]) =>
        fetchApi<{ deletedIds: string[] }>('/library-cleanup', { method: 'POST', body: JSON.stringify({ kind, ids }) }),
}

// Upload API
export const uploadApi = {
    image: async (file: File): Promise<{ url: string; filename: string }> => {
        const token = useAuthStore.getState().token
        const formData = new FormData()
        formData.append('file', file)

        const response = await fetch(`${API_BASE}/upload/image`, {
            method: 'POST',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            body: formData,
        })

        if (!response.ok) {
            const error = await response.json().catch(() => ({ detail: 'Upload failed' }))
            throw new ApiError(response.status, error.detail, error)
        }

        return response.json()
    },
}

// Model sets: named lists of models, bound to prompts as a whole
export interface ModelSet {
    id: string
    name: string
    /** In order. */
    members: ModelRef[]
}

/** Fields the settings page sends when creating or saving a connection. The API key is only sent when changed. */
export type AgentConnectionInput = {
    name: string
    providerType: AgentConnectionType
    note?: string | null
    apiKey?: string
    /** Custom connections only. */
    baseUrl?: string
    api?: AgentCustomApi
    models?: AgentConnectionModels
    /** Ids of the models offered in pickers; the server keeps only ids the connection has. */
    shownModelIds: string[]
}

type ChatGptLoginAction =
    | { action: 'start'; method: ChatGptLoginMethod }
    | { action: 'code'; code: string }
    | { action: 'cancel' }
    | { action: 'signout' }

export interface AgentRateLimitWindow {
    usedPercent: number
    resetsAt?: number | null
    windowDurationMins?: number | null
}

export interface AgentRateLimits {
    credits?: {
        balance?: string | null
        hasCredits?: boolean
        unlimited?: boolean
    } | null
    planType?: string | null
    primary?: AgentRateLimitWindow | null
    secondary?: AgentRateLimitWindow | null
}

export const aiApi = {
    listModelSets: () => fetchApi<{ sets: ModelSet[] }>('/ai/model-sets'),

    createModelSet: (data: { name: string }) =>
        fetchApi<{ set: ModelSet }>('/ai/model-sets', { method: 'POST', body: JSON.stringify(data) }),

    renameModelSet: (setId: string, name: string) =>
        fetchApi<{ id: string }>(`/ai/model-sets/${encodeURIComponent(setId)}`, {
            method: 'PUT',
            body: JSON.stringify({ name }),
        }),

    /** Prompts tagged with the set lose the tag and the members no other tagged set has. */
    deleteModelSet: (setId: string) =>
        fetchApi<{ message: string }>(`/ai/model-sets/${encodeURIComponent(setId)}`, { method: 'DELETE' }),

    /** Replaces the members, in order. Prompts tagged with the set follow. */
    setModelSetMembers: (setId: string, members: ModelRef[]) =>
        fetchApi<{ ok: true }>(`/ai/model-sets/${encodeURIComponent(setId)}/members`, {
            method: 'PUT',
            body: JSON.stringify({ members: members.map(({ connectionId, modelId }) => ({ connectionId, modelId })) }),
        }),
}

/** The model picked for each job outside chat: embedding, reranker, image. */
export const modelPurposeApi = {
    get: () => fetchApi<{ purposes: Record<ModelPurposeName, ModelPurposeSetting | null> }>('/ai/model-purposes'),

    /** 400 when the connection cannot serve the purpose, or does not list the model as one for it. */
    set: (purpose: ModelPurposeName, setting: { connectionId: string; modelId: string; maxInputTokens?: number }) =>
        fetchApi<{ purpose: ModelPurposeSetting }>(`/ai/model-purposes/${encodeURIComponent(purpose)}`, {
            method: 'PUT',
            body: JSON.stringify(setting),
        }),

    remove: (purpose: ModelPurposeName) =>
        fetchApi<{ purpose: null }>(`/ai/model-purposes/${encodeURIComponent(purpose)}`, { method: 'DELETE' }),
}

export type { AgentSessionCategory }

export type AgentSessionCleanupResult = {
    deletedSessionIds: string[]
}

type AgentSessionStatus = 'idle' | 'running' | 'error'
export type AgentReasoningEffort = AgentThinkingLevel

export type AgentSessionMessage = AgentWorkMetadata & {
    id: string
    role: 'user' | 'assistant' | 'event'
    content: string
    kind?: string | null
    contextWindow?: AgentContextWindow | null
    attachments?: string[]
    jsonArtifacts?: string[]
    responseAnnotations?: AgentResponseAnnotation[]
    /**
     * On the last message of a failed turn (its error, or what a stopped retry left after it): when the
     * author retried the turn from there. The wait before is not work.
     */
    retriedAt?: string
    createdAt: string
}

type AgentTokenUsage = {
    inputTokens: number
    cachedInputTokens: number
    outputTokens: number
    reasoningOutputTokens: number
    totalTokens: number
}

/**
 * What fills the context, part by part. The parts are estimates, fitted so that the first six
 * come to the window's `usedTokens`.
 */
export type AgentContextBreakdown = {
    messages: number
    /** Definitions of the tools declared to the model. */
    tools: number
    /** ONW's opening and the working directory. */
    systemPrompt: number
    /** The list of skills the model can read. */
    skills: number
    /** ONW's built-in rules. */
    rules: number
    /** The author's enabled Agent. */
    agent: number
    /** Tokens kept free at the end of the window: automatic compaction starts once the rest is used. */
    compactionReserve: number
    /** What the definitions of the tools not loaded yet would take. */
    deferredTools: number
    toolCount: number
    deferredToolCount: number
    skillCount: number
}

export type AgentContextWindow = {
    usedTokens: number
    totalTokens: number
    usagePercent: number
    remainingTokens: number
    lastTokenUsage: AgentTokenUsage | null
    totalTokenUsage: AgentTokenUsage | null
    /** Absent on a window recorded before the parts were kept. */
    breakdown?: AgentContextBreakdown
}

export type AgentRunEvent = AgentWorkMetadata & {
    id: string
    kind: string
    title: string
    content: string
    attachments?: string[]
    jsonArtifacts?: string[]
    responseAnnotations?: AgentResponseAnnotation[]
    createdAt: string
}

export type AgentSessionStreamEvent =
    | { type: 'assistant_delta'; delta: string; id: string; createdAt: string }
    | { type: 'reasoning_delta'; id: string; delta: string; createdAt: string }
    | { type: 'event'; event: AgentRunEvent }
    | { type: 'user_input_request'; request: AgentUserInputRequest }
    | { type: 'user_input_resolved'; id: string }
    | { type: 'context_window'; contextWindow: AgentContextWindow }
    /** The provider refused or dropped the request and the run is waiting `delayMs` before trying again. */
    | { type: 'retry'; attempt: number; maxAttempts: number; delayMs: number; detail: string }
    | { type: 'done'; session: AgentSession }
    | { type: 'error'; session?: AgentSession; detail: string }

export type AgentSession = {
    continuationPanelId: string | null
    id: string
    category: AgentSessionCategory
    title: string | null
    titleManuallyEdited: boolean
    modelId: string
    reasoningEffort: AgentReasoningEffort
    connectionId: string | null
    draftContent: string
    draftAttachments: string[]
    draftArtifacts: AgentDraftArtifact[]
    status: AgentSessionStatus
    lastError: string | null
    unreadCompletionAt: string | null
    novelId: string
    ownerId: string
    createdAt: string
    updatedAt: string
    messages: AgentSessionMessage[]
    historyLoaded: boolean
    messageCount: number
    previewTitle: string
    previewText: string
    /**
     * When the running turn's live timer counts from (ISO), so a session known only from the list
     * can show it too; null when the session is not running or the time is unknown.
     */
    turnStartedAt: string | null
}

export type AgentSessionSummary = Omit<AgentSession, 'messages' | 'historyLoaded'>

export type AgentDraftArtifact = {
    fileName: string
    originalName: string
    size: number
}

async function readSseStream(
    response: Response,
    onEvent: (event: AgentSessionStreamEvent) => void
) {
    if (!response.body) throw new ApiError(response.status, 'Streaming response is not readable')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let eventName = 'message'
    let dataLines: string[] = []

    const dispatch = () => {
        if (dataLines.length === 0) return
        const data = JSON.parse(dataLines.join('\n')) as unknown
        if (eventName === 'reasoning_delta' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            if (typeof record.id === 'string' && typeof record.delta === 'string' && typeof record.createdAt === 'string') {
                onEvent({ type: 'reasoning_delta', id: record.id, delta: record.delta, createdAt: record.createdAt })
            }
        } else if (eventName === 'assistant_delta' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            if (typeof record.id === 'string' && typeof record.delta === 'string' && typeof record.createdAt === 'string') {
                onEvent({
                    type: 'assistant_delta',
                    delta: record.delta,
                    id: record.id,
                    createdAt: record.createdAt,
                })
            }
        } else if (eventName === 'event' && data && typeof data === 'object') {
            onEvent({ type: 'event', event: data as AgentRunEvent })
        } else if (eventName === 'context_window' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            onEvent({ type: 'context_window', contextWindow: record.contextWindow as AgentContextWindow })
        } else if (eventName === 'retry' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            if (typeof record.attempt === 'number' && typeof record.maxAttempts === 'number' && typeof record.delayMs === 'number') {
                onEvent({
                    type: 'retry',
                    attempt: record.attempt,
                    maxAttempts: record.maxAttempts,
                    delayMs: record.delayMs,
                    detail: typeof record.detail === 'string' ? record.detail : '',
                })
            }
        } else if (eventName === 'user_input_request' && data && typeof data === 'object') {
            onEvent({ type: 'user_input_request', request: (data as { request: AgentUserInputRequest }).request })
        } else if (eventName === 'user_input_resolved' && data && typeof data === 'object') {
            onEvent({ type: 'user_input_resolved', id: (data as { id: string }).id })
        } else if (eventName === 'done' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            onEvent({ type: 'done', session: record.session as AgentSession })
        } else if (eventName === 'error' && data && typeof data === 'object') {
            const record = data as Record<string, unknown>
            onEvent({
                type: 'error',
                session: record.session as AgentSession | undefined,
                detail: typeof record.detail === 'string' ? record.detail : 'Agent run failed.',
            })
        }
        eventName = 'message'
        dataLines = []
    }

    while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newlineIndex = buffer.indexOf('\n')
        while (newlineIndex >= 0) {
            const rawLine = buffer.slice(0, newlineIndex)
            buffer = buffer.slice(newlineIndex + 1)
            const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
            if (!line) {
                dispatch()
            } else if (line.startsWith('event:')) {
                eventName = line.slice('event:'.length).trim()
            } else if (line.startsWith('data:')) {
                dataLines.push(line.slice('data:'.length).trimStart())
            }
            newlineIndex = buffer.indexOf('\n')
        }
    }
    dispatch()
}

type AgentSessionStreamOptions = {
    signal?: AbortSignal
    onEvent: (event: AgentSessionStreamEvent) => void
}

/** POST to a session route that answers with a run's events, and read them as they come. */
async function postAgentSessionStream(
    sessionId: string,
    route: 'messages' | 'compact',
    body: Record<string, unknown>,
    options: AgentSessionStreamOptions
) {
    const token = useAuthStore.getState().token
    if (!token) throw new ApiError(401, 'Not authenticated - no token available')

    const response = await fetch(`${API_BASE}/agent/sessions/${encodeURIComponent(sessionId)}/${route}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: options.signal,
    })

    if (!response.ok) {
        if (response.status === 401) {
            useAuthStore.getState().logout()
        }
        const error = await response.json().catch(() => ({ detail: 'Unknown error' }))
        throw new ApiError(response.status, error.detail || 'Request failed', error)
    }

    await readSseStream(response, options.onEvent)
}

export const agentSessionApi = {
    list: (novelId: string) =>
        fetchApi<{ sessions: AgentSessionSummary[] }>(`/novels/${encodeURIComponent(novelId)}/agent/sessions`),

    get: (id: string) =>
        fetchApi<{ session: AgentSession }>(`/agent/sessions/${encodeURIComponent(id)}`),

    getMessage: (sessionId: string, messageId: string) =>
        fetchApi<{ message: AgentSessionMessage }>(`/agent/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`),

    create: (
        novelId: string,
        data?: {
            id?: string
            category?: AgentSessionCategory
            title?: string | null
            titleManuallyEdited?: boolean
            modelId?: string
            reasoningEffort?: AgentReasoningEffort
            /** With modelId and reasoningEffort: the session's model. Omitted: the new-session default. */
            connectionId?: string
            draftContent?: string
            draftAttachments?: string[]
            draftArtifacts?: AgentDraftArtifact[]
            /** For `chapter_operation` sessions: the skill to pre-assemble a prompt artifact for. */
            skillId?: string
            /** For `chapter_continuation` sessions: the inline panel + its already-resolved prompt. */
            chapterId?: string
            panelId?: string
        }
    ) =>
        fetchApi<{ session: AgentSession; agentSessionCleanup: AgentSessionCleanupResult }>(`/novels/${encodeURIComponent(novelId)}/agent/sessions`, {
            method: 'POST',
            body: JSON.stringify(data ?? {}),
        }),

    update: (
        id: string,
        data: Partial<{
            title: string | null
            titleManuallyEdited: boolean
            connectionId: string
            modelId: string
            reasoningEffort: AgentReasoningEffort
            draftContent: string
            draftAttachments: string[]
            draftArtifacts: AgentDraftArtifact[]
        }>
    ) =>
        fetchApi<{ session: AgentSession }>(`/agent/sessions/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify(data),
        }),

    /** Deleting undoes the manuscript changes the session left for review; `chapters` are the ones that rewrote. */
    delete: (id: string) =>
        fetchApi<{ ok: true; undoneEdits: number; keptEdits: number; chapters: ManuscriptEditChapterContent[] }>(`/agent/sessions/${encodeURIComponent(id)}`, {
            method: 'DELETE',
        }),

    markCompletionRead: (id: string, completedAt: string) =>
        fetchApi<{ ok: true }>(`/agent/sessions/${encodeURIComponent(id)}/read-completion`, {
            method: 'POST',
            body: JSON.stringify({ completedAt }),
        }),

    uploadArtifact: async (id: string, file: File) => {
        const token = useAuthStore.getState().token
        if (!token) throw new ApiError(401, 'Not authenticated - no token available')
        const form = new FormData()
        form.set('file', file)
        const response = await fetch(`${API_BASE}/agent/sessions/${encodeURIComponent(id)}/artifacts`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: form,
        })
        if (!response.ok) {
            if (response.status === 401) useAuthStore.getState().logout()
            const error = await response.json().catch(() => ({ detail: 'Unknown error' }))
            throw new ApiError(response.status, error.detail || 'Artifact upload failed', error)
        }
        return response.json() as Promise<{
            artifact: { fileName: string; originalName: string; size: number }
        }>
    },

    listUserInputRequests: (sessionId: string) =>
        fetchApi<{ requests: AgentUserInputRequest[] }>(`/agent/sessions/${encodeURIComponent(sessionId)}/questions`),

    answerUserInput: (sessionId: string, requestId: string, response: AgentUserInputResponse) =>
        fetchApi<{ ok: true }>(`/agent/sessions/${encodeURIComponent(sessionId)}/questions`, {
            method: 'POST',
            body: JSON.stringify({ requestId, ...response }),
        }),

    steerMessage: (
        id: string,
        content: string,
        attachments?: string[],
        responseAnnotations?: AgentResponseAnnotation[],
        artifactFiles?: string[]
    ) =>
        fetchApi<{ ok: true }>(`/agent/sessions/${encodeURIComponent(id)}/steer`, {
            method: 'POST',
            body: JSON.stringify({ content, attachments, responseAnnotations, artifactFiles }),
        }),

    stop: (id: string) =>
        fetchApi<{ ok: true; session: AgentSession }>(`/agent/sessions/${encodeURIComponent(id)}/stop`, {
            method: 'POST',
        }),

    streamMessage: (
        id: string,
        content: string,
        options: AgentSessionStreamOptions & {
            messageId: string
            skillIds?: string[]
            attachments?: string[]
            artifactFiles?: string[]
            responseAnnotations?: AgentResponseAnnotation[]
        }
    ) =>
        postAgentSessionStream(id, 'messages', {
            messageId: options.messageId,
            content,
            skillIds: options.skillIds,
            attachments: options.attachments,
            artifactFiles: options.artifactFiles,
            responseAnnotations: options.responseAnnotations,
        }, options),

    /** Run the turn the session ended on with a failure again, with the message it already has. */
    streamRetry: (id: string, options: AgentSessionStreamOptions) =>
        postAgentSessionStream(id, 'messages', { retry: true }, options),

    streamCompaction: (id: string, options: AgentSessionStreamOptions) =>
        postAgentSessionStream(id, 'compact', { stream: true }, options),
}

type ContinuationDraft = {
    panelId: string
    novelId: string
    chapterId: string
    agentSessionId: string | null
    promptSnapshotJson: string | null
    content: string
    planning: string
    /** What the model reasoned in the run that wrote the draft. */
    reasoning: string
    updatedBy: string
    updatedAt: string
}

export const continuationDraftApi = {
    get: (panelId: string) =>
        fetchApi<{ draft: ContinuationDraft | null }>(`/continuation-drafts/${encodeURIComponent(panelId)}`),

    save: (
        panelId: string,
        data: {
            novelId: string
            chapterId: string
            content: string
            planning?: string
            reasoning?: string
            updatedBy?: 'user' | 'model' | 'agent'
            agentSessionId?: string | null
            promptSnapshotJson?: string
        }
    ) =>
        fetchApi<{ draft: ContinuationDraft }>(`/continuation-drafts/${encodeURIComponent(panelId)}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    delete: (panelId: string) =>
        fetchApi<{ ok: true; deletedAgentSessionId: string | null; chapters: ManuscriptEditChapterContent[] }>(
            `/continuation-drafts/${encodeURIComponent(panelId)}`,
            { method: 'DELETE' }
        ),
}

export const agentConnectionApi = {
    /** Every connection, Pi's catalogs for the built-in types, and the new-session defaults. */
    listConnections: () =>
        fetchApi<{
            connections: AgentConnectionSummary[]
            catalogs: Record<AgentBuiltinConnectionType, AgentCatalogModel[]>
            defaultModels: AgentDefaultModels
        }>('/agent/connections'),

    createConnection: (data: AgentConnectionInput) =>
        fetchApi<{ connection: AgentConnectionSummary }>('/agent/connections', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    updateConnection: (id: string, data: AgentConnectionInput) =>
        fetchApi<{ connection: AgentConnectionSummary }>(`/agent/connections/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify(data),
        }),

    deleteConnection: (id: string) =>
        fetchApi<{ message: string }>(`/agent/connections/${encodeURIComponent(id)}`, {
            method: 'DELETE',
        }),

    getChatGptLogin: (id: string) =>
        fetchApi<{ connection: AgentConnectionSummary; login: ChatGptLoginStatus | null }>(`/agent/connections/${encodeURIComponent(id)}/auth`),

    chatGptLogin: (id: string, action: ChatGptLoginAction) =>
        fetchApi<{ connection: AgentConnectionSummary; login: ChatGptLoginStatus | null }>(`/agent/connections/${encodeURIComponent(id)}/auth`, {
            method: 'POST',
            body: JSON.stringify(action),
        }),

    /** ChatGPT plan, 5-hour and weekly windows, credits. `fresh` skips the server's one-minute cache. */
    getUsage: (id: string, options: { fresh?: boolean } = {}) =>
        fetchApi<{ usage: AgentRateLimits }>(`/agent/connections/${encodeURIComponent(id)}/usage${options.fresh ? '?fresh=1' : ''}`),

    /**
     * Every connection's models, grouped, and the new-session defaults. Hidden models are included
     * with `shown: false`; the embedding and reranker models are left out.
     */
    listModels: () =>
        fetchApi<{ groups: AgentConnectionModelGroup[]; defaultModels: AgentDefaultModels }>('/agent/models'),

    /** Models the upstream service offers. Key, endpoint and protocol fall back to the stored connection. */
    fetchUpstreamModels: (data: {
        connectionId?: string
        providerType: AgentConnectionType
        apiKey?: string
        baseUrl?: string
        api?: AgentCustomApi
    }) =>
        fetchApi<{ models: AgentUpstreamModel[] }>('/agent/models', {
            method: 'POST',
            body: JSON.stringify(data),
        }),

    /** Set a category's new-session default; null makes a chapter category follow general again. */
    setDefaultModel: (category: AgentSessionCategory, choice: AgentModelChoice | null) =>
        fetchApi<{ defaultModels: AgentDefaultModels }>('/agent/default-model', {
            method: 'PUT',
            body: JSON.stringify({ category, choice }),
        }),
}
