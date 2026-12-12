import type {
    MaterialFormat,
    MaterialHeading,
    MaterialPage,
    MaterialPageInfo,
    MaterialSearchHit,
    MaterialSearchResult,
} from '@/lib/materials'

/**
 * A material's text split for reading: the headings found in it, the pages it is cut into, and
 * search over it. Pure functions over the stored text, which uses \n line breaks only. The routes
 * run them on every request; for a text of a few million characters that takes milliseconds.
 *
 * Pages follow the headings: plain text breaks at every chapter title, Markdown at its two
 * outermost heading levels. A section too short to read on its own (a volume title right before
 * its first chapter) joins the section after it, and a section too long for one page is cut into
 * parts of similar size at line breaks.
 */

/** A section with fewer non-whitespace characters than this is not a page of its own. */
const MIN_PAGE_NON_SPACE = 200
/** A section longer than this many characters is cut into parts... */
const MAX_PAGE_CHARS = 12_000
/** ...of at most about this many characters each. */
const PART_CHARS = 6_000
/** How far a cut may move from the even split to land on a better break, as a share of a part. */
const CUT_REACH = 0.25
/** A page that holds more headings than this is titled by its first and last. */
const MAX_JOINED_TITLES = 3
const CONTEXT_BEFORE = 24
const CONTEXT_AFTER = 48

/** Text as it is stored: no byte order mark, \n line breaks, no NUL characters. */
export function normalizeMaterialText(text: string): string {
    const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
    return withoutBom.replace(/\r\n?/g, '\n').replaceAll('\0', '')
}

interface FoundHeading {
    title: string
    level: number
    start: number
}

function forEachLine(content: string, visit: (start: number, end: number) => void) {
    let start = 0
    while (start <= content.length) {
        const newline = content.indexOf('\n', start)
        const end = newline === -1 ? content.length : newline
        visit(start, end)
        if (newline === -1) break
        start = newline + 1
    }
}

// ---------------------------------------------------------------------------------------------
// Plain-text headings

/**
 * Lines longer than this are never headings; checked before anything else, so the scan of a long
 * text runs the patterns below only on short lines.
 */
const MAX_HEADING_LINE = 80
/** A Chinese heading line, trimmed, is at most this long. */
const MAX_CJK_HEADING = 50
const CJK_NUMERAL = '(?:[0-9０-９]{1,5}|[零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,10})'
/** Units of level 1; the others (章回节话幕) are level 2. */
const VOLUME_UNITS = '卷部篇集'
/** 第一章 风起, 第12章：风起, 第三卷, 正文 第一章 风起 (as web novel downloads write it). */
const NUMBERED_HEADING = new RegExp(`^(?:正文卷?\\s*)?第\\s*${CJK_NUMERAL}\\s*([${VOLUME_UNITS}章回节话幕])(.*)$`)
/** 卷一 风起 */
const VOLUME_HEADING = new RegExp(`^卷\\s*${CJK_NUMERAL}(.*)$`)
/** 序章, 楔子, 尾声, 番外一 归来, 附录A 年表; longer words first, as the first that matches wins. */
const NAMED_HEADING = new RegExp(
    `^(?:序章|序言|序幕|序曲|序|楔子|引子|引言|前言|尾声|后记|终章|大结局|完本感言|(?:番外|附录)(?:${CJK_NUMERAL}|[A-ZＡ-Ｚ])?篇?)(.*)$`
)
/** Chapter 12, Part Two, Book IV: the number is checked by isEnglishNumber. */
const ENGLISH_NUMBERED_HEADING = /^(chapter|book|part|volume)\s+(\d{1,4}|[a-z]+(?:-[a-z]+)?)(?=$|[\s.:：\-—–])(.*)$/i
const ENGLISH_NAMED_HEADING = /^(?:prologue|epilogue|preface|foreword|afterword|introduction|interlude|appendix)(?=$|[\s.:：\-—–])(.*)$/i
/** What may stand between the number and the title: 第一章 风起, 第一章：风起, 第一章、风起, Chapter 1. Title */
const TITLE_SEPARATOR = /^[\s:：.．、·•\-—–]+/
/**
 * Words that continue a sentence: 第一章我们…, 第一章中…, 第三节课…. A title written straight after
 * its number (第一章风起) never starts with one.
 */
const SENTENCE_CONTINUATION = /^[的之中里内是了已和与及都也就还在所被把将对向从课]/

