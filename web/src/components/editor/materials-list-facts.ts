// The numbers in the line of facts under each material in the list.

const WAN = 10_000

/**
 * The values of the `facts.words` message. Below ten thousand it writes `count` in full. From
 * there Chinese counts in 万 (`wan`: at most one decimal below a hundred 万, none from there up)
 * and English uses a compact number (`compact`: "42K"). Each language's message picks its own.
 */
export function materialWordsValues(wordCount: number, locale: string) {
    const wan = wordCount / WAN
    return {
        size: wordCount < WAN ? 'small' : 'large',
        count: wordCount,
        wan: new Intl.NumberFormat(locale, { maximumFractionDigits: wan < 100 ? 1 : 0, useGrouping: false }).format(wan),
        compact: new Intl.NumberFormat(locale, { notation: 'compact' }).format(wordCount),
    }
}

/** How far the author has read, in whole percent from 1 to 100; null before they have started. */
export function materialReadPercent(readOffset: number, charCount: number): number | null {
    if (readOffset === 0 || charCount === 0) return null
    return Math.min(100, Math.max(1, Math.round((readOffset / charCount) * 100)))
}
