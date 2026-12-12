/**
 * The title a chapter's title field saves when it is left: what was typed, trimmed, or the
 * chapter's default title when nothing was. Null when that is the title the chapter has already,
 * so leaving the field unchanged sends nothing.
 */
export function chapterTitleToSave(currentTitle: string, typed: string, defaultTitle: string): string | null {
    const title = typed.trim() || defaultTitle
    return title === currentTitle ? null : title
}
