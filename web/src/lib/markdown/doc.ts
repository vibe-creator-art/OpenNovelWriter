import type { Tokens } from 'marked'

import { classifyLink, decodeEntities, isAllowedImageSrc, lexMarkdown, matchBareUrl, type MarkdownToken } from './parser'
import { imageAlt } from './plain-text'

/**
 * Markdown <-> the note editor's document (ProseMirror JSON with Tiptap's node and mark names).
 * A note is stored as Markdown; the editor loads it with `markdownToDoc` and saves it with
 * `docToMarkdown`. Saving what was just loaded gives the same document back.
 */

export type DocMark = { type: string; attrs?: Record<string, unknown> }
export type DocNode = {
    type: string
    attrs?: Record<string, unknown>
    content?: DocNode[]
    marks?: DocMark[]
    text?: string
}

type Align = 'left' | 'center' | 'right' | null

const MARK_RANK: Record<string, number> = { link: 0, bold: 1, italic: 2, strike: 3, code: 4 }

function sortMarks(marks: DocMark[]) {
    return [...marks].sort((a, b) => (MARK_RANK[a.type] ?? 9) - (MARK_RANK[b.type] ?? 9))
}

function sameMarks(a: DocMark[] | undefined, b: DocMark[] | undefined) {
    return JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
}

// ---------------------------------------------------------------------------------------------
// Markdown -> document
// ---------------------------------------------------------------------------------------------

class InlineBuilder {
    nodes: DocNode[] = []

    text(text: string, marks: DocMark[]) {
        const lines = text.split('\n')
        lines.forEach((line, index) => {
            if (index > 0) this.nodes.push({ type: 'hardBreak' })
            if (!line) return
            const sorted = sortMarks(marks)
            const last = this.nodes[this.nodes.length - 1]
            if (last?.type === 'text' && sameMarks(last.marks, sorted)) {
                last.text += line
                return
            }
            const node: DocNode = { type: 'text', text: line }
            if (sorted.length > 0) node.marks = sorted
            this.nodes.push(node)
        })
    }

    /** The nodes without line breaks at the end, where they show nothing. */
    finish() {
        while (this.nodes.length > 0 && this.nodes[this.nodes.length - 1].type === 'hardBreak') this.nodes.pop()
        return this.nodes
    }
}

function withMark(marks: DocMark[], mark: DocMark) {
    return marks.some((current) => current.type === mark.type) ? marks : [...marks, mark]
}

function addInline(tokens: MarkdownToken[] | undefined, marks: DocMark[], builder: InlineBuilder, literalCheckbox: boolean) {
    if (!tokens) return
    for (const token of tokens) {
        switch (token.type) {
            case 'br':
                builder.nodes.push({ type: 'hardBreak' })
                break
            case 'escape':
                builder.text((token as Tokens.Escape).text, marks)
                break
            case 'strong':
                addInline((token as Tokens.Strong).tokens, withMark(marks, { type: 'bold' }), builder, literalCheckbox)
                break
            case 'em':
                addInline((token as Tokens.Em).tokens, withMark(marks, { type: 'italic' }), builder, literalCheckbox)
                break
            case 'del':
                addInline((token as Tokens.Del).tokens, withMark(marks, { type: 'strike' }), builder, literalCheckbox)
                break
            case 'codespan':
                builder.text((token as Tokens.Codespan).text, withMark(marks, { type: 'code' }))
                break
            case 'link': {
                const link = token as Tokens.Link
                const href = decodeEntities(link.href).trim()
                const linked = href ? withMark(marks, { type: 'link', attrs: { href } }) : marks
                addInline(link.tokens, linked, builder, literalCheckbox)
                break
            }
            case 'image': {
                const image = token as Tokens.Image
                const src = decodeEntities(image.href).trim()
                if (!isAllowedImageSrc(src)) {
                    builder.text(image.raw, marks)
                    break
                }
                const node: DocNode = { type: 'image', attrs: { src, alt: imageAlt(image) } }
                if (marks.length > 0) node.marks = sortMarks(marks.filter((mark) => mark.type !== 'code'))
                if (node.marks?.length === 0) delete node.marks
                builder.nodes.push(node)
                break
            }
            case 'checkbox':
                if (literalCheckbox) builder.text(token.raw, marks)
                break
            case 'onwAnnotation':
            case 'onwCitation':
                builder.text(token.raw, marks)
                break
            default:
                if ('tokens' in token && Array.isArray(token.tokens)) addInline(token.tokens, marks, builder, literalCheckbox)
                else if ('text' in token && typeof token.text === 'string') builder.text(decodeEntities(token.text), marks)
        }
    }
}

