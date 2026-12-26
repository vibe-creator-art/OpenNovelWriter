import { SECTION_BREAK_TEXT } from '@/lib/html-to-text'
import type { ManuscriptBlock } from './types'

export function renderTxt(blocks: ManuscriptBlock[]) {
    const parts: string[] = []

    for (const block of blocks) {
        switch (block.type) {
            case 'act-title':
            case 'chapter-title':
                if (block.text) parts.push(block.text)
                break
            case 'section-break':
                parts.push(SECTION_BREAK_TEXT)
                break
            case 'paragraphs':
                if (block.lines.length > 0) parts.push(block.lines.map((line) => line.map((piece) => piece.text).join('')).join('\n\n'))
                break
        }
    }

    if (parts.length === 0) return ''
    return `${parts.join('\n\n')}\n`
}
