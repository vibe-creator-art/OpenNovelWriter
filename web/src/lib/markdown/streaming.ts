import { normalizeMarkdownSource } from './parser'

/**
 * Markdown that is still arriving, made presentable: a mark left open is closed, and a link or a
 * table that is only half there is held back until it is whole. The text itself is not kept this
 * way; once the reply is complete it is rendered as written.
 */

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/
const DELIMITER_CELL_RE = /^:?-+:?$/

function splitRow(line: string) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
}

/** Drops the header (and half-written delimiter row) of a table whose first two rows are not complete. */
function holdBackTable(lines: string[]) {
    const isRow = (line: string | undefined) => Boolean(line && /^\s*\|/.test(line))
    const count = lines.length
    const last = lines[count - 1]
    if (isRow(last) && !isRow(lines[count - 2])) return lines.slice(0, -1)
    if (isRow(last) && isRow(lines[count - 2]) && !isRow(lines[count - 3]) && /^[\s:|-]*$/.test(last)) {
        const header = splitRow(lines[count - 2])
        const delimiter = splitRow(last)
        const complete = delimiter.length === header.length && delimiter.every((cell) => DELIMITER_CELL_RE.test(cell))
        if (!complete) return lines.slice(0, -2)
    }
    return lines
}

/** Closes inline marks left open at the end of `text` and drops a link or image whose address is not finished. */
function closeInline(text: string) {
    let body = text
        .replace(/!\[[^\]\n]*\]\([^)\n]*$/, '')
        .replace(/!\[[^\]\n]*$/, '')
        .replace(/\[([^\]\n]*)\]\([^)\n]*$/, '$1')
    // Half of a two-character mark, or a backslash waiting for its character.
    body = body.replace(/(?<![*\\])\*$|(?<![~\\])~$|(?<!\\)\\$/, '')

    const open: string[] = []
    let codeFence = 0
    for (let index = 0; index < body.length; index += 1) {
        const char = body[index]
        if (char === '`') {
            let length = 1
            while (body[index + length] === '`') length += 1
            if (codeFence === 0) codeFence = length
            else if (codeFence === length) codeFence = 0
            index += length - 1
            continue
        }
        if (codeFence > 0) continue
        if (char === '\\') {
            index += 1
            continue
        }
        const pair = body.slice(index, index + 2)
        if (pair === '**' || pair === '~~') {
            if (open[open.length - 1] === pair) open.pop()
            else if (!open.includes(pair)) open.push(pair)
            index += 1
        }
    }
    if (codeFence > 0) return `${body}${'`'.repeat(codeFence)}`

    let closers = ''
    while (open.length > 0) {
        const mark = open.pop()!
        // A mark that opened with nothing after it yet is not shown at all.
        if (!closers && body.endsWith(mark)) body = body.slice(0, -mark.length)
        else closers += mark
    }
    if (!closers) return body
    const trailing = /\s*$/.exec(body)![0]
    return `${body.slice(0, body.length - trailing.length)}${closers}${trailing}`
}

export function prepareStreamingMarkdown(source: string | null | undefined): string {
    const text = normalizeMarkdownSource(source)
    const lines = text.split('\n')

    let fence: string | null = null
    let blockStart = 0
    lines.forEach((line, index) => {
        const match = FENCE_RE.exec(line)
        if (fence) {
            if (match && match[1][0] === fence[0] && match[1].length >= fence.length && line.trim() === match[1]) fence = null
        } else if (match) {
            fence = match[1]
        } else if (line.trim() === '') {
            blockStart = index + 1
        }
    })
    // Inside a code block everything is literal.
    if (fence) return text

    const head = lines.slice(0, blockStart)
    const tail = holdBackTable(lines.slice(blockStart))
    if (tail.length === 0) return head.join('\n')

    // List items and table rows each hold their own marks; a paragraph's marks may span its lines.
    const lastLine = tail[tail.length - 1]
    const lineScoped = /^\s*(?:[-*+]|\d{1,9}[.)])\s|^\s*\|/.test(lastLine)
    if (lineScoped) tail[tail.length - 1] = closeInline(lastLine)
    else tail.splice(0, tail.length, closeInline(tail.join('\n')))
    return [...head, ...tail].join('\n')
}