function inlineNodes(tokens: MarkdownToken[] | undefined, literalCheckbox = false) {
    const builder = new InlineBuilder()
    addInline(tokens, [], builder, literalCheckbox)
    return builder.finish()
}

function paragraph(content: DocNode[]): DocNode {
    return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }
}

function tableCell(cell: Tokens.TableCell): DocNode {
    return {
        type: cell.header ? 'tableHeader' : 'tableCell',
        attrs: { align: (cell.align ?? null) as Align },
        content: [paragraph(inlineNodes(cell.tokens))],
    }
}

function listItemContent(item: Tokens.ListItem, literalCheckbox: boolean): DocNode[] {
    const blocks = blockNodes(item.tokens, literalCheckbox)
    // An item starts with a paragraph, also when it holds only a nested list or a code block.
    if (blocks[0]?.type !== 'paragraph') blocks.unshift(paragraph([]))
    return blocks
}

function listNodes(list: Tokens.List): DocNode[] {
    if (list.ordered) {
        const start = typeof list.start === 'number' && Number.isFinite(list.start) ? list.start : 1
        return [{
            type: 'orderedList',
            attrs: { start },
            content: list.items.map((item) => ({ type: 'listItem', content: listItemContent(item, true) })),
        }]
    }
    // Runs of task items become task lists; the other items stay bullet lists.
    const lists: DocNode[] = []
    for (const item of list.items) {
        const type = item.task ? 'taskList' : 'bulletList'
        let current = lists[lists.length - 1]
        if (!current || current.type !== type) {
            current = { type, content: [] }
            lists.push(current)
        }
        current.content!.push(item.task
            ? { type: 'taskItem', attrs: { checked: Boolean(item.checked) }, content: listItemContent(item, false) }
            : { type: 'listItem', content: listItemContent(item, false) })
    }
    return lists
}

function blockNodes(tokens: MarkdownToken[], literalCheckbox = false): DocNode[] {
    const nodes: DocNode[] = []
    // The checkbox of a tight task item comes as a token of its own, ahead of the item's text.
    let checkbox: MarkdownToken | null = null
    for (const token of tokens) {
        switch (token.type) {
            case 'space':
                break
            case 'checkbox':
                checkbox = token
                break
            case 'hr':
                nodes.push({ type: 'horizontalRule' })
                break
            case 'heading': {
                const heading = token as Tokens.Heading
                const content = inlineNodes(heading.tokens)
                const node: DocNode = { type: 'heading', attrs: { level: Math.min(6, Math.max(1, heading.depth)) } }
                if (content.length > 0) node.content = content
                nodes.push(node)
                break
            }
            case 'code': {
                const code = token as Tokens.Code
                const language = (code.lang ?? '').trim().split(/\s+/)[0] || null
                const node: DocNode = { type: 'codeBlock', attrs: { language } }
                if (code.text) node.content = [{ type: 'text', text: code.text }]
                nodes.push(node)
                break
            }
            case 'blockquote': {
                const content = blockNodes((token as Tokens.Blockquote).tokens)
                nodes.push({ type: 'blockquote', content: content.length > 0 ? content : [paragraph([])] })
                break
            }
            case 'list':
                nodes.push(...listNodes(token as Tokens.List))
                break
            case 'table': {
                const table = token as Tokens.Table
                nodes.push({
                    type: 'table',
                    content: [table.header, ...table.rows].map((row) => ({ type: 'tableRow', content: row.map(tableCell) })),
                })
                break
            }
            default: {
                // paragraph, and the bare `text` block of a tight list item
                const inline: MarkdownToken[] = 'tokens' in token && Array.isArray(token.tokens)
                    ? token.tokens
                    : [{ type: 'text', raw: token.raw, text: token.raw } as Tokens.Text]
                const content = inlineNodes(checkbox ? [checkbox, ...inline] : inline, literalCheckbox)
                checkbox = null
                if (content.length > 0) nodes.push(paragraph(content))
            }
        }
    }
    return nodes
}

