import {
    findFencedLines,
    normalizeLineEndings,
    scanTemplate,
    splitTemplateLines,
    type TemplateLine,
} from '@/lib/prompt-template-scan'
import type { PromptTemplateIssue } from '@/lib/prompt-template-types'
import { validatePromptTemplate } from '@/lib/prompt-template-validate'

const INDENT = '\t'
const XML_TAG_RE = /<\s*(\/)?([A-Za-z][A-Za-z0-9:_-]*)(?:\s[^<>]*?)?\s*(\/?)>/g
const OPENING_TAGS = new Set(['if', 'raw', 'verbatim'])
const BRANCH_TAGS = new Set(['elif', 'else'])
const CLOSING_TAGS = new Set(['endif', 'endset', 'endraw', 'endverbatim'])

type StructuralToken = {
    offset: number
    action: 'open' | 'close' | 'branch'
}

/**
 * Indents by block and XML depth, drops whitespace at the ends of lines and collapses blank lines. It only
 * touches whitespace the engine does not output (section 4 of the template rules), so the rendered prompt
 * stays the same. Raw blocks, code fences and the inside of tags are left as they are.
 */
export function formatPromptTemplate(source: string): string {
    const text = normalizeLineEndings(source)
    if (getPromptTemplateSyntaxError(text)) return source
    const lines = splitTemplateLines(scanTemplate(text))
    const fenced = findFencedLines(text, lines)
    const formatted: string[] = []
    let depth = 0
    let blankPending = false

    lines.forEach((line, index) => {
        const verbatim = fenced[index] || line.startsInRaw
        const tokens = structuralTokens(text, line, !verbatim)
        if (!verbatim && isBlankLine(text, line)) {
            blankPending = true
            return
        }
        if (blankPending && formatted.length > 0) formatted.push('')
        blankPending = false
        formatted.push(verbatim ? text.slice(line.start, line.end) : INDENT.repeat(lineDepth(text, line, depth, tokens)) + trimLine(text, line))
        depth = nextDepth(depth, tokens)
    })

    return formatted.join('\n')
}

/** The first problem that keeps the template from being read, or null. Formatting needs a readable template. */
export function getPromptTemplateSyntaxError(source: string): PromptTemplateIssue | null {
    const { errors } = validatePromptTemplate({ texts: [source], resolveInclude: () => null, component: true })
    return errors.find((error) => error.type === 'syntax') ?? null
}

function isBlankLine(source: string, line: TemplateLine) {
    return line.fragments.every((fragment) => fragment.kind === 'text' && !/\S/.test(source.slice(fragment.start, fragment.end)))
}

function trimLine(source: string, line: TemplateLine) {
    let text = source.slice(line.start, line.end)
    if (line.fragments[0]?.kind === 'text') text = text.replace(/^\s+/, '')
    if (line.fragments.at(-1)?.kind === 'text') text = text.replace(/\s+$/, '')
    return text
}

function structuralTokens(source: string, line: TemplateLine, withXml: boolean) {
    const tokens: StructuralToken[] = []
    for (const fragment of line.fragments) {
        if (fragment.kind !== 'tag' || fragment.tag.kind !== 'block') continue
        const { name, tokens: code } = fragment.tag
        const offset = fragment.start - line.start
        const capture = name === 'set' && !code.some((token) => token.type === 'operator' && token.value === '=')
        if (OPENING_TAGS.has(name) || capture) tokens.push({ offset, action: 'open' })
        else if (BRANCH_TAGS.has(name)) tokens.push({ offset, action: 'branch' })
        else if (CLOSING_TAGS.has(name)) tokens.push({ offset, action: 'close' })
    }
    if (withXml) tokens.push(...xmlTokens(source, line))
    return tokens.sort((left, right) => left.offset - right.offset)
}

/** XML-like tags count only on a line that holds nothing else but template tags. */
function xmlTokens(source: string, line: TemplateLine): StructuralToken[] {
    const masked = line.fragments.map((fragment) => {
        const text = source.slice(fragment.start, fragment.end)
        return fragment.kind === 'tag' ? ' '.repeat(text.length) : text
    }).join('')
    if (!masked.trim() || masked.replace(XML_TAG_RE, '').trim()) return []
    return [...masked.matchAll(XML_TAG_RE)]
        .filter((match) => !match[3])
        .map((match) => ({ offset: match.index ?? 0, action: match[1] ? 'close' : 'open' }))
}

function lineDepth(source: string, line: TemplateLine, depth: number, tokens: StructuralToken[]) {
    const [first] = tokens
    if (!first || source.slice(line.start, line.start + first.offset).trim()) return depth
    return first.action === 'open' ? depth : Math.max(0, depth - 1)
}

function nextDepth(depth: number, tokens: StructuralToken[]) {
    let next = depth
    for (const token of tokens) {
        if (token.action === 'open') next += 1
        else if (token.action === 'close') next = Math.max(0, next - 1)
    }
    return next
}
