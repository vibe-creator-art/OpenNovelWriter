/**
 * Search marks in the material reader. Matches are found in the page's rendered text and painted
 * with the CSS Custom Highlight API, so marking a thousand matches adds no elements to the page.
 */

const MATCH_HIGHLIGHT = 'onw-material-match'
const CURRENT_HIGHLIGHT = 'onw-material-current'

/**
 * How the marks look. Shipped from here rather than globals.css, whose build-time CSS parser does
 * not know `::highlight()`. The reader renders it as a hoisted `<style>`.
 */
export const MATERIAL_HIGHLIGHT_CSS = `
::highlight(${MATCH_HIGHLIGHT}) { background-color: rgb(253 224 71 / 0.6); }
.dark ::highlight(${MATCH_HIGHLIGHT}) { background-color: rgb(234 179 8 / 0.4); }
::highlight(${CURRENT_HIGHLIGHT}) { background-color: var(--primary); color: var(--primary-foreground); }
`

export type TextMatch = { start: number; end: number }

/**
 * Finds a query in a text by the server's rule (searchMaterial in lib/server/material-text.ts), so
 * a hit's number on its page names the same match here: literal, not overlapping, case-insensitive
 * through a Unicode regex on the text as written. A query with no letter case is a plain scan.
 */
export function createMatcher(query: string): (text: string) => TextMatch[] {
    if (!query) return () => []
    if (query.toLowerCase() === query.toUpperCase()) {
        return (text) => {
            const matches: TextMatch[] = []
            for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + query.length)) {
                matches.push({ start: at, end: at + query.length })
            }
            return matches
        }
    }
    const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
    return (text) => {
        const matches: TextMatch[] = []
        pattern.lastIndex = 0
        for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
            matches.push({ start: match.index, end: match.index + match[0].length })
        }
        return matches
    }
}

/** A place in a list of strings: which string, and the offset in it. */
export type SegmentPoint = { segment: number; offset: number }
export type SegmentMatch = { start: SegmentPoint; end: SegmentPoint }

/**
 * The matches in a text that is split into segments (the text nodes of one block), as places in
 * the segments. A match may run across segments.
 */
export function findSegmentMatches(segments: readonly string[], match: (text: string) => TextMatch[]): SegmentMatch[] {
    const found = match(segments.join(''))
    if (found.length === 0) return []
    // Walks forward with the matches, which come in order.
    let segment = 0
    let segmentStart = 0
    const pointAt = (position: number, atEnd: boolean): SegmentPoint => {
        while (segment < segments.length - 1) {
            const segmentEnd = segmentStart + segments[segment].length
            // An end that falls on a boundary stays in the segment before it.
            if (atEnd ? position <= segmentEnd : position < segmentEnd) break
            segmentStart = segmentEnd
            segment += 1
        }
        return { segment, offset: position - segmentStart }
    }
    return found.map(({ start, end }) => ({ start: pointAt(start, false), end: pointAt(end, true) }))
}

const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE',
    'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
    'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])

function blockOf(node: Node, root: Node): Node {
    for (let parent = node.parentNode; parent && parent !== root; parent = parent.parentNode) {
        if (BLOCK_TAGS.has(parent.nodeName)) return parent
    }
    return root
}

/**
 * The text nodes under a root, grouped into blocks: a match is looked for within one block, so it
 * never runs from one paragraph into the next, but it may run across inline elements (bold inside
 * a word). A line break ends a block too, as the source has a new line there.
 */
function textBlocks(root: Element): Text[][] {
    const blocks: Text[][] = []
    let current: Text[] = []
    let currentBlock: Node | null = null
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode: (node) => node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    })
    const close = () => {
        if (current.length > 0) blocks.push(current)
        current = []
    }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeName === 'BR') {
            close()
            currentBlock = null
            continue
        }
        const block = blockOf(node, root)
        if (block !== currentBlock) close()
        currentBlock = block
        current.push(node as Text)
    }
    close()
    return blocks
}

/** Every match of a query in a rendered page, in reading order. */
export function findMatchRanges(root: Element, query: string): Range[] {
    if (!query) return []
    const matcher = createMatcher(query)
    const ranges: Range[] = []
    for (const nodes of textBlocks(root)) {
        for (const match of findSegmentMatches(nodes.map((node) => node.data), matcher)) {
            const range = root.ownerDocument.createRange()
            range.setStart(nodes[match.start.segment], match.start.offset)
            range.setEnd(nodes[match.end.segment], match.end.offset)
            ranges.push(range)
        }
    }
    return ranges
}

/** The range of match number `ordinal`, held to the ones that exist: rendered Markdown can have fewer than its source. */
export function rangeForOrdinal(ranges: readonly Range[], ordinal: number): Range | null {
    if (ranges.length === 0) return null
    return ranges[Math.max(0, Math.min(ranges.length - 1, ordinal))]
}

function highlightsSupported(): boolean {
    return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'
}

/** Paint the matches, and the current one over them. Without the API the page still moves to the hit, unmarked. */
export function showMatchHighlights(ranges: readonly Range[], current: Range | null) {
    if (!highlightsSupported()) return
    const matches = new Highlight()
    for (const range of ranges) matches.add(range)
    CSS.highlights.set(MATCH_HIGHLIGHT, matches)
    if (current) {
        const highlight = new Highlight(current)
        highlight.priority = 1
        CSS.highlights.set(CURRENT_HIGHLIGHT, highlight)
    } else {
        CSS.highlights.delete(CURRENT_HIGHLIGHT)
    }
}

export function clearMatchHighlights() {
    if (!highlightsSupported()) return
    CSS.highlights.delete(MATCH_HIGHLIGHT)
    CSS.highlights.delete(CURRENT_HIGHLIGHT)
}
