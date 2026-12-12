type ChapterLike = {
    id: string
    actNumber: number
    order: number
    content?: string | null
}

/** The prose of the chapter right before `currentChapterId` in reading order; empty for the first chapter. */
export function findPreviousChapterContent(params: {
    chapters: ChapterLike[]
    currentChapterId?: string | null
}) {
    const currentChapterId = typeof params.currentChapterId === 'string' ? params.currentChapterId.trim() : ''
    if (!currentChapterId) return ''

    const sortedChapters = [...(params.chapters ?? [])].sort((left, right) => {
        if (left.actNumber !== right.actNumber) return left.actNumber - right.actNumber
        if (left.order !== right.order) return left.order - right.order
        return left.id.localeCompare(right.id)
    })
    const chapterIndex = sortedChapters.findIndex((chapter) => chapter.id === currentChapterId)
    if (chapterIndex <= 0) return ''
    return sortedChapters[chapterIndex - 1]?.content ?? ''
}
