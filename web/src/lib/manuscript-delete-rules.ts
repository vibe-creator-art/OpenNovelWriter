import type { Chapter } from '@/lib/api'
import { htmlToText, isSectionBreakLine } from '@/lib/html-to-text'

/** Whether the HTML holds any text. Section breaks alone are not text. */
export const hasBodyText = (html: string | null | undefined) =>
    htmlToText(html ?? '', { paragraphSeparator: '\n' })
        .split('\n')
        .some((line) => line.trim().length > 0 && !isSectionBreakLine(line))

export const chapterHasBodyContent = (chapter: Pick<Chapter, 'content'>) => hasBodyText(chapter.content)

export const canDeleteChapterDirectly = (chapter: Pick<Chapter, 'content'>) =>
    !chapterHasBodyContent(chapter)

export const canDeleteActDirectly = (chapters: Pick<Chapter, 'content'>[]) =>
    chapters.every(canDeleteChapterDirectly)
