// How the preview reads a rendered prompt text: its lines, the lines that are only a tag, and the
// top-level sections those tags mark. For display only. Any text parses, and the lines joined by
// '\n' are always the text itself.

export type PromptTagKind = 'open' | 'close'

/** A top-level `<Name>` … `</Name>` pair, by the lines of its two tags. */
export type PromptSection = {
    name: string
    open: number
    close: number
}

/** Lines `from` up to `to` (not included) outside any section, or one section. */
export type PromptPart =
    | { kind: 'text'; from: number; to: number }
    | { kind: 'section'; section: number }

export type ParsedPrompt = {
    lines: string[]
    /** For each line: whether it is a tag and nothing else, and which kind. */
    tags: (PromptTagKind | null)[]
    sections: PromptSection[]
    parts: PromptPart[]
}

// A tag on a line of its own, spaces around it allowed: `<Outline>`, `</Outline>`. No attributes.
const TAG_LINE = /^<(\/?)([\p{L}_][\p{L}\p{N}_.:-]*)>$/u

export function readTagLine(line: string): { kind: PromptTagKind; name: string } | null {
    const match = TAG_LINE.exec(line.trim())
    if (!match) return null
    return { kind: match[1] ? 'close' : 'open', name: match[2] }
}

/**
 * Pairs each opening tag line with the closing line of the same name that balances it, the way
 * brackets pair: nested pairs of one name match inside out, and a tag left without a partner
 * pairs with nothing. Returns, for each line, the line that closes it, or -1.
 */
function pairTagLines(tags: readonly (PromptTagKind | null)[], names: readonly string[]) {
    const closeOf = new Array<number>(tags.length).fill(-1)
    const openLines = new Map<string, number[]>()
    tags.forEach((kind, line) => {
        if (!kind) return
        const stack = openLines.get(names[line]) ?? []
        if (kind === 'open') {
            stack.push(line)
            openLines.set(names[line], stack)
            return
        }
        const open = stack.pop()
        if (open !== undefined) closeOf[open] = line
    })
    return closeOf
}

/**
 * A section is a line that is exactly an opening tag with a later line that closes it. Sections
 * are only taken at the top level: tags inside one, and tags that pair with nothing, are text.
 */
export function parsePromptSections(text: string): ParsedPrompt {
    const lines = text.split('\n')
    const read = lines.map(readTagLine)
    const tags = read.map((tag) => tag?.kind ?? null)
    const closeOf = pairTagLines(tags, read.map((tag) => tag?.name ?? ''))

    const sections: PromptSection[] = []
    const parts: PromptPart[] = []
    let textFrom = 0
    let line = 0
    while (line < lines.length) {
        const close = tags[line] === 'open' ? closeOf[line] : -1
        if (close < 0) {
            line += 1
            continue
        }
        if (textFrom < line) parts.push({ kind: 'text', from: textFrom, to: line })
        parts.push({ kind: 'section', section: sections.length })
        sections.push({ name: read[line]!.name, open: line, close })
        line = close + 1
        textFrom = line
    }
    if (textFrom < lines.length) parts.push({ kind: 'text', from: textFrom, to: lines.length })

    return { lines, tags, sections, parts }
}

/** The section as sent, its two tag lines included. */
export function sectionText(parsed: ParsedPrompt, section: PromptSection) {
    return parsed.lines.slice(section.open, section.close + 1).join('\n')
}

/** What the section holds between its tag lines. */
export function sectionBody(parsed: ParsedPrompt, section: PromptSection) {
    return parsed.lines.slice(section.open + 1, section.close).join('\n')
}

/** One place a search query was found: a message, a line in it, and where in the line. */
export type PromptMatch = {
    message: number
    line: number
    start: number
    end: number
}

/** A query of only spaces searches for nothing. */
export function isSearchQuery(query: string) {
    return query.trim() !== ''
}

function escapeRegExp(text: string) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Every place the query occurs, in reading order: the query as typed, as a plain substring,
 * ignoring case. A query cannot span lines, as the field it is typed in has only one.
 */
export function findPromptMatches(messageLines: readonly (readonly string[])[], query: string): PromptMatch[] {
    if (!isSearchQuery(query)) return []
    let pattern: RegExp
    try {
        pattern = new RegExp(escapeRegExp(query), 'giu')
    } catch {
        return []
    }
    const matches: PromptMatch[] = []
    messageLines.forEach((lines, message) => {
        lines.forEach((text, line) => {
            pattern.lastIndex = 0
            for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
                matches.push({ message, line, start: found.index, end: found.index + found[0].length })
            }
        })
    })
    return matches
}
