/**
 * A model is named by its connection and its id on that connection. Prompt bindings, model sets,
 * model pickers, the single-turn runner and the Agent's run_llm tool all use this one form.
 */

import type { AgentConnectionType, AgentThinkingLevel } from '@/lib/agent-models'

export type ModelRef = { connectionId: string; modelId: string }

/** `connectionId:modelId`. Connection ids hold no colon, so the first colon ends the connection id. */
export function modelRefKey(ref: ModelRef) {
    return `${ref.connectionId}:${ref.modelId}`
}

export function parseModelRefKey(key: unknown): ModelRef | null {
    if (typeof key !== 'string') return null
    const index = key.indexOf(':')
    if (index <= 0 || index === key.length - 1) return null
    return { connectionId: key.slice(0, index), modelId: key.slice(index + 1) }
}

export function sameModelRef(a: ModelRef | null | undefined, b: ModelRef | null | undefined) {
    return Boolean(a && b && a.connectionId === b.connectionId && a.modelId === b.modelId)
}

export function normalizeModelRef(value: unknown): ModelRef | null {
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    const connectionId = typeof record.connectionId === 'string' ? record.connectionId.trim() : ''
    const modelId = typeof record.modelId === 'string' ? record.modelId.trim() : ''
    if (!connectionId || !modelId || connectionId.includes(':')) return null
    return { connectionId, modelId }
}

/** The refs of a list in order, without invalid entries and repeats. */
export function normalizeModelRefs(value: unknown): ModelRef[] {
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    const refs: ModelRef[] = []
    for (const item of value) {
        const ref = normalizeModelRef(item)
        if (!ref) continue
        const key = modelRefKey(ref)
        if (seen.has(key)) continue
        seen.add(key)
        refs.push(ref)
    }
    return refs
}

export function parseModelRefsJson(json: string | null | undefined): ModelRef[] {
    try {
        return normalizeModelRefs(JSON.parse(json || '[]'))
    } catch {
        return []
    }
}

/**
 * The key as written in a `[label](model:TOKEN)` mention and passed to run_llm: the model id is
 * percent-encoded where a Markdown link target would break (spaces, brackets, percent signs).
 */
export function encodeModelRefToken(ref: ModelRef) {
    const modelId = encodeURIComponent(ref.modelId)
        .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
        .replace(/%2F/gi, '/')
        .replace(/%3A/gi, ':')
        .replace(/%40/gi, '@')
    return `${ref.connectionId}:${modelId}`
}

export function decodeModelRefToken(token: unknown): ModelRef | null {
    const ref = parseModelRefKey(typeof token === 'string' ? token.trim() : token)
    if (!ref) return null
    try {
        return { connectionId: ref.connectionId, modelId: decodeURIComponent(ref.modelId) }
    } catch {
        return ref
    }
}

/** A model a picker can offer: one model of one ready connection. */
export type ModelOption = ModelRef & {
    /** modelRefKey of this option. */
    key: string
    name: string
    connectionName: string
    providerType: AgentConnectionType
    contextWindow: number
    thinkingLevels: AgentThinkingLevel[]
    imageInput: boolean
    /** false: the user hid the model; pickers leave it out. */
    shown: boolean
}

/** How a model is named outside the interface (Agent tool results, attachments): "GPT-6 · Zenmux". */
export function formatModelLabel(modelName: string, connectionName: string) {
    return `${modelName} · ${connectionName}`
}