const ENGLISH_ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const ENGLISH_TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const ENGLISH_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function isEnglishNumber(token: string): boolean {
    if (/^\d+$/.test(token)) return true
    // Roman numerals only in capitals, so "Part did…" or "Book mix…" are not numbered.
    if (/^[IVXLCDM]+$/.test(token)) return true
    const [first, second, ...rest] = token.toLowerCase().split('-')
    if (rest.length > 0) return false
    if (second === undefined) return ENGLISH_ONES.includes(first) || ENGLISH_TEENS.includes(first) || ENGLISH_TENS.includes(first)
    return ENGLISH_TENS.includes(first) && ENGLISH_ONES.includes(second)
}

/**
 * Whether what follows the heading word reads as a title rather than the rest of a sentence. A
 * title is short and carries no sentence punctuation; a title written without a separator is
 * held to a stricter rule, since that is how a sentence that begins with "第一章" looks too.
 */
function isTitleRest(rest: string, english: boolean): boolean {
    const separator = TITLE_SEPARATOR.exec(rest)?.[0] ?? ''
    const separated = rest === '' || separator !== ''
    const title = rest.slice(separator.length)
    if (!title) return true
    if (english) {
        // "Part two of the book was written in Paris, where" is a hard-wrapped line of prose. A
        // closing full stop only after "Chapter 1." or "Chapter 1:", as in "CHAPTER 1. Loomings."
        return separated && title.length <= 60 && !/^[a-z]/.test(title) && !/[,;:]$/.test(title)
            && (!title.endsWith('.') || /[.:：]/.test(separator))
    }
    if (/[。；;]/.test(title) || /[，,、：:]$/.test(title)) return false
    if (separated) return title.length <= 30
    return title.length <= 20 && !/[，,！？!?：:…]/.test(title) && !SENTENCE_CONTINUATION.test(title)
}

/** The heading a trimmed line of plain text is, or null. */
function readTextHeading(line: string): { title: string; level: number } | null {
    const title = line.replace(/\s+/g, ' ')
    const numbered = NUMBERED_HEADING.exec(line)
    if (numbered) {
        if (line.length > MAX_CJK_HEADING || !isTitleRest(numbered[2], false)) return null
        return { title, level: VOLUME_UNITS.includes(numbered[1]) ? 1 : 2 }
    }
    const volume = VOLUME_HEADING.exec(line)
    if (volume) {
        // 卷 followed straight by more text is a word (卷一卷铺盖), not a volume.
        if (line.length > MAX_CJK_HEADING || (volume[1] !== '' && !TITLE_SEPARATOR.test(volume[1])) || !isTitleRest(volume[1], false)) return null
        return { title, level: 1 }
    }
    const named = NAMED_HEADING.exec(line)
    if (named) {
        // 前言不搭后语, 尾声渐渐…: a named heading stands alone or is followed by a separator.
        if (line.length > MAX_CJK_HEADING || (named[1] !== '' && !TITLE_SEPARATOR.test(named[1])) || !isTitleRest(named[1], false)) return null
        return { title, level: 2 }
    }
    if (!/^[A-Z]/.test(line)) return null
    const englishNumbered = ENGLISH_NUMBERED_HEADING.exec(line)
    if (englishNumbered) {
        if (!isEnglishNumber(englishNumbered[2]) || !isTitleRest(englishNumbered[3], true)) return null
        return { title, level: englishNumbered[1].toLowerCase() === 'chapter' ? 2 : 1 }
    }
    const englishNamed = ENGLISH_NAMED_HEADING.exec(line)
    if (englishNamed) {
        if (!isTitleRest(englishNamed[1], true)) return null
        return { title, level: 2 }
    }
    return null
}

function findTextHeadings(content: string): FoundHeading[] {
    const headings: FoundHeading[] = []
    forEachLine(content, (start, end) => {
        if (end === start || end - start > MAX_HEADING_LINE) return
        const line = content.slice(start, end).trim()
        if (!line) return
        const heading = readTextHeading(line)
        if (heading) headings.push({ ...heading, start })
    })
    return headings
}

// ---------------------------------------------------------------------------------------------
// Markdown headings

