/**
 * Materials (资料): read-only reference documents attached to a novel. These are the shapes the
 * server sends and the reader works with. A material's text never reaches the browser whole: the
 * server splits it into pages and the reader asks for one page at a time.
 */

export const MATERIAL_FORMATS = ['text', 'markdown'] as const
/** How the text is split into pages and shown: plain text by chapter titles, Markdown by `#` headings. */
export type MaterialFormat = (typeof MATERIAL_FORMATS)[number]

/** Largest text an import accepts, in UTF-8 bytes. */
export const MATERIAL_MAX_BYTES = 32 * 1024 * 1024

/** File name extensions an import accepts, and the format each one gets. */
export const MATERIAL_FILE_FORMATS: Record<string, MaterialFormat> = {
    '.txt': 'text',
    '.md': 'markdown',
    '.markdown': 'markdown',
}

export const MATERIAL_SEARCH_QUERY_MAX_LENGTH = 100
export const MATERIAL_SEARCH_PAGE_SIZE = 50
/** Hits shown for each material when one query runs over all of a novel's materials. */
export const MATERIAL_SEARCH_HITS_PER_MATERIAL = 5

/** Why the server refused an import. Sent as `code` next to `detail`. */
export type MaterialImportErrorCode = 'too_large' | 'empty' | 'invalid'

/** Longest note the author can keep on a material, in characters. */
export const MATERIAL_NOTE_MAX_LENGTH = 100

export interface MaterialSummary {
    id: string
    name: string
    format: MaterialFormat
    /** What the author keeps the material for, in a line; empty when they have not said. */
    note: string
    /** Where the reader left off: a character offset into the text. */
    readOffset: number
    order: number
    novelId: string
    createdAt: string
    updatedAt: string
}

/** A material as the list shows it: with the size of its text and how the reader divides it. */
export interface MaterialListItem extends MaterialSummary {
    /** Length of the text, in the units `readOffset` counts in. */
    charCount: number
    /** Words as a chapter's are counted: each CJK character, and each run of anything else between spaces. */
    wordCount: number
    /** Headings at the innermost level that starts a page: the chapters of a novel. 0 when the text has no headings. */
    chapterCount: number
    /** Pages the reader shows the text in. */
    pageCount: number
}

/** A title found in the text. */
export interface MaterialHeading {
    title: string
    /** 1 is the outermost level. */
    level: number
    /** Character offset of the heading line in the whole text. */
    start: number
    /** The page that holds it. */
    pageIndex: number
}

/** One page: the characters [start, end) of the text. Pages follow each other with no gap. */
export interface MaterialPageInfo {
    index: number
    /** The heading the page belongs to; empty before the first heading, or when the text has none. */
    title: string
    /** A section too long for one page is cut into parts: this page is part `part` of `partCount`, counted from 1. */
    part: number
    partCount: number
    start: number
    end: number
}

export interface MaterialDocument extends MaterialSummary {
    charCount: number
    headings: MaterialHeading[]
    pages: MaterialPageInfo[]
}

export interface MaterialPage extends MaterialPageInfo {
    text: string
}

export interface MaterialSearchHit {
    pageIndex: number
    pageTitle: string
    /** Character offset of the match in the whole text. */
    start: number
    /** Character offset of the match in its page's text. */
    offsetInPage: number
    /** Which match this is on its page, counted from 0. */
    ordinalInPage: number
    /** The text around the match, on one line. `match` is the matched text as it is written in the material. */
    before: string
    match: string
    after: string
}

/** A window of the matches in one material, in reading order. */
export interface MaterialSearchResult {
    query: string
    total: number
    /** Index of `hits[0]` among all the matches. */
    offset: number
    hits: MaterialSearchHit[]
    /**
     * When the request named a place in the text (`from`, a character offset): the index, among all
     * the matches, of the first one at or after it, or 0 when every match comes before it. Null when
     * no place was named or nothing matched.
     */
    fromIndex: number | null
}

/** One query over all of a novel's materials: the ones with a match, in list order, each with its first hits. */
export interface NovelMaterialSearchResult {
    query: string
    materials: Array<{
        id: string
        name: string
        format: MaterialFormat
        total: number
        hits: MaterialSearchHit[]
    }>
}

/** The format an imported file gets from its name, or null when the extension is not accepted. */
export function materialFormatFromFileName(fileName: string): MaterialFormat | null {
    const match = /\.[^./\\]+$/.exec(fileName)
    return match ? MATERIAL_FILE_FORMATS[match[0].toLowerCase()] ?? null : null
}
