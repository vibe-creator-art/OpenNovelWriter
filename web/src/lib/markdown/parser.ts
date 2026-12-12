import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from 'marked'
import markedCjkFriendly from 'marked-cjk-friendly'

/**
 * The one Markdown dialect of the app: GFM, a single newline is a line break, emphasis that works
 * next to CJK punctuation, plus two inline tokens of our own (annotation references and bare
 * `[1]` citation marks). Every output (React, editor HTML, plain text) walks these tokens.
 */

export type MarkdownToken = Token
export type AnnotationToken = { type: 'onwAnnotation'; raw: string; index: number }
export type CitationToken = { type: 'onwCitation'; raw: string; number: string }

const ANNOTATION_RE = /^:agent-annotation\{index="([1-9]\d*)"\}/
const BARE_CITATION_RE = /^\[(\d{1,2})\](?!\()/
const LINE_BREAK_TAG_RE = /^<br\s*\/?>/i
const ANGLE_LINK_RE = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i
// A bare URL ends at the first character outside ASCII, so "见 https://a.com/x。后文" links only the URL.
const BARE_URL_RE = /^https?:\/\/[A-Za-z0-9\-._~:/?#@!$&()*+,;=%]+/

const annotationExtension: TokenizerAndRendererExtension = {
    name: 'onwAnnotation',
    level: 'inline',
    start: (src) => src.indexOf(':agent-annotation{'),
    tokenizer(src) {
        const match = ANNOTATION_RE.exec(src)
        if (!match) return undefined
        return { type: 'onwAnnotation', raw: match[0], index: Number(match[1]) }
    },
}

const citationExtension: TokenizerAndRendererExtension = {
    name: 'onwCitation',
    level: 'inline',
    start: (src) => src.search(/\[\d{1,2}\](?!\()/),
    tokenizer(src) {
        const match = BARE_CITATION_RE.exec(src)
        if (!match) return undefined
        return { type: 'onwCitation', raw: match[0], number: match[1] }
    },
}

function count(text: string, char: string) {
    let total = 0
    for (const current of text) if (current === char) total += 1
    return total
}

function trimBareUrl(raw: string) {
    let url = raw.replace(/[.,;:!?*'"]+$/u, '')
    // A closing parenthesis belongs to the URL only when it closes one inside it.
    while (url.endsWith(')') && count(url, ')') > count(url, '(')) {
        url = url.slice(0, -1).replace(/[.,;:!?*'"]+$/u, '')
    }
    return url
}

/** The bare URL at the start of `text`, or null. Shared with the serializer so both agree on what autolinks. */
export function matchBareUrl(text: string): string | null {
    const match = BARE_URL_RE.exec(text)
    if (!match) return null
    const url = trimBareUrl(match[0])
    return /^https?:\/\/[^/?#]/.test(url) ? url : null
}

function createMarked() {
    const instance = new Marked({ gfm: true, breaks: true })
    instance.use(markedCjkFriendly())
    instance.use({
        extensions: [annotationExtension, citationExtension],
        tokenizer: {
            // HTML is not part of this dialect: tags are ordinary text, except <br>, which is a line break.
            html() {
                return undefined
            },
            // Nor are link definitions (`[1]: https://…`): the line shows as written, and the editor keeps it.
            def() {
                return undefined
            },
            tag(src) {
                const match = LINE_BREAK_TAG_RE.exec(src)
                return match ? ({ type: 'br', raw: match[0] } as unknown as Tokens.Tag) : undefined
            },
            // Only `~~text~~` strikes text out. A single tilde is common in prose ("10~20 人，30~40 人").
            del(src) {
                return src.startsWith('~~') ? false : undefined
            },
            // `<https://…>` and `<mailto:…>` only.
            autolink(src) {
                const match = ANGLE_LINK_RE.exec(src)
                if (!match) return undefined
                const href = match[1]
                const text: Tokens.Text = { type: 'text', raw: href, text: href, escaped: false }
                return { type: 'link', raw: match[0], text: href, href, tokens: [text] } as Tokens.Link
            },
            // Replaces GFM's bare autolinks: only http(s) URLs, never `www.` or e-mail addresses.
            url(src) {
                const href = matchBareUrl(src)
                if (!href) return undefined
                const text: Tokens.Text = { type: 'text', raw: href, text: href, escaped: false }
                return { type: 'link', raw: href, text: href, href, tokens: [text] } as Tokens.Link
            },
        },
    })
    return instance
}

const marked = createMarked()

export function normalizeMarkdownSource(source: string | null | undefined) {
    return typeof source === 'string' ? source.replace(/\r\n?/g, '\n') : ''
}

/** Block tokens of `source`, each with its `raw` text and nested inline tokens. */
export function lexMarkdown(source: string | null | undefined): MarkdownToken[] {
    const normalized = normalizeMarkdownSource(source)
    if (!normalized.trim()) return []
    return marked.lexer(normalized)
}

/** Inline tokens of one line of text, for labels that are not a whole document. */
export function lexInlineMarkdown(source: string): MarkdownToken[] {
    return marked.Lexer.lexInline(source, marked.defaults)
}

const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
}

/** Markdown keeps character references in its text as written; decode the ones a browser would. */
export function decodeEntities(text: string) {
    if (!text.includes('&')) return text
    return text.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]+);/g, (match, body: string) => {
        if (body[0] === '#') {
            const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1))
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
        }
        return NAMED_ENTITIES[body] ?? match
    })
}

export type LinkTarget =
    | { kind: 'web'; href: string }
    | { kind: 'mail'; href: string }
    | { kind: 'nav'; scope: 'chapter' | 'act'; id: string }
    | { kind: 'llm'; target: string }
    | { kind: 'model'; token: string }
    | { kind: 'none' }

/** What a link destination means here. Anything not listed renders as its label, never as a link. */
export function classifyLink(href: string): LinkTarget {
    const value = href.trim()
    if (/^https?:\/\/\S+$/i.test(value)) return { kind: 'web', href: value }
    if (/^mailto:\S+$/i.test(value)) return { kind: 'mail', href: value }
    const scheme = /^(chapter|act|llm|model):(\S+)$/.exec(value)
    if (!scheme) return { kind: 'none' }
    if (scheme[1] === 'llm') return { kind: 'llm', target: scheme[2] }
    if (scheme[1] === 'model') return { kind: 'model', token: scheme[2] }
    return { kind: 'nav', scope: scheme[1] as 'chapter' | 'act', id: scheme[2] }
}

/** Images load only from http(s) and from the app's own paths such as /uploads/…. */
export function isAllowedImageSrc(src: string) {
    return /^(https?:\/\/|\/(?!\/))\S+$/i.test(src.trim())
}

/** Calls `visit` for every token, depth first, including list items and table cells. */
export function walkTokens(tokens: MarkdownToken[], visit: (token: MarkdownToken) => void) {
    for (const token of tokens) {
        visit(token)
        if (token.type === 'list') {
            walkTokens((token as Tokens.List).items, visit)
        } else if (token.type === 'table') {
            const table = token as Tokens.Table
            for (const cell of table.header) walkTokens(cell.tokens, visit)
            for (const row of table.rows) for (const cell of row) walkTokens(cell.tokens, visit)
        } else if ('tokens' in token && Array.isArray(token.tokens)) {
            walkTokens(token.tokens, visit)
        }
    }
}
