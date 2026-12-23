import { mergeBlocks } from '@/lib/merge-blocks.cjs'

// Merges two versions of a text that were written apart from each other: in two windows, or by the
// author and an Agent. All that either side wrote is in the result, also where both wrote in one place.

/** A line with text, and how many line breaks stand in front of it. */
type Line = { text: string; breaks: number }

/** Blank lines go with the line after them: by themselves they would all look alike. */
function splitLines(text: string, breaks: number) {
    const lines: Line[] = []
    for (const line of text.split(/\r?\n/)) {
        if (line.trim()) {
            lines.push({ text: line, breaks })
            breaks = 0
        }
        breaks += 1
    }
    return lines
}

const joinLines = (lines: Line[]) => lines.map((line, index) => (index === 0 ? '' : '\n'.repeat(line.breaks)) + line.text).join('')

const splitSentences = (line: string) => line.match(/.+?(?:[。！？!?；;…]+[”’」』）)"']*\s*|\.\s+|$)/gu) ?? []

/** A sentence that had not come to its end is set apart from the one that follows it now. */
const joinSentences = (sentences: string[]) => sentences.reduce((text, sentence) => (
    text + (/[^。！？!?；;…”’」』）)"'\s]$/u.test(text) ? ' ' : '') + sentence
), '')

function mergeSentences(base: string, mine: string, theirs: string) {
    return joinSentences(mergeBlocks(splitSentences(base), splitSentences(mine), splitSentences(theirs), (sentence) => sentence.trim(),
        (collision) => [...collision.mine, ...collision.theirs]))
}

/**
 * Merges what `mine` and `theirs` made of `base`, a list with an item on every line. An item that
 * both changed is there in both versions, the one of `mine` first.
 */
export function mergeLines(base: string, mine: string, theirs: string) {
    const lines = (text: string) => splitLines(text, 1)
    return joinLines(mergeBlocks(lines(base), lines(mine), lines(theirs), (line) => line.text,
        (collision) => [...collision.mine, ...collision.theirs]))
}

/** A list item, a heading, a quote or a table row: its two versions cannot stand on one line. */
const isMarked = (line: Line) => /^\s*(?:(?:[-*+]|#{1,6}|\d+[.)])\s|[>|])/.test(line.text)

/**
 * The same for prose. In a paragraph that both changed, the sentences are merged in this way.
 * Lines count as the same when `keyOf` gives the same for them, however they are written.
 */
export function mergeProse(base: string, mine: string, theirs: string, keyOf = (line: string) => line) {
    const lines = (text: string) => splitLines(text, 2)
    return joinLines(mergeBlocks(lines(base), lines(mine), lines(theirs), (line) => keyOf(line.text), (collision) => {
        const [was, here, there] = [collision.base, collision.mine, collision.theirs]
        if (was.length !== 1 || here.length !== 1 || there.length !== 1) return [...here, ...there]
        if (isMarked(here[0])) return [here[0], { ...there[0], breaks: 1 }]
        return [{ ...here[0], text: mergeSentences(was[0].text, here[0].text, there[0].text) }]
    }))
}
