import { tokenizeForRetrieval } from '@/lib/server/retrieval-algorithms'

/** How much of a chapter a search result quotes. Ten results stay near 6,000 characters. */
export const CHAPTER_EXCERPT_COUNT = 2
export const CHAPTER_EXCERPT_CHARACTERS = 300

/**
 * A passage of a chapter's file as it stands there, with its first and last line, counted from 1. `score`: how much
 * of the query it holds, to compare the passages of one chapter by.
 */
export type ChapterExcerpt = { firstLine: number; lastLine: number; text: string; score: number }

/** A line of the prose, or a part of one that is longer than an excerpt. */
type Piece = {
    line: number
    text: string
    startsLine: boolean
    endsLine: boolean
    /** The tokens of the query found in it. */
    tokens: Set<string>
}

type Window = { start: number; end: number; score: number }

const SENTENCES = new Intl.Segmenter(undefined, { granularity: 'sentence' })
const LONGEST_PART = new RegExp(`[^]{1,${CHAPTER_EXCERPT_CHARACTERS}}`, 'gu')

/** Cuts a line that is longer than an excerpt between sentences, and inside a sentence only when that alone is longer. */
function splitLine(line: string) {
    if (line.length <= CHAPTER_EXCERPT_CHARACTERS) return [line]
    const parts: string[] = []
    for (const { segment } of SENTENCES.segment(line)) {
        for (const part of segment.match(LONGEST_PART) ?? []) {
            const previous = parts.at(-1)
            if (previous !== undefined && previous.length + part.length <= CHAPTER_EXCERPT_CHARACTERS) {
                parts[parts.length - 1] = previous + part
            } else {
                parts.push(part)
            }
        }
    }
    return parts
}

function toPieces(lines: string[], firstProseLine: number, tokenWeights: Map<string, number>) {
    const pieces: Piece[] = []
    for (let line = firstProseLine; line <= lines.length; line += 1) {
        if (!lines[line - 1].trim()) continue
        const parts = splitLine(lines[line - 1])
        parts.forEach((text, index) => pieces.push({
            line,
            text,
            startsLine: index === 0,
            endsLine: index === parts.length - 1,
            tokens: new Set(tokenizeForRetrieval(text).filter((token) => tokenWeights.has(token))),
        }))
    }
    return pieces
}

/**
 * The run of neighbouring pieces that fits one excerpt and holds the most of the query, each token counted
 * once. Of neighbouring runs that hold the same, the middle one: what matched has text around it.
 */
function findBestWindow(pieces: Piece[], tokenWeights: Map<string, number>): Window {
    const windows = pieces.map((_, start): Window => {
        const found = new Set<string>()
        let score = 0
        let length = 0
        let end = start
        while (end < pieces.length && (end === start || length + pieces[end].text.length <= CHAPTER_EXCERPT_CHARACTERS)) {
            length += pieces[end].text.length
            for (const token of pieces[end].tokens) {
                if (found.has(token)) continue
                found.add(token)
                score += tokenWeights.get(token) ?? 0
            }
            end += 1
        }
        return { start, end, score }
    })
    const highest = windows.reduce((score, window) => Math.max(score, window.score), 0)
    // The same tokens add up to slightly different sums in another order.
    const isBest = (window: Window | undefined) => window !== undefined && window.score > highest - 1e-9
    const first = windows.findIndex(isBest)
    if (highest === 0) return windows[first]
    let last = first
    while (isBest(windows[last + 1])) last += 1
    return windows[Math.floor((first + last) / 2)]
}

function quote(pieces: Piece[], score: number): ChapterExcerpt {
    const first = pieces[0]
    const last = pieces[pieces.length - 1]
    // Only blank lines were left out between two pieces.
    const text = pieces.reduce(
        (result, piece, index) => result + (index > 0 ? '\n'.repeat(piece.line - pieces[index - 1].line) : '') + piece.text,
        ''
    )
    return {
        firstLine: first.line,
        lastLine: last.line,
        text: `${first.startsLine ? '' : '…'}${text}${last.endsLine ? '' : '…'}`,
        score,
    }
}

/**
 * The passages of a chapter's file that hold the most of a query, in the order they stand in the file.
 * `tokenWeights` says how much each token of the query counts (rankBm25WithWeights). A chapter whose prose
 * holds none of them is quoted from its opening.
 */
export function pickChapterExcerpts(
    chapter: { markdown: string; firstProseLine: number },
    tokenWeights: Map<string, number>
): ChapterExcerpt[] {
    const pieces = toPieces(chapter.markdown.split('\n'), chapter.firstProseLine, tokenWeights)
    let stretches = pieces.length > 0 ? [pieces] : []
    const excerpts: ChapterExcerpt[] = []
    while (excerpts.length < CHAPTER_EXCERPT_COUNT && stretches.length > 0) {
        const candidates = stretches.map((stretch) => ({ stretch, window: findBestWindow(stretch, tokenWeights) }))
        const best = candidates.reduce((left, right) => right.window.score > left.window.score ? right : left)
        if (best.window.score === 0 && excerpts.length > 0) break
        excerpts.push(quote(best.stretch.slice(best.window.start, best.window.end), best.window.score))
        // The next one comes from what is left on either side, never across this one.
        stretches = stretches.flatMap((stretch) => stretch === best.stretch
            ? [stretch.slice(0, best.window.start), stretch.slice(best.window.end)].filter((rest) => rest.length > 0)
            : [stretch])
    }
    return excerpts.sort((left, right) => left.firstLine - right.firstLine)
}

/**
 * The end of a chapter's prose as it stands in its file: at most `most` characters, from the start of a line or a
 * sentence where one is near. `whole`: nothing was left out.
 */
export function quoteChapterEnding(chapter: { markdown: string; firstProseLine: number }, most: number) {
    const prose = chapter.markdown.split('\n').slice(chapter.firstProseLine - 1).join('\n').trimEnd()
    if (prose.length <= most) return { firstLine: chapter.firstProseLine, text: prose, whole: true }
    // One character is for the mark of the cut.
    const cut = prose.length - Math.max(0, most - 1)
    const near = prose.slice(cut, cut + Math.floor(most / 4))
    const boundary = /\n+/.exec(near) ?? /[。！？…][」』”’）]*|[.!?]["'”’)]*\s+/.exec(near)
    let start = cut + (boundary ? boundary.index + boundary[0].length : 0)
    while (prose[start] === '\n') start += 1
    return {
        firstLine: chapter.firstProseLine + prose.slice(0, start).split('\n').length - 1,
        text: `${prose[start - 1] === '\n' ? '' : '…'}${prose.slice(start)}`,
        whole: false,
    }
}
