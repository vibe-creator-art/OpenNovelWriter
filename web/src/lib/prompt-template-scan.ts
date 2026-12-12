import { lexNunjucks, type NunjucksToken } from '@/lib/prompt-template-nunjucks'

export type TemplateCodeToken = {
    type: string
    value: string
    start: number
    end: number
}

export type TemplateTag = {
    kind: 'block' | 'variable' | 'comment'
    start: number
    end: number
    /** A block tag's first word (`if`, `endset`, …); '' for other tags. */
    name: string
    /** The code between the delimiters, without whitespace tokens. */
    tokens: TemplateCodeToken[]
    closed: boolean
}

export type TemplatePiece =
    | { kind: 'text' | 'raw'; start: number; end: number }
    | { kind: 'tag'; start: number; end: number; tag: TemplateTag }

export type TemplateScanError = {
    message: string
    offset: number
}

export type TemplateScan = {
    source: string
    pieces: TemplatePiece[]
    /** The first thing that could not be read. The pieces still cover the whole source. */
    error: TemplateScanError | null
}

/** A source line as the whitespace rules see it: tags spanning several lines join them into one. */
export type TemplateLine = {
    start: number
    /** Where the line's `\n` is, or the source length. */
    end: number
    fragments: TemplatePiece[]
    /** The line begins inside a raw block's content. */
    startsInRaw: boolean
}

type ScanStep = {
    next: number | null
    error: TemplateScanError | null
}

const RAW_TAG_NAMES = new Set(['raw', 'verbatim'])
const CODE_FENCE_RE = /^\s*(`{3,}|~{3,})/

export function normalizeLineEndings(text: string) {
    return text.replace(/\r\n?/g, '\n')
}

export function scanTemplate(source: string): TemplateScan {
    const pieces: TemplatePiece[] = []
    let error: TemplateScanError | null = null
    let offset: number | null = 0
    while (offset !== null && offset < source.length) {
        const step = scanFrom(source, offset, pieces)
        error ??= step.error
        offset = step.next
    }
    return { source, pieces, error }
}

function scanFrom(source: string, base: number, pieces: TemplatePiece[]): ScanStep {
    const tokenizer = lexNunjucks(source.slice(base))
    let open: TemplateTag | null = null
    for (;;) {
        const start = base + tokenizer.index
        let token: NunjucksToken | null
        try {
            token = tokenizer.nextToken()
        } catch (thrown) {
            return recoverFromLexError(source, start, base + tokenizer.index, thrown, open, pieces)
        }
        if (!token) break
        const end = base + tokenizer.index

        if (open) {
            if (token.type === 'whitespace') continue
            if (token.type === 'block-end' || token.type === 'variable-end') {
                const tag: TemplateTag = { ...open, end, closed: true }
                pieces.push({ kind: 'tag', start: tag.start, end, tag })
                open = null
                if (tag.kind === 'block' && tag.tokens.length === 1 && RAW_TAG_NAMES.has(tag.name)) {
                    return scanRawContent(source, end, tag.name, pieces)
                }
                continue
            }
            open.tokens.push({ type: token.type, value: tokenText(token), start, end })
            if (open.kind === 'block' && open.tokens.length === 1 && token.type === 'symbol') open.name = String(token.value)
            continue
        }

        if (token.type === 'block-start' || token.type === 'variable-start') {
            open = { kind: token.type === 'block-start' ? 'block' : 'variable', start, end: start, name: '', tokens: [], closed: false }
        } else if (token.type === 'comment') {
            pieces.push({ kind: 'tag', start, end, tag: { kind: 'comment', start, end, name: '', tokens: [], closed: true } })
        } else if (end > start) {
            pieces.push({ kind: 'text', start, end })
        }
    }
    if (open) pieces.push({ kind: 'tag', start: open.start, end: source.length, tag: { ...open, end: source.length } })
    return { next: null, error: null }
}

function recoverFromLexError(
    source: string,
    start: number,
    at: number,
    thrown: unknown,
    open: TemplateTag | null,
    pieces: TemplatePiece[]
): ScanStep {
    const message = thrown instanceof Error ? thrown.message : String(thrown)
    if (open) {
        pieces.push({ kind: 'tag', start: open.start, end: source.length, tag: { ...open, end: source.length } })
        return { next: null, error: { message, offset: open.start } }
    }
    // A stray `#}` in text: keep it as text and read on, so the helpers still see the tags after it.
    if (source.startsWith('#}', at)) {
        pieces.push({ kind: 'text', start, end: at + 2 })
        return { next: at + 2, error: { message, offset: at } }
    }
    if (source.startsWith('{#', start)) {
        const tag: TemplateTag = { kind: 'comment', start, end: source.length, name: '', tokens: [], closed: false }
        pieces.push({ kind: 'tag', start, end: source.length, tag })
        return { next: null, error: { message, offset: start } }
    }
    pieces.push({ kind: 'text', start, end: source.length })
    return { next: null, error: { message, offset: start } }
}

