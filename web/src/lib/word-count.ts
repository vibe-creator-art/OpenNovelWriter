import { isSectionBreakLine } from '@/lib/html-to-text'

export function isCjkLanguage(language: string | null | undefined): boolean {
    const normalized = (language ?? '').trim().toLowerCase()
    return normalized.startsWith('zh') || normalized.startsWith('ja') || normalized.startsWith('ko')
}

export function countWordsByLanguage(text: string, language: string | null | undefined): number {
    const trimmed = (text ?? '').trim()
    if (!trimmed) return 0

    if (isCjkLanguage(language)) {
        return trimmed.replace(/\s/g, '').length
    }

    return trimmed.split(/\s+/).filter(Boolean).length
}


const CJK_CHARACTER = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g

/**
 * Length of prose as the server counts a chapter (`calculateManuscriptWordCount`): each CJK character,
 * plus each run of anything else between spaces. A line that reads `* * *` once its spaces are
 * evened out counts nothing: it is how an `<hr>` reads in plain text, and a paragraph typed that
 * way is a section break too.
 */
export function countManuscriptWords(text: string): number {
    const prose = text.split('\n').filter((line) => !isSectionBreakLine(line)).join('\n')
    const cjk = prose.match(CJK_CHARACTER)?.length ?? 0
    return cjk + prose.replace(CJK_CHARACTER, ' ').split(/\s+/).filter(Boolean).length
}
