import { htmlToText } from '@/lib/html-to-text'
import {
    defaultActTitle,
    defaultChapterTitle,
    numberedActTitle,
    numberedChapterTitle,
} from './labels'
import type {
    AssembleOptions,
    ExportAct,
    ExportChapter,
    ManuscriptBlock,
} from './types'

export function splitParagraphs(text: string) {
    return text
        .replace(/\r\n/g, '\n')
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
}

export function proseText(content: string) {
    return htmlToText(content ?? '', { paragraphSeparator: '\n\n' }).trim()
}

const SECTION_BREAK_RE = /<hr\b[^>]*>/i

/**
 * Prose as blocks: its paragraphs, with a section break at each `<hr>`. A break with no prose on
 * one side of it separates nothing and is left out.
 */
function proseBlocks(content: string): ManuscriptBlock[] {
    const blocks: ManuscriptBlock[] = []
    for (const section of (content ?? '').split(SECTION_BREAK_RE)) {
        const lines = splitParagraphs(proseText(section))
        if (lines.length === 0) continue
        if (blocks.length > 0) blocks.push({ type: 'section-break' })
        blocks.push({ type: 'paragraphs', lines })
    }
    return blocks
}

export function assembleManuscript(
    acts: ExportAct[],
    chapters: ExportChapter[],
    selectedChapterIds: Iterable<string>,
    options: AssembleOptions,
): ManuscriptBlock[] {
    const selected = new Set(selectedChapterIds)
    const chosen = chapters
        .filter((chapter) => selected.has(chapter.id))
        .sort((a, b) => (a.actNumber !== b.actNumber ? a.actNumber - b.actNumber : a.order - b.order))

    const actTitleByNumber = new Map(acts.map((act) => [act.number, act.title]))
    const chapterNumberById = new Map(
        [...chapters]
            .sort((a, b) => (a.actNumber !== b.actNumber ? a.actNumber - b.actNumber : a.order - b.order))
            .map((chapter, index) => [chapter.id, index + 1]),
    )
    const blocks: ManuscriptBlock[] = []
    let lastAct: number | null = null

    for (const chapter of chosen) {
        const chapterNumber = (
            typeof chapter.chapterNumber === 'number' && chapter.chapterNumber > 0
                ? chapter.chapterNumber
                : chapterNumberById.get(chapter.id)
        ) ?? Math.max(chapter.order, 1)

        if (options.includeActTitles && chapter.actNumber !== lastAct) {
            const stored = actTitleByNumber.get(chapter.actNumber)
            blocks.push({
                type: 'act-title',
                text: options.numberedHeadings
                    ? numberedActTitle(options.language, chapter.actNumber, stored)
                    : (stored?.trim() || defaultActTitle(options.language, chapter.actNumber)),
            })
            lastAct = chapter.actNumber
        }

        blocks.push({
            type: 'chapter-title',
            text: options.numberedHeadings
                ? numberedChapterTitle(options.language, chapterNumber, chapter.title)
                : (chapter.title.trim() || defaultChapterTitle(options.language, chapterNumber)),
        })
        blocks.push(...proseBlocks(chapter.content))
    }

    return blocks
}