function tokenText(token: NunjucksToken) {
    if (token.type !== 'regex') return String(token.value)
    const { body, flags } = token.value as { body: string; flags: string }
    return `r/${body}/${flags}`
}

function scanRawContent(source: string, from: number, name: string, pieces: TemplatePiece[]): ScanStep {
    const close = findRawEnd(source, from, name)
    if (close < 0) {
        if (from < source.length) pieces.push({ kind: 'raw', start: from, end: source.length })
        return { next: null, error: { message: `expected end${name}, got end of file`, offset: from } }
    }
    if (close > from) pieces.push({ kind: 'raw', start: from, end: close })
    return { next: close, error: null }
}

/** Finds the tag that closes a raw block the way Nunjucks' parser does; returns where that tag starts, or -1. */
function findRawEnd(source: string, from: number, name: string) {
    const pattern = new RegExp(`([\\s\\S]*?){%\\s*(${name}|end${name})\\s*(?=%})%}`)
    let level = 1
    let position = from
    for (;;) {
        const match = pattern.exec(source.slice(position))
        if (!match) return -1
        const tagStart = position + match[1].length
        position += match[0].length
        level += match[2] === name ? 1 : -1
        if (level === 0) return tagStart
    }
}

export function splitTemplateLines(scan: TemplateScan): TemplateLine[] {
    const { source } = scan
    const lines: TemplateLine[] = []
    let current: TemplateLine = { start: 0, end: 0, fragments: [], startsInRaw: false }
    for (const piece of scan.pieces) {
        if (piece.kind === 'tag') {
            current.fragments.push(piece)
            continue
        }
        let from = piece.start
        for (let at = from; at < piece.end; at += 1) {
            if (source[at] !== '\n') continue
            if (at > from) current.fragments.push({ kind: piece.kind, start: from, end: at })
            current.end = at
            lines.push(current)
            current = { start: at + 1, end: at + 1, fragments: [], startsInRaw: piece.kind === 'raw' }
            from = at + 1
        }
        if (from < piece.end) current.fragments.push({ kind: piece.kind, start: from, end: piece.end })
    }
    current.end = source.length
    lines.push(current)
    return lines
}

/** Marks the lines inside Markdown code fences: every line after an opening fence, through its closing fence. */
export function findFencedLines(source: string, lines: TemplateLine[]) {
    const fenced: boolean[] = []
    let fence: string | null = null
    for (const line of lines) {
        const first = line.fragments[0]
        const marker = first?.kind === 'text' ? CODE_FENCE_RE.exec(source.slice(first.start, first.end))?.[1] ?? null : null
        if (fence) {
            fenced.push(true)
            if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
            continue
        }
        fenced.push(false)
        if (marker) fence = marker
    }
    return fenced
}

export function createLineLocator(source: string) {
    const starts = [0]
    for (let index = 0; index < source.length; index += 1) {
        if (source[index] === '\n') starts.push(index + 1)
    }
    return (offset: number) => {
        let low = 0
        let high = starts.length - 1
        while (low < high) {
            const middle = Math.ceil((low + high) / 2)
            if (starts[middle] <= offset) low = middle
            else high = middle - 1
        }
        return low + 1
    }
}
