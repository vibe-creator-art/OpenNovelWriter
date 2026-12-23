/**
 * Runs `update`, which may put a newer version of the text into the field the author is in. The
 * browser moves the caret to the end of such a text; here it stays at its place.
 */
export function keepCaret(update: () => void) {
    const field = document.activeElement
    const isTextField = field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement
    if (!isTextField || field.selectionStart === null || field.selectionEnd === null) {
        update()
        return
    }
    const { value, selectionStart, selectionEnd } = field
    update()
    if (field.value === value) return
    field.setSelectionRange(moveCaret(value, field.value, selectionStart), moveCaret(value, field.value, selectionEnd))
}

/** The place in `after` of a caret that stood at `caret` in `before`, an older version of the text. */
export function moveCaret(before: string, after: string, caret: number) {
    let same = 0
    while (same < caret && before[same] === after[same]) same += 1
    // Something changed in front of it: it keeps its distance from the end.
    return same === caret ? caret : Math.max(same, after.length - (before.length - caret))
}