/** The editor document of a Markdown note. An empty note is one empty paragraph. */
export function markdownToDoc(source: string | null | undefined): DocNode {
    const content = blockNodes(lexMarkdown(source))
    return { type: 'doc', content: content.length > 0 ? content : [paragraph([])] }
}

/** The blocks of a piece of Markdown, for inserting into a document (pasting). */
export function markdownToBlocks(source: string | null | undefined): DocNode[] {
    return blockNodes(lexMarkdown(source))
}

// ---------------------------------------------------------------------------------------------
// Document -> Markdown
// ---------------------------------------------------------------------------------------------

type InlineMarks = { link: string | null; bold: boolean; italic: boolean; strike: boolean }

type Segment =
    | { kind: 'text'; text: string; marks: InlineMarks; code: boolean }
    | { kind: 'image'; raw: string; marks: InlineMarks }
    | { kind: 'br' }
    | { kind: 'newline' }

const NO_MARKS: InlineMarks = { link: null, bold: false, italic: false, strike: false }

function readMarks(node: DocNode): { marks: InlineMarks; code: boolean } {
    const marks: InlineMarks = { ...NO_MARKS }
    let code = false
    for (const mark of node.marks ?? []) {
        if (mark.type === 'bold') marks.bold = true
        else if (mark.type === 'italic') marks.italic = true
        else if (mark.type === 'strike') marks.strike = true
        else if (mark.type === 'code') code = true
        else if (mark.type === 'link') {
            const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href.trim() : ''
            if (href) marks.link = href
        }
    }
    return { marks, code }
}

function markKeys(marks: InlineMarks) {
    const keys: string[] = []
    if (marks.link) keys.push(`link:${marks.link}`)
    if (marks.bold) keys.push('bold')
    if (marks.italic) keys.push('italic')
    if (marks.strike) keys.push('strike')
    return keys
}

function isAsciiPunctuation(char: string) {
    return /^[!-/:-@[-`{-~]$/.test(char)
}

function isAsciiAlphanumeric(char: string) {
    return /^[A-Za-z0-9]$/.test(char)
}

const DECODABLE_ENTITY_RE = /^&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]+);/
const TAG_LIKE_RE = /^<(br\s*\/?>|(https?:\/\/|mailto:)[^\s<>]+>)/i

/**
 * Backslash-escapes the characters of plain text that would otherwise be read as Markdown.
 * `loneAsterisk`: the asterisk in this text is the only one of its block, so it is written as is.
 */
function escapeText(text: string, linkCloseFollows: boolean, loneAsterisk: boolean) {
    let out = ''
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index]
        const previous = text[index - 1] ?? ''
        const next = text[index + 1] ?? ''
        switch (char) {
            case '\\':
                out += next === '' || isAsciiPunctuation(next) ? '\\\\' : '\\'
                break
            case '*':
                out += loneAsterisk ? '*' : '\\*'
                break
            case '`':
                out += '\\`'
                break
            case '_':
                out += isAsciiAlphanumeric(previous) && isAsciiAlphanumeric(next) ? '_' : '\\_'
                break
            case '~':
                out += previous === '~' || next === '~' ? '\\~' : '~'
                break
            case '[':
                out += linkCloseFollows || text.indexOf('](', index) !== -1 ? '\\[' : '['
                break
            case '<':
                out += TAG_LIKE_RE.test(text.slice(index)) ? '\\<' : '<'
                break
            case '&': {
                const entity = DECODABLE_ENTITY_RE.exec(text.slice(index))
                out += entity && decodeEntities(entity[0]) !== entity[0] ? '\\&' : '&'
                break
            }
            default:
                out += char
        }
    }
    return out
}

