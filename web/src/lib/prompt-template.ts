import type { PromptMessage } from '@/lib/prompts'
import { scanTemplate, type TemplateCodeToken, type TemplateTag } from '@/lib/prompt-template-scan'

// These helpers read the template's tags, never its text, comments, strings or raw blocks, and keep working
// while a template is half-written. A tag still being typed (not closed yet) is not read.

export type PromptTemplateReferenceKind = 'include' | 'input'

function templateTags(text: string): TemplateTag[] {
    return scanTemplate(text ?? '').pieces.flatMap((piece) => (piece.kind === 'tag' && piece.tag.closed ? [piece.tag] : []))
}

function stringAt(tokens: TemplateCodeToken[], index: number) {
    const token = tokens[index]
    return token?.type === 'string' ? token.value.trim() : ''
}

/** Component names used by `{% include "…" %}` and `{% from "…" import … %}`, in order. */
export function extractNunjucksIncludeNamesFromText(text: string) {
    return templateTags(text).flatMap((tag) => {
        if (tag.kind !== 'block' || (tag.name !== 'include' && tag.name !== 'from')) return []
        const name = stringAt(tag.tokens, 1)
        return name ? [name] : []
    })
}

/** Input names read as `inputs.name` or `inputs["name"]`, in order. */
function extractInputNamesFromText(text: string) {
    return templateTags(text).flatMap((tag) => tag.tokens.flatMap((token, index, tokens) => {
        if (token.type !== 'symbol' || token.value !== 'inputs') return []
        const previous = tokens[index - 1]
        if (previous?.type === 'operator' && previous.value === '.') return []
        const next = tokens[index + 1]
        const name = next?.type === 'operator' && next.value === '.' && tokens[index + 2]?.type === 'symbol'
            ? tokens[index + 2].value.trim()
            : next?.type === 'left-bracket' && tokens[index + 3]?.type === 'right-bracket' ? stringAt(tokens, index + 2) : ''
        return name ? [name] : []
    }))
}

export function extractStringArgCallsFromMessages(messages: PromptMessage[], kind: PromptTemplateReferenceKind): string[] {
    const extract = kind === 'include' ? extractNunjucksIncludeNamesFromText : extractInputNamesFromText
    return (messages ?? []).flatMap((message) => extract(typeof message.content === 'string' ? message.content : ''))
}

export function countStringArgCallsFromMessages(messages: PromptMessage[], kind: PromptTemplateReferenceKind): Map<string, number> {
    const counts = new Map<string, number>()
    for (const name of extractStringArgCallsFromMessages(messages, kind)) counts.set(name, (counts.get(name) ?? 0) + 1)
    return counts
}

export function collectIncludedComponentPrompts<T extends { name: string; messages: PromptMessage[] }>(params: {
    rootMessages: PromptMessage[]
    resolveComponentByNameKey: (nameKey: string) => T | null
    maxDepth?: number
}) {
    const maxDepth = params.maxDepth ?? 5
    const included: Array<{ name: string; prompt: T }> = []
    const invalidIncludes: string[] = []
    const seen = new Set<string>()

    const walk = (messages: PromptMessage[], depth: number, stack: string[]) => {
        if (depth > maxDepth) return
        for (const rawName of extractStringArgCallsFromMessages(messages ?? [], 'include')) {
            const key = rawName.trim().toLowerCase()
            if (!key) continue
            if (stack.includes(key)) {
                invalidIncludes.push(rawName)
                continue
            }
            const prompt = params.resolveComponentByNameKey(key)
            if (!prompt) {
                invalidIncludes.push(rawName)
                continue
            }
            if (!seen.has(key)) {
                seen.add(key)
                included.push({ name: prompt.name, prompt })
            }
            walk(prompt.messages ?? [], depth + 1, [...stack, key])
        }
    }

    walk(params.rootMessages ?? [], 0, [])

    const invalidUnique: string[] = []
    const invalidSeen = new Set<string>()
    for (const raw of invalidIncludes) {
        const key = raw.trim().toLowerCase()
        if (!key || invalidSeen.has(key)) continue
        invalidSeen.add(key)
        invalidUnique.push(raw.trim())
    }

    return { included, invalidIncludes: invalidUnique }
}
