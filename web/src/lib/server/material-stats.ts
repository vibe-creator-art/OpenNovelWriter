import type { MaterialFormat, MaterialListItem } from '@/lib/materials'
import { analyzeMaterial, innermostPageLevel } from '@/lib/server/material-text'

/** What the list says about a material's text. */
export type MaterialStats = Pick<MaterialListItem, 'charCount' | 'wordCount' | 'chapterCount' | 'pageCount'>

/** The ranges countManuscriptWords (lib/word-count.ts) takes for CJK characters. */
function isCjk(code: number): boolean {
    return (code >= 0x4e00 && code <= 0x9fff)
        || (code >= 0x3400 && code <= 0x4dbf)
        || (code >= 0x3040 && code <= 0x30ff)
        || (code >= 0xac00 && code <= 0xd7af)
}

/** What `\s` matches. */
function isSpace(code: number): boolean {
    return code === 0x20 || (code >= 0x09 && code <= 0x0d) || code === 0x3000 || code === 0xa0
        || (code > 0xff && (
            code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029
            || code === 0x202f || code === 0x205f || code === 0xfeff
        ))
}

/**
 * Words as a chapter's are counted (countManuscriptWords): each CJK character, and each run of
 * anything else between spaces. One pass with no copies of the text: a material can be millions of
 * characters long.
 */
export function countMaterialWords(text: string): number {
    let count = 0
    let inRun = false
    for (let index = 0; index < text.length; index++) {
        const code = text.charCodeAt(index)
        if (isCjk(code)) {
            count++
            inRun = false
        } else if (isSpace(code)) {
            inRun = false
        } else if (!inRun) {
            count++
            inRun = true
        }
    }
    return count
}

export function measureMaterial(content: string, format: MaterialFormat): MaterialStats {
    const { headings, pages } = analyzeMaterial(content, format)
    const chapterLevel = innermostPageLevel(headings)
    return {
        charCount: content.length,
        wordCount: countMaterialWords(content),
        chapterCount: headings.filter((heading) => heading.level === chapterLevel).length,
        pageCount: pages.length,
    }
}

// A material's text never changes after its import, so what was measured from it holds for as long
// as the server runs. Nothing is stored: the numbers always come from the rules as they are now.
const measured = new Map<string, Promise<MaterialStats | null>>()

/**
 * The stats of a stored material, measured the first time they are asked for. `loadContent` reads
 * its text, null when the material is gone. Asked twice at once, the text is read once.
 */
export function materialStats(id: string, format: MaterialFormat, loadContent: () => Promise<string | null>): Promise<MaterialStats | null> {
    const known = measured.get(id)
    if (known) return known
    const measuring = loadContent().then((content) => (content === null ? null : measureMaterial(content, format)))
    measured.set(id, measuring)
    // A failed read, or a material that is gone, is asked for again next time.
    measuring.then((stats) => {
        if (stats === null && measured.get(id) === measuring) measured.delete(id)
    }, () => {
        if (measured.get(id) === measuring) measured.delete(id)
    })
    return measuring
}

/** Keeps the stats of a text that has just been measured, at its import. */
export function rememberMaterialStats(id: string, stats: MaterialStats) {
    measured.set(id, Promise.resolve(stats))
}

export function forgetMaterialStats(id: string) {
    measured.delete(id)
}
