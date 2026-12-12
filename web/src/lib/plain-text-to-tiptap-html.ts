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

/** Each non-empty line becomes a paragraph; a thematic-break line becomes a section break (`<hr>`). */
export function plainTextToTiptapHtml(text: string) {
    const normalized = (text ?? '').replace(/\r\n?/g, '\n').trim()
    if (!normalized) return ''

    const lines = normalized
        .split('\n')
        .map((part) => part.trim())
        .filter(Boolean)

    return lines
        .map((line) => (THEMATIC_BREAK_RE.test(line) ? '<hr>' : `<p>${escapeHtml(line)}</p>`))
        .join('')
}