/**
 * Whether a line that opens with a tag would end the paragraph it is in. Only the block tags of
 * HTML do (`<div>`, `</summary>`, `<!--`); a tag of the author's own, such as `</example>`, does not.
 */
function tagEndsParagraph(line: string) {
    if (!/^<[A-Za-z/!?]/.test(line)) return false
    // Tried as a line with more text after it: `<p` alone ends a paragraph only when a line follows.
    return lexMarkdown(`a\n${line}\nb`).filter((token) => token.type !== 'space').length > 1
}

/** Escapes what would start a block (heading, quote, list, rule, table) at the start of a line. */
function escapeLineStart(text: string, listItemStart: boolean, firstLine: boolean) {
    if (/^#{1,6}(\s|$)/.test(text)) return `\\${text}`
    if (text[0] === '>') return `\\${text}`
    if (/^[-+*](\s|$)/.test(text)) return `\\${text}`
    if (/^(?:-[ \t]*)+$/.test(text) || /^=+$/.test(text)) return `\\${text}`
    if (text.includes('|') && /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(text)) return `\\${text}`
    const ordered = /^(\d{1,9})([.)])(\s|$)/.exec(text)
    if (ordered) return `${ordered[1]}\\${text.slice(ordered[1].length)}`
    if (!firstLine && tagEndsParagraph(text)) return `\\${text}`
    if (listItemStart && /^\[[ xX]\](\s|$)/.test(text)) return `\\${text}`
    return text
}

