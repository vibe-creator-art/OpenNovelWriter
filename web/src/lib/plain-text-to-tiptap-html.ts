import { colorEachLine, colorStyle, splitColors } from '@/lib/text-color.cjs'

function escapeHtml(text: string) {
    return text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')
}

/** A line that is a Markdown thematic break: three or more of the same `*`, `-` or `_`, spaces allowed. */
const THEMATIC_BREAK_RE = /^([*_-])(?:[ \t]*\1){2,}$/

function lineToHtml(line: string) {
    return splitColors(line)
        .map(({ text, color }) => (color ? `<span style="${colorStyle(color)}">${escapeHtml(text)}</span>` : escapeHtml(text)))
        .join('')
}

/**
 * Each non-empty line becomes a paragraph; a thematic-break line becomes a section break (`<hr>`).
 * Text between color tags (`<span style="color:…">`) is colored, over several lines too. All else is text.
 */
export function plainTextToTiptapHtml(text: string) {
    const normalized = (text ?? '').replace(/\r\n?/g, '\n').trim()
    if (!normalized) return ''

    const lines = normalized
        .split('\n')
        .map((part) => part.trim())
        .filter(Boolean)

    return colorEachLine(lines.join('\n'), { isPlain: (line) => THEMATIC_BREAK_RE.test(line) })
        .split('\n')
        .filter(Boolean)
        .map((line) => (THEMATIC_BREAK_RE.test(line) ? '<hr>' : `<p>${lineToHtml(line)}</p>`))
        .join('')
}
