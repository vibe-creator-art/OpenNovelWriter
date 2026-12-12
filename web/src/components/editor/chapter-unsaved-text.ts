/** Text the author typed that is not stored yet, and the stored text the edit started from. */
export type UnsavedChapterText = { content: string; base: string }

/**
 * What one chapter editor has not saved yet. The base goes with the save, so the server merges the
 * edit into the chapter instead of overwriting it when the chapter was changed meanwhile (Agent
 * wrote to it).
 *
 * The base of a new edit is the stored text the editor's document holds when the edit is made.
 * Right after a save that is the text the save sent, until the editor's document is brought in line
 * with the chapter as stored: the server may have merged the save with a change from elsewhere, and
 * an edit made before the document shows that change must not count as removing it.
 */
export function createChapterUnsavedText(storedContent: string) {
    // The stored text the document holds, apart from unsaved text.
    let shown = storedContent
    let unsaved: UnsavedChapterText | null = null

    return {
        /** The unsaved text, or null when the document holds stored text only. */
        get current() {
            return unsaved
        },
        /** The author changed the document to `content`. */
        edited(content: string) {
            unsaved = { content, base: unsaved?.base ?? shown }
        },
        /**
         * The document was brought in line with the chapter as stored. While text is unsaved the
         * document keeps the author's text, so then this changes nothing.
         */
        synced(content: string) {
            if (!unsaved) shown = content
        },
        /**
         * `sent` was stored. Returns whether the author typed since it was sent: that text stays
         * unsaved, on top of what was sent.
         */
        saved(sent: string) {
            shown = sent
            if (unsaved && unsaved.content !== sent) {
                unsaved = { content: unsaved.content, base: sent }
                return true
            }
            unsaved = null
            return false
        },
        /** Forget the unsaved text: its chapter is gone. */
        discard() {
            unsaved = null
        },
    }
}

export type ChapterUnsavedText = ReturnType<typeof createChapterUnsavedText>
