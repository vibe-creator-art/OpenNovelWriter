export const NOVEL_EXPORT_FORMATS = ['txt', 'docx'] as const
export type NovelExportFormat = (typeof NOVEL_EXPORT_FORMATS)[number]

export type NovelExportRequest = {
    chapterIds: string[]
    format: NovelExportFormat
    includeActTitles?: boolean
    numberedHeadings?: boolean
}

export type ExportAct = {
    number: number
    title: string | null
}

export type ExportChapter = {
    id: string
    title: string
    actNumber: number
    order: number
    chapterNumber?: number
    /** The prose, as Tiptap HTML; an `<hr>` is a section break. */
    content: string
}

export type AssembleOptions = {
    includeActTitles: boolean
    numberedHeadings: boolean
    language: string
}

/** A paragraph, in pieces of one color each; `color` is `#rrggbb`, or null for plain text. */
export type ManuscriptLine = Array<{ text: string; color: string | null }>

export type ManuscriptBlock =
    | { type: 'act-title'; text: string }
    | { type: 'chapter-title'; text: string }
    | { type: 'section-break' }
    | { type: 'paragraphs'; lines: ManuscriptLine[] }
