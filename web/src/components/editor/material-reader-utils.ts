import { MATERIAL_SEARCH_PAGE_SIZE, type MaterialHeading, type MaterialPageInfo, type MaterialSearchHit } from '@/lib/materials'

type PageSpan = Pick<MaterialPageInfo, 'start' | 'end'>

/** The last of some ascending starts that is at or before an offset, -1 when none is. */
function lastAtOrBefore(count: number, startAt: (index: number) => number, offset: number): number {
    let low = 0
    let high = count - 1
    let found = -1
    while (low <= high) {
        const middle = (low + high) >> 1
        if (startAt(middle) <= offset) {
            found = middle
            low = middle + 1
        } else {
            high = middle - 1
        }
    }
    return found
}

/** The page that holds a character offset; the last page past the end, -1 when there are no pages. */
export function pageIndexAt(pages: readonly Pick<MaterialPageInfo, 'start'>[], offset: number): number {
    if (pages.length === 0) return -1
    return Math.max(0, lastAtOrBefore(pages.length, (index) => pages[index].start, offset))
}

/** The last heading at or before an offset: where the reader is in the contents. -1 before the first one. */
export function headingIndexAt(headings: readonly Pick<MaterialHeading, 'start'>[], offset: number): number {
    return lastAtOrBefore(headings.length, (index) => headings[index].start, offset)
}

/**
 * The reading position for a scroll position: the page's start plus the same share of its
 * characters. It stays inside the page, so the bottom of a page does not reopen at the next one.
 */
export function offsetInPage(page: PageSpan, ratio: number): number {
    const length = page.end - page.start
    if (length <= 0) return page.start
    const share = Math.min(1, Math.max(0, ratio))
    return page.start + Math.min(length - 1, Math.round(share * length))
}

/** How far into its page an offset lies, 0 to 1. */
export function ratioInPage(page: PageSpan, offset: number): number {
    const length = page.end - page.start
    if (length <= 0) return 0
    return Math.min(1, Math.max(0, (offset - page.start) / length))
}

/** A page's title as shown: a section cut into parts carries its part, `title (2/3)`. Empty when it has none. */
export function pageTitle(info: Pick<MaterialPageInfo, 'title' | 'part' | 'partCount'>): string {
    if (!info.title) return ''
    return info.partCount > 1 ? `${info.title} (${info.part}/${info.partCount})` : info.title
}

/** Where each line of a text starts. */
export function lineStarts(text: string): number[] {
    const starts = [0]
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1)
    return starts
}

/** The line that holds an offset, given where the lines start. */
export function lineIndexAt(starts: readonly number[], offset: number): number {
    return Math.max(0, lastAtOrBefore(starts.length, (index) => starts[index], offset))
}

/**
 * What a quote of the material looks like in the Agent's message box: the intro line and every
 * selected line as a Markdown quote, then a blank line so the author types below it.
 */
export function buildMaterialQuote(intro: string, selected: string): string {
    const lines = selected.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trimEnd())
    while (lines.length > 0 && !lines[0].trim()) lines.shift()
    while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop()
    return `${[intro, ...lines].map((line) => (line ? `> ${line}` : '>')).join('\n')}\n\n`
}

/** The start of the search window that holds a match. */
export function searchWindowStart(index: number): number {
    return Math.floor(index / MATERIAL_SEARCH_PAGE_SIZE) * MATERIAL_SEARCH_PAGE_SIZE
}

/** Search hits loaded so far, by the index of each window's first hit. */
export type SearchWindows = Readonly<Record<number, readonly MaterialSearchHit[]>>

export function hitAt(windows: SearchWindows, index: number): MaterialSearchHit | null {
    for (const [key, hits] of Object.entries(windows)) {
        const start = Number(key)
        if (index >= start && index < start + hits.length) return hits[index - start]
    }
    return null
}

export type SearchListPart =
    | { kind: 'hits'; start: number; hits: readonly MaterialSearchHit[] }
    /** Matches not loaded yet, [from, to). */
    | { kind: 'gap'; from: number; to: number }

/** The results list in order: loaded runs of hits, with the stretches not loaded yet between them. */
export function searchListParts(windows: SearchWindows, total: number): SearchListPart[] {
    const starts = Object.keys(windows).map(Number).sort((a, b) => a - b)
    const parts: SearchListPart[] = []
    let next = 0
    for (const start of starts) {
        const hits = windows[start]
        const end = start + hits.length
        if (end <= next) continue
        if (start > next) parts.push({ kind: 'gap', from: next, to: start })
        const from = Math.max(start, next)
        parts.push({ kind: 'hits', start: from, hits: hits.slice(from - start) })
        next = end
    }
    if (next < total) parts.push({ kind: 'gap', from: next, to: total })
    return parts
}

/**
 * The last few pages of one material, and the ones on their way. A page asked for twice while it
 * loads is loaded once, so asking ahead for the next page makes "next" instant.
 */
export class MaterialPageCache<Page> {
    private readonly pages = new Map<number, Page>()
    private readonly loads = new Map<number, { promise: Promise<Page>; controller: AbortController }>()

    constructor(
        private readonly load: (index: number, signal: AbortSignal) => Promise<Page>,
        private readonly capacity = 6
    ) {}

    get(index: number): Page | undefined {
        const page = this.pages.get(index)
        if (page !== undefined) {
            this.pages.delete(index)
            this.pages.set(index, page)
        }
        return page
    }

    fetch(index: number): Promise<Page> {
        const cached = this.get(index)
        if (cached !== undefined) return Promise.resolve(cached)
        const loading = this.loads.get(index)
        if (loading) return loading.promise
        const controller = new AbortController()
        const settle = () => {
            if (this.loads.get(index)?.controller === controller) this.loads.delete(index)
        }
        const promise = this.load(index, controller.signal).then(
            (page) => {
                settle()
                this.pages.set(index, page)
                while (this.pages.size > this.capacity) this.pages.delete(this.pages.keys().next().value as number)
                return page
            },
            (error: unknown) => {
                settle()
                throw error
            }
        )
        this.loads.set(index, { promise, controller })
        return promise
    }

    /** Stop loading every page but these. */
    keepLoading(indexes: readonly number[]) {
        for (const [index, entry] of this.loads) {
            if (indexes.includes(index)) continue
            entry.controller.abort()
            this.loads.delete(index)
        }
    }

    clear() {
        this.keepLoading([])
        this.pages.clear()
    }
}

export function isAbortError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}
