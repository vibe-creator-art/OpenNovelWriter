import type { PromptAgentCallMode, PromptCategory, PromptMessage } from '@/lib/prompts'
import type { PromptInputDefinition } from '@/lib/prompt-inputs'
import { extractStringArgCallsFromMessages } from '@/lib/prompt-template'
import { scanTemplate } from '@/lib/prompt-template-scan'

export const PROMPT_BUNDLE_CLIPBOARD_PREFIX = 'ONW_PROMPT_BUNDLE:'

/** Bundles of an older format are refused: their templates and content selections do not fit this one. */
export const PROMPT_BUNDLE_VERSION = 2

export type PromptBundlePromptV2 = {
    name: string
    category: PromptCategory
    description: string | null
    messages: PromptMessage[]
    inputs: PromptInputDefinition[]
    isNsfw?: boolean
    agentCallMode?: PromptAgentCallMode
}

export type PromptBundleV2 = {
    schema: 'open-novel-writer/prompt-bundle'
    version: typeof PROMPT_BUNDLE_VERSION
    exportedAt: string
    entryName: string
    prompts: PromptBundlePromptV2[]
}

export type PromptBundleParseResult =
    | { ok: true; bundle: PromptBundleV2 }
    | { ok: false; detail: string; code?: 'outdated_version' }

export function toPromptNameKey(name: string) {
    return name.trim().toLowerCase()
}

export function serializePromptBundle(bundle: PromptBundleV2) {
    return `${PROMPT_BUNDLE_CLIPBOARD_PREFIX}\n${JSON.stringify(bundle, null, 2)}`
}

export function serializePromptBundleJson(bundle: PromptBundleV2) {
    return JSON.stringify(bundle, null, 2)
}

function safeJsonParse(value: string): unknown {
    try {
        return JSON.parse(value)
    } catch {
        return null
    }
}

function parsePromptBundleFromJsonValue(parsed: unknown): PromptBundleParseResult {
    if (!parsed || typeof parsed !== 'object') return { ok: false, detail: 'Invalid prompt bundle JSON' }

    const obj = parsed as Record<string, unknown>
    if (obj.schema !== 'open-novel-writer/prompt-bundle') return { ok: false, detail: 'Unsupported prompt bundle schema' }
    if (typeof obj.version === 'number' && obj.version < PROMPT_BUNDLE_VERSION) {
        return {
            ok: false,
            code: 'outdated_version',
            detail: `Prompt bundle format ${obj.version} is from before scenes became chapters; this version reads format ${PROMPT_BUNDLE_VERSION} only`,
        }
    }
    if (obj.version !== PROMPT_BUNDLE_VERSION) return { ok: false, detail: 'Unsupported prompt bundle version' }
    if (typeof obj.entryName !== 'string' || !obj.entryName.trim()) return { ok: false, detail: 'Invalid entryName' }
    if (!Array.isArray(obj.prompts) || obj.prompts.length === 0) return { ok: false, detail: 'Bundle has no prompts' }

    return { ok: true, bundle: obj as PromptBundleV2 }
}

export function parsePromptBundle(value: unknown): PromptBundleParseResult {
    return parsePromptBundleFromJsonValue(value)
}

export function parsePromptBundleFromText(text: string): PromptBundleParseResult {
    const raw = text.trim()
    if (!raw) return { ok: false, detail: 'Text is empty' }

    if (raw.startsWith(PROMPT_BUNDLE_CLIPBOARD_PREFIX)) {
        const json = raw.slice(PROMPT_BUNDLE_CLIPBOARD_PREFIX.length).trim()
        const parsed = safeJsonParse(json)
        return parsePromptBundleFromJsonValue(parsed)
    }

    const parsed = safeJsonParse(raw)
    return parsePromptBundleFromJsonValue(parsed)
}

export function extractIncludeNamesFromMessages(messages: PromptMessage[]) {
    const names = extractStringArgCallsFromMessages(messages, 'include')
    const seen = new Set<string>()
    const unique: string[] = []
    for (const name of names) {
        const trimmed = (name ?? '').trim()
        if (!trimmed) continue
        const key = toPromptNameKey(trimmed)
        if (!key || seen.has(key)) continue
        seen.add(key)
        unique.push(trimmed)
    }
    return unique
}

export type FlattenIncludesResult = {
    text: string
    missing: string[]
    cycles: string[]
    depthExceeded: boolean
    /** Components read with `from … import`: their variables cannot be written in place, so the text cannot be flattened. */
    imports: string[]
}

/**
 * Writes each `{% include "…" %}` tag as the component's text, trimmed as the engine trims an included output.
 * Only tags are read, never text, comments, strings or raw blocks.
 */
export function flattenIncludesInText(params: {
    text: string
    resolveInclude: (name: string) => string | null | undefined
    maxDepth?: number
}): FlattenIncludesResult {
    const maxDepth = params.maxDepth ?? 10
    const missing = new Set<string>()
    const cycles = new Set<string>()
    const imports = new Set<string>()
    let depthExceeded = false

    const inline = (name: string, depth: number, stack: string[]) => {
        const key = toPromptNameKey(name)
        if (stack.includes(key)) {
            cycles.add(name)
            return ''
        }
        if (depth >= maxDepth) {
            depthExceeded = true
            return ''
        }
        const included = params.resolveInclude(name)
        if (included == null) {
            missing.add(name)
            return ''
        }
        return visit(included, depth + 1, [...stack, key]).trim()
    }

    const visit = (text: string, depth: number, stack: string[]): string => {
        let result = ''
        let copied = 0
        for (const piece of scanTemplate(text).pieces) {
            if (piece.kind !== 'tag' || piece.tag.kind !== 'block' || !piece.tag.closed) continue
            const nameToken = piece.tag.tokens[1]
            const name = nameToken?.type === 'string' ? nameToken.value.trim() : ''
            if (!name) continue
            if (piece.tag.name === 'from') imports.add(name)
            if (piece.tag.name !== 'include') continue
            result += text.slice(copied, piece.start) + inline(name, depth, stack)
            copied = piece.end
        }
        return result + text.slice(copied)
    }

    const text = visit(params.text ?? '', 0, [])
    return {
        text,
        missing: [...missing],
        cycles: [...cycles],
        depthExceeded,
        imports: [...imports],
    }
}
