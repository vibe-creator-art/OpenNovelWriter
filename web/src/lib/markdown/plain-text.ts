import type { Tokens } from 'marked'

import { decodeEntities, lexMarkdown, type MarkdownToken } from './parser'

/** The text a reader sees in inline tokens: no emphasis marks, links as their label, images as their alt text. */
export function inlineTokensToText(tokens: MarkdownToken[] | undefined): string {
    if (!tokens) return ''
    let text = ''
    for (const token of tokens) {
        switch (token.type) {
            case 'br':
                text += '\n'
                break
            case 'escape':
                text += (token as Tokens.Escape).text
                break
            case 'codespan':
                text += (token as Tokens.Codespan).text
                break
            case 'image':
                text += imageAlt(token as Tokens.Image)
                break
            case 'checkbox':
                break
            case 'onwAnnotation':
            case 'onwCitation':
                text += token.raw
                break
            default:
                if ('tokens' in token && Array.isArray(token.tokens)) text += inlineTokensToText(token.tokens)
                else if ('text' in token && typeof token.text === 'string') text += decodeEntities(token.text)
        }
    }
    return text
}

/** The alternative text of an image, without the escapes it was written with. */
export function imageAlt(image: Tokens.Image): string {
    return image.tokens ? inlineTokensToText(image.tokens) : decodeEntities(image.text)
}

function blockTokensToLines(tokens: MarkdownToken[], lines: string[]) {
    for (const token of tokens) {
        switch (token.type) {
            case 'space':
            case 'hr':
                break
            case 'code':
                lines.push((token as Tokens.Code).text)
                break
            case 'blockquote':
                blockTokensToLines((token as Tokens.Blockquote).tokens, lines)
                break
            case 'list':
                for (const item of (token as Tokens.List).items) blockTokensToLines(item.tokens, lines)
                break
            case 'table': {
                const table = token as Tokens.Table
                for (const row of [table.header, ...table.rows]) {
                    lines.push(row.map((cell) => inlineTokensToText(cell.tokens).replace(/\n/g, ' ')).join(' '))
                }
                break
            }
            default: {
                // heading, paragraph and the bare `text` blocks of a tight list item
                const text = 'tokens' in token && Array.isArray(token.tokens)
                    ? inlineTokensToText(token.tokens)
                    : 'text' in token && typeof token.text === 'string' ? decodeEntities(token.text) : ''
                if (text.trim()) lines.push(text)
            }
        }
    }
}

/** A Markdown note as plain text, one block per line: for previews, search, word counts and mention scans. */
export function markdownToPlainText(source: string | null | undefined): string {
    const lines: string[] = []
    blockTokensToLines(lexMarkdown(source), lines)
    return lines.join('\n').replace(/ /g, ' ').trim()
}

const CJK_CHARACTER_RE = /[㐀-䶿一-鿿぀-ヿ가-힯]/g

/** Words in a Markdown note: each CJK character counts as one, other text by whitespace-separated words. */
export function countMarkdownWords(source: string | null | undefined): number {
    const text = markdownToPlainText(source)
    if (!text) return 0
    const cjkCharacters = text.match(CJK_CHARACTER_RE)?.length ?? 0
    const otherWords = text.replace(CJK_CHARACTER_RE, ' ').trim().split(/\s+/).filter(Boolean).length
    return cjkCharacters + otherWords
}