function codeSpan(text: string) {
    let longest = 0
    for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
    const fence = '`'.repeat(longest + 1)
    const padded = text.startsWith('`') || text.endsWith('`') || (/^ .* $/.test(text) && text.trim() !== '')
    return padded ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function hasBalancedParentheses(text: string) {
    let depth = 0
    for (const char of text) {
        if (char === '(') depth += 1
        else if (char === ')') {
            depth -= 1
            if (depth < 0) return false
        }
    }
    return depth === 0
}

function linkDestination(href: string) {
    const escaped = href.replace(/\\/g, '\\\\')
    if (!/[\s<>]/.test(href) && hasBalancedParentheses(href)) return escaped
    return `<${escaped.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\s+/g, ' ')}>`
}

function bracketLabel(text: string) {
    return text.replace(/([\\[\]])/g, '\\$1')
}

function buildSegments(nodes: DocNode[]): Segment[] {
    const segments: Segment[] = []
    for (const node of nodes) {
        if (node.type === 'hardBreak') {
            segments.push({ kind: 'newline' })
        } else if (node.type === 'image') {
            const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
            const alt = typeof node.attrs?.alt === 'string' ? node.attrs.alt : ''
            if (src) segments.push({ kind: 'image', raw: `![${bracketLabel(alt)}](${linkDestination(src)})`, marks: readMarks(node).marks })
        } else if (node.type === 'text' && node.text) {
            const { marks, code } = readMarks(node)
            node.text.split(/\r?\n/).forEach((line, index) => {
                if (index > 0) segments.push({ kind: 'newline' })
                if (line) segments.push({ kind: 'text', text: line, marks, code })
            })
        } else if (node.content) {
            segments.push(...buildSegments(node.content))
        }
    }

    // Lines with nothing on them hold no text, and those at the end show nothing. A break is a
    // newline, except before an empty line or before any text: there it is written as <br>,
    // since a blank line would end the paragraph.
    const lines: Segment[][] = [[]]
    for (const segment of segments) {
        if (segment.kind === 'newline') lines.push([])
        else lines[lines.length - 1].push(segment)
    }
    const filled = lines.map((line) => (line.some(hasContent) ? line : []))
    while (filled.length > 0 && filled[filled.length - 1].length === 0) filled.pop()
    const result: Segment[] = []
    let seenContent = false
    filled.forEach((line, index) => {
        if (index > 0) result.push(!seenContent || line.length === 0 ? { kind: 'br' } : { kind: 'newline' })
        if (line.length > 0) seenContent = true
        result.push(...line)
    })
    return result
}

function hasContent(segment: Segment) {
    if (segment.kind === 'image') return true
    return segment.kind === 'text' && (segment.code || segment.text.trim() !== '')
}

/**
 * Whether the block's text holds exactly one asterisk and nothing else is written with one (bold,
 * italic, an address). Emphasis takes two, so that one can stand as typed: `novel/terms/*.md`.
 */
function hasLoneAsterisk(segments: Segment[]) {
    let asterisks = 0
    for (const segment of segments) {
        if (segment.kind !== 'text' && segment.kind !== 'image') continue
        if (segment.marks.bold || segment.marks.italic || segment.marks.link?.includes('*')) return false
        if (segment.kind === 'image') {
            if (segment.raw.includes('*')) return false
        } else if (!segment.code) {
            asterisks += segment.text.split('*').length - 1
        }
    }
    return asterisks === 1
}

const OPENERS: Record<string, string> = { bold: '**', italic: '*', strike: '~~' }

/** `lineStart` says what the text begins: a block (escape what would start another block), a list item, or nothing special. */
function serializeInline(nodes: DocNode[], lineStart: 'block' | 'listItem' | 'none' = 'block'): string {
    const segments = buildSegments(nodes)
    const loneAsterisk = hasLoneAsterisk(segments)
    const open: string[] = []
    let out = ''

    const atLineStart = () => out === '' || out.endsWith('\n')
    const openMark = (key: string) => {
        out += key.startsWith('link:') ? '[' : OPENERS[key]
        open.push(key)
    }
    const closeTo = (keep: number) => {
        while (open.length > keep) {
            const key = open.pop()!
            out += key.startsWith('link:') ? `](${linkDestination(key.slice('link:'.length))})` : OPENERS[key]
        }
    }
    const commonPrefix = (keys: string[]) => {
        let keep = 0
        while (keep < open.length && keep < keys.length && open[keep] === keys[keep]) keep += 1
        return keep
    }
    const plainTextAfter = (index: number) => {
        let text = ''
        for (let cursor = index + 1; cursor < segments.length; cursor += 1) {
            const segment = segments[cursor]
            text += segment.kind === 'text' && !segment.code ? segment.text : '\n'
        }
        return text
    }

    for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index]
        if (segment.kind === 'newline') {
            out = `${out.replace(/[ \t]+$/, '')}\n`
            continue
        }
        if (segment.kind === 'br') {
            out += '<br>'
            continue
        }
        if (!hasContent(segment)) {
            if (!atLineStart() && segment.kind === 'text') out += segment.text
            continue
        }

        let lead = ''
        let core: string
        let trail = ''
        let escapeStart = false
        let keys = markKeys(segment.marks)
        if (segment.kind === 'image') {
            core = segment.raw
        } else if (segment.code) {
            core = codeSpan(segment.text)
        } else {
            const parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(segment.text)!
            lead = parts[1]
            trail = parts[3]
            const next = segments[index + 1]
            const previous = segments[index - 1]
            const linkTarget = segment.marks.link ? classifyLink(segment.marks.link) : null
            const standsAlone = (!previous || previous.kind !== 'text' || previous.marks.link !== segment.marks.link)
                && (!next || next.kind !== 'text' || next.marks.link !== segment.marks.link)
            if (linkTarget && (linkTarget.kind === 'web' || linkTarget.kind === 'mail')
                && segment.text === segment.marks.link && standsAlone && !/[\s<>]/.test(segment.text)) {
                // A link whose text is its address: write the address alone.
                const href = segment.marks.link!
                const following = next && next.kind === 'text' && !next.code ? next.text : ''
                const nextKeys = next && next.kind === 'text' ? markKeys(next.marks).join() : ''
                const sameMarksFollow = !next || next.kind === 'newline' || (next.kind === 'text' && !next.code && nextKeys === markKeys({ ...segment.marks, link: null }).join())
                core = sameMarksFollow && matchBareUrl(href + following) === href ? href : `<${href}>`
                keys = markKeys({ ...segment.marks, link: null })
            } else {
                const after = plainTextAfter(index)
                const closesLater = after.includes('](') || (parts[2].endsWith(']') && after.startsWith('('))
                core = escapeText(parts[2], closesLater, loneAsterisk)
                escapeStart = lineStart !== 'none'
            }
        }

        closeTo(commonPrefix(keys))
        if (lead && !atLineStart()) out += lead
        const plainStart = atLineStart() && open.length === keys.length
        for (const key of keys.slice(open.length)) openMark(key)
        if (plainStart && escapeStart) core = escapeLineStart(core, lineStart === 'listItem' && out === '', out === '')
        out += core

        // Close what does not continue right away, so a closing mark never follows a space or a line break.
        const following = segments.slice(index + 1).find(hasContent)
        closeTo(following && (following.kind === 'text' || following.kind === 'image') ? commonPrefix(markKeys(following.marks)) : 0)
        out += trail
    }
    closeTo(0)
    return out.split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n')
}