const ATX_HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** A heading's text without its Markdown: links and images as their text, no emphasis marks or code ticks. */
function plainHeadingText(text: string): string {
    return text
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\\([!-/:-@[-`{-~])/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
}

/** The ATX headings outside fenced code, and where each fenced block is: [start of its opening line, end of its closing line]. */
function scanMarkdown(content: string): { headings: FoundHeading[]; fences: Array<[number, number]> } {
    const headings: FoundHeading[] = []
    const fences: Array<[number, number]> = []
    let fence = null as { marker: string; length: number; start: number } | null
    forEachLine(content, (start, end) => {
        let first = start
        while (first < end && first - start < 3 && content.charCodeAt(first) === 32) first++
        const marker = content[first]
        if (marker !== '#' && marker !== '`' && marker !== '~') return
        const line = content.slice(start, end)
        const fenceLine = CODE_FENCE.exec(line)
        if (fence) {
            if (fenceLine && fenceLine[1][0] === fence.marker && fenceLine[1].length >= fence.length && !fenceLine[2].trim()) {
                fences.push([fence.start, end])
                fence = null
            }
            return
        }
        // An info string after ``` may not hold a backtick (CommonMark): ```foo``` is inline code.
        if (fenceLine && !(fenceLine[1][0] === '`' && fenceLine[2].includes('`'))) {
            fence = { marker: fenceLine[1][0], length: fenceLine[1].length, start }
            return
        }
        const heading = ATX_HEADING.exec(line)
        if (!heading) return
        const title = plainHeadingText(heading[2].trim().replace(/(?:^|[ \t])#+$/, ''))
        if (title) headings.push({ title, level: heading[1].length, start })
    })
    // A fence never closed runs to the end of the text.
    if (fence) fences.push([fence.start, content.length])
    return { headings, fences }
}

// ---------------------------------------------------------------------------------------------
// Pages

interface Section {
    start: number
    end: number
    titles: string[]
}

function isSpace(code: number): boolean {
    return code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a)
        || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff
}

/** Non-whitespace characters in [start, end), counted up to `cap`. */
function countNonSpace(content: string, start: number, end: number, cap: number): number {
    let count = 0
    for (let index = start; index < end && count < cap; index++) {
        if (!isSpace(content.charCodeAt(index))) count++
    }
    return count
}

/** The sections between the headings that break pages, with the short ones joined to a neighbour. */
function groupSections(content: string, breaks: FoundHeading[]): Section[] {
    const sections: Section[] = []
    if (breaks.length === 0 || breaks[0].start > 0) sections.push({ start: 0, end: breaks[0]?.start ?? content.length, titles: [] })
    breaks.forEach((heading, index) => {
        sections.push({ start: heading.start, end: breaks[index + 1]?.start ?? content.length, titles: [heading.title] })
    })

    const groups: Section[] = []
    let pending: Section | null = null
    let pendingNonSpace = 0
    for (const section of sections) {
        if (pending) {
            pending.end = section.end
            pending.titles.push(...section.titles)
        } else {
            pending = { ...section, titles: [...section.titles] }
            pendingNonSpace = 0
        }
        pendingNonSpace += countNonSpace(content, section.start, section.end, MIN_PAGE_NON_SPACE - pendingNonSpace)
        if (pendingNonSpace >= MIN_PAGE_NON_SPACE) {
            groups.push(pending)
            pending = null
        }
    }
    if (pending) {
        // Short sections at the very end (全书完, a few lines of 后记) join the page before them.
        const last = groups.at(-1)
        if (last) {
            last.end = pending.end
            last.titles.push(...pending.titles)
        } else {
            groups.push(pending)
        }
    }
    return groups
}

function joinTitles(titles: string[]): string {
    if (titles.length > MAX_JOINED_TITLES) return `${titles[0]} · … · ${titles.at(-1)}`
    return titles.join(' · ')
}

function isInsideFence(fences: Array<[number, number]>, point: number): boolean {
    let low = 0
    let high = fences.length - 1
    while (low <= high) {
        const middle = (low + high) >> 1
        const [start, end] = fences[middle]
        if (point <= start) high = middle - 1
        else if (point > end) low = middle + 1
        else return true
    }
    return false
}

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff

const SENTENCE_ENDS = new Set(['。', '！', '？', '!', '?', '…', '；', ';'])
const CLOSING_MARKS = new Set(['”', '’', '"', '\'', '」', '』', '）', ')', '》', '】'])

/**
 * Where to cut near `ideal`, within [low, high]: at a line start, best one after a blank line and
 * outside fenced code; when one line fills the whole window, after the nearest sentence end; else
 * at `ideal` itself, moved off the middle of a surrogate pair.
 */
function findCut(content: string, low: number, high: number, ideal: number, fences: Array<[number, number]>): number {
    let best = -1
    let bestRank = Infinity
    let bestDistance = Infinity
    // Searched in a slice: indexOf on the whole text would run to its end when one line fills it.
    const window = content.slice(low - 1, high)
    for (let newline = window.indexOf('\n'); newline !== -1; newline = window.indexOf('\n', newline + 1)) {
        const point = low + newline
        const rank = isInsideFence(fences, point) ? 2 : content.charCodeAt(point - 2) === 10 ? 0 : 1
        const distance = Math.abs(point - ideal)
        if (rank < bestRank || (rank === bestRank && distance < bestDistance)) {
            best = point
            bestRank = rank
            bestDistance = distance
        }
    }
    if (best !== -1) return best

    const endsSentence = (point: number) => {
        const ended = SENTENCE_ENDS.has(content[point - 1])
            || (CLOSING_MARKS.has(content[point - 1]) && SENTENCE_ENDS.has(content[point - 2]))
        return ended && !SENTENCE_ENDS.has(content[point]) && !CLOSING_MARKS.has(content[point])
    }
    for (let distance = 0; ideal - distance >= low || ideal + distance <= high; distance++) {
        if (ideal - distance >= low && endsSentence(ideal - distance)) return ideal - distance
        if (ideal + distance <= high && endsSentence(ideal + distance)) return ideal + distance
    }

    if (isLowSurrogate(content.charCodeAt(ideal)) && isHighSurrogate(content.charCodeAt(ideal - 1))) {
        return ideal - 1 >= low ? ideal - 1 : ideal + 1
    }
    return ideal
}

/** The boundaries inside [start, end) that cut it into parts of similar size. */
function cutPoints(content: string, start: number, end: number, fences: Array<[number, number]>): number[] {
    const length = end - start
    const count = Math.ceil(length / PART_CHARS)
    const reach = Math.floor((length / count) * CUT_REACH)
    const points: number[] = []
    let previous = start
    for (let part = 1; part < count; part++) {
        const ideal = start + Math.round((length * part) / count)
        const low = Math.max(previous + 1, ideal - reach)
        const high = Math.min(end - 1, ideal + reach)
        previous = findCut(content, low, high, Math.min(Math.max(ideal, low), high), fences)
        points.push(previous)
    }
    return points
}

/**
 * The innermost heading level that starts a page, null in a text without headings. The two
 * outermost levels in use start pages: # and ## in a document that has #, ## and ###, volumes and
 * chapters in a novel. Headings at this level are what a reader would count as the chapters.
 */
export function innermostPageLevel(headings: ReadonlyArray<{ level: number }>): number | null {
    const levels = [...new Set(headings.map((heading) => heading.level))].sort((left, right) => left - right)
    return levels[1] ?? levels[0] ?? null
}

/**
 * Headings and pages of a material. Pages cover the text with no gap and, unless one line is
 * longer than a page, start at the beginning of a line; an empty text has one empty page.
 *
 * A section cut into parts keeps its title on every part and numbers them (`part` of
 * `partCount`). Pages without a title (the text before the first heading, a text without
 * headings) are each part 1 of 1: there is no section for "2/3" to be a part of, and the reader
 * shows them by their place in the text instead.
 */
export function analyzeMaterial(content: string, format: MaterialFormat): { headings: MaterialHeading[]; pages: MaterialPageInfo[] } {
    let found: FoundHeading[]
    let breaks: FoundHeading[]
    let fences: Array<[number, number]> = []
    if (format === 'markdown') {
        const scanned = scanMarkdown(content)
        found = scanned.headings
        fences = scanned.fences
        const deepest = innermostPageLevel(found)
        breaks = found.filter((heading) => deepest !== null && heading.level <= deepest)
    } else {
        found = findTextHeadings(content)
        breaks = found
    }

    const pages: MaterialPageInfo[] = []
    for (const section of groupSections(content, breaks)) {
        const title = joinTitles(section.titles)
        const bounds = section.end - section.start > MAX_PAGE_CHARS
            ? [section.start, ...cutPoints(content, section.start, section.end, fences), section.end]
            : [section.start, section.end]
        const partCount = title ? bounds.length - 1 : 1
        for (let part = 0; part + 1 < bounds.length; part++) {
            pages.push({ index: pages.length, title, part: title ? part + 1 : 1, partCount, start: bounds[part], end: bounds[part + 1] })
        }
    }

    const headings: MaterialHeading[] = []
    let pageIndex = 0
    for (const heading of found) {
        while (pageIndex + 1 < pages.length && pages[pageIndex + 1].start <= heading.start) pageIndex++
        headings.push({ title: heading.title, level: heading.level, start: heading.start, pageIndex })
    }
    return { headings, pages }
}

/** Page `index` with its text, or null when there is no such page. */
export function readMaterialPage(content: string, pages: MaterialPageInfo[], index: number): MaterialPage | null {
    const page = pages[index]
    return page ? { ...page, text: content.slice(page.start, page.end) } : null
}

// ---------------------------------------------------------------------------------------------
// Search

/** Index of the first value at or after `target` in an ascending list; the list's length when there is none. */
function firstAtOrAfter(values: number[], target: number): number {
    let low = 0
    let high = values.length
    while (low < high) {
        const middle = (low + high) >> 1
        if (values[middle] < target) low = middle + 1
        else high = middle
    }
    return low
}

function pageIndexAt(pages: MaterialPageInfo[], offset: number): number {
    let low = 0
    let high = pages.length - 1
    while (low < high) {
        const middle = (low + high + 1) >> 1
        if (pages[middle].start <= offset) low = middle
        else high = middle - 1
    }
    return low
}

/**
 * Where every match of `query` starts and ends, in reading order, without overlaps. Matching runs
 * on the text as stored, never on a lower-cased copy: lower-casing can change the length of a few
 * characters (İ becomes two), which would shift every offset after them.
 */
function findMatches(content: string, query: string): { starts: number[]; ends: number[] } {
    const starts: number[] = []
    const ends: number[] = []
    if (query.toLowerCase() === query.toUpperCase()) {
        // Nothing in the query has a case (Chinese, digits): a plain scan finds the same, faster.
        for (let at = content.indexOf(query); at !== -1; at = content.indexOf(query, at + query.length)) {
            starts.push(at)
            ends.push(at + query.length)
        }
        return { starts, ends }
    }
    const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
    for (let match = pattern.exec(content); match; match = pattern.exec(content)) {
        starts.push(match.index)
        ends.push(match.index + match[0].length)
    }
    return { starts, ends }
}

/** The text just before a match, on one line: whitespace runs become one space, no half surrogate pair at the cut end. */
function contextBefore(content: string, start: number): string {
    const text = content.slice(Math.max(0, start - CONTEXT_BEFORE * 4), start).replace(/\s+/g, ' ').slice(-CONTEXT_BEFORE)
    return isLowSurrogate(text.charCodeAt(0)) ? text.slice(1) : text
}

function contextAfter(content: string, end: number): string {
    const text = content.slice(end, end + CONTEXT_AFTER * 4).replace(/\s+/g, ' ').slice(0, CONTEXT_AFTER)
    return isHighSurrogate(text.charCodeAt(text.length - 1)) ? text.slice(0, -1) : text
}

/**
 * Matches of `query` (trimmed; literal and case-insensitive) in reading order: how many there are,
 * and the hits from `offset` on, at most `limit` of them. `from`, a character offset, asks for
 * `fromIndex`: the first match at or after it, 0 when every match comes before it.
 */
export function searchMaterial(
    content: string,
    pages: MaterialPageInfo[],
    query: string,
    options: { offset: number; limit: number; from?: number }
): MaterialSearchResult {
    const needle = query.trim()
    const { starts, ends } = needle ? findMatches(content, needle) : { starts: [], ends: [] }
    const total = starts.length
    const hits: MaterialSearchHit[] = []
    const stop = Math.min(total, options.offset + options.limit)
    for (let index = options.offset; index < stop; index++) {
        const start = starts[index]
        const pageIndex = pageIndexAt(pages, start)
        const page = pages[pageIndex]
        hits.push({
            pageIndex,
            pageTitle: page.title,
            start,
            offsetInPage: start - page.start,
            ordinalInPage: index - firstAtOrAfter(starts, page.start),
            before: contextBefore(content, start),
            match: content.slice(start, ends[index]),
            after: contextAfter(content, ends[index]),
        })
    }
    let fromIndex: number | null = null
    if (options.from !== undefined && total > 0) {
        const index = firstAtOrAfter(starts, options.from)
        fromIndex = index === total ? 0 : index
    }
    return { query: needle, total, offset: options.offset, hits, fromIndex }
}
