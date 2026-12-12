import { countWordsByLanguage } from '@/lib/word-count'
import { parsePromptSections, sectionBody, type ParsedPrompt } from '@/components/editor/prompt-preview/prompt-sections'

// What the preview shows of each rendered message, worked out once when it opens.

/** A section this long or longer opens folded. */
export const LONG_SECTION_CHARS = 1500

// Under these, the folded view would show the whole section anyway, so it does not fold.
const FOLDABLE_SECTION_CHARS = 500
const FOLDABLE_SECTION_LINES = 8

export type PreviewSection = {
    /** Unique in the preview, and the id it has in the navigation. */
    key: string
    name: string
    /** The lines of its opening and closing tags. */
    open: number
    close: number
    count: number
    foldable: boolean
    startsFolded: boolean
}

export type PreviewMessage = {
    key: string
    role: string
    content: string
    /** Nothing but spaces: the send paths drop it. */
    empty: boolean
    count: number
    parsed: ParsedPrompt
    sections: PreviewSection[]
}

export function isEmptyPromptMessage(content: string) {
    return content.trim() === ''
}

export function buildPromptPreview(
    messages: readonly { role: string; content: string }[],
    language: string | null | undefined
): PreviewMessage[] {
    return messages.map((message, index) => {
        const key = `m${index}`
        const empty = isEmptyPromptMessage(message.content)
        const parsed = parsePromptSections(empty ? '' : message.content)
        const sections = parsed.sections.map((section, sectionIndex): PreviewSection => {
            const body = sectionBody(parsed, section)
            return {
                key: `${key}s${sectionIndex}`,
                name: section.name,
                open: section.open,
                close: section.close,
                count: countWordsByLanguage(body, language),
                foldable: body.length > FOLDABLE_SECTION_CHARS || section.close - section.open - 1 > FOLDABLE_SECTION_LINES,
                startsFolded: body.length >= LONG_SECTION_CHARS,
            }
        })
        return {
            key,
            role: String(message.role),
            content: message.content,
            empty,
            count: empty ? 0 : countWordsByLanguage(message.content, language),
            parsed,
            sections,
        }
    })
}

/** The section of the message that holds the line, if any: its tag lines count as in it. */
export function sectionAtLine(message: PreviewMessage, line: number) {
    return message.sections.find((section) => section.open <= line && line <= section.close) ?? null
}