function indentLines(text: string, indent: string) {
    return text.split('\n').map((line, index) => (index === 0 || line === '' ? line : `${indent}${line}`)).join('\n')
}

function isListNode(node: DocNode) {
    return node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList'
}

function isEmptyParagraph(node: DocNode | undefined) {
    return !node || (node.type === 'paragraph' && serializeInline(node.content ?? []) === '')
}

function serializeList(node: DocNode, bullet: string): string {
    const items = (node.content ?? []).filter((item) => {
        const blocks = item.content ?? []
        return blocks.length > 1 || !isEmptyParagraph(blocks[0])
    })
    if (items.length === 0) return ''
    // Tight: every item is one paragraph, optionally followed by nested lists.
    const tight = items.every((item) => (item.content ?? []).every((block, index) => (index === 0 ? block.type === 'paragraph' : isListNode(block))))
    const start = node.type === 'orderedList' && typeof node.attrs?.start === 'number' ? node.attrs.start : 1

    return items.map((item, index) => {
        let marker = `${bullet} `
        if (node.type === 'orderedList') marker = `${start + index}. `
        else if (node.type === 'taskList') marker = `${bullet} [${item.attrs?.checked ? 'x' : ' '}] `
        const indent = ' '.repeat(node.type === 'orderedList' ? marker.length : 2)

        const blocks = item.content ?? []
        const startsWithParagraph = blocks[0]?.type === 'paragraph'
        const head = startsWithParagraph ? serializeInline(blocks[0].content ?? [], 'listItem') : ''
        const rest = serializeBlocks(startsWithParagraph ? blocks.slice(1) : blocks).join(tight ? '\n' : '\n\n')
        // An item may begin with one blank line at most, so what follows an empty first line comes right after it.
        const separator = !rest ? '' : tight || !head ? '\n' : '\n\n'
        return indentLines(`${head ? marker : marker.trimEnd()}${head}${separator}${rest}`, indent)
    }).join(tight ? '\n' : '\n\n')
}

function cellText(cell: DocNode) {
    const lines = (cell.content ?? []).map((block) => (block.type === 'paragraph'
        ? serializeInline(block.content ?? [], 'none')
        : serializeBlocks([block]).join('\n')))
    return lines.filter(Boolean).join('\n').replace(/\n+/g, '<br>').replace(/\|/g, '\\|')
}

function serializeTable(node: DocNode): string {
    const rows = (node.content ?? []).filter((row) => (row.content ?? []).length > 0)
    if (rows.length === 0) return ''
    const columns = Math.max(...rows.map((row) => row.content!.length))
    const line = (cells: string[]) => `| ${Array.from({ length: columns }, (_, index) => cells[index] || ' ').join(' | ')} |`
    const aligns = Array.from({ length: columns }, (_, index) => rows[0].content![index]?.attrs?.align as Align | undefined)
    const delimiter = aligns.map((align) => (align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---'))
    return [
        line(rows[0].content!.map(cellText)),
        line(delimiter),
        ...rows.slice(1).map((row) => line(row.content!.map(cellText))),
    ].join('\n')
}

function serializeCodeBlock(node: DocNode) {
    const text = (node.content ?? []).map((child) => child.text ?? '').join('')
    let longest = 2
    for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
    const fence = '`'.repeat(longest + 1)
    const language = typeof node.attrs?.language === 'string' ? node.attrs.language.trim().split(/\s+/)[0] ?? '' : ''
    return `${fence}${language}\n${text}${text ? '\n' : ''}${fence}`
}

/** Adjacent lists of one kind and adjacent quotes read as one block in Markdown, so write them as one. */
function mergeAdjacentBlocks(nodes: DocNode[]) {
    const merged: DocNode[] = []
    for (const node of nodes) {
        const previous = merged[merged.length - 1]
        const mergeable = node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList' || node.type === 'blockquote'
        if (previous && mergeable && previous.type === node.type) {
            merged[merged.length - 1] = { ...previous, content: [...(previous.content ?? []), ...(node.content ?? [])] }
        } else {
            merged.push(node)
        }
    }
    return merged
}

function serializeBlocks(nodes: DocNode[]): string[] {
    const blocks: string[] = []
    let previousBullet = ''
    for (const node of mergeAdjacentBlocks(nodes.filter((node) => node.type !== 'paragraph' || !isEmptyParagraph(node)))) {
        let text = ''
        let bullet = ''
        switch (node.type) {
            case 'paragraph':
                text = serializeInline(node.content ?? [])
                break
            case 'heading': {
                const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1))
                const title = serializeInline(node.content ?? [], 'none').replace(/\n/g, '<br>').replace(/(^|\s)(#+)$/, '$1\\$2')
                text = title ? `${'#'.repeat(level)} ${title}` : ''
                break
            }
            case 'blockquote': {
                const inner = serializeBlocks(node.content ?? []).join('\n\n')
                text = inner ? inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n') : ''
                break
            }
            case 'codeBlock':
                text = serializeCodeBlock(node)
                break
            case 'horizontalRule':
                text = '---'
                break
            case 'bulletList':
            case 'taskList':
                // A bullet list right after a task list (or the reverse) takes the other marker, which keeps them apart.
                bullet = previousBullet === '-' ? '*' : '-'
                text = serializeList(node, bullet)
                break
            case 'orderedList':
                text = serializeList(node, '')
                break
            case 'table':
                text = serializeTable(node)
                break
            default:
                text = node.content ? serializeBlocks(node.content).join('\n\n') : (node.text ?? '')
        }
        if (!text) continue
        blocks.push(text)
        previousBullet = bullet
    }
    return blocks
}

/** The Markdown of an editor document. Empty paragraphs and empty list items are not written. */
export function docToMarkdown(doc: DocNode): string {
    return serializeBlocks(doc.type === 'doc' ? doc.content ?? [] : [doc]).join('\n\n')
}
