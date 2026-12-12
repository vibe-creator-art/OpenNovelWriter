import { prisma } from '@/lib/db'

// Where chapters sit in the book, in the numbering the projection shows. Results carry these so the
// model can check a write, or cite a chapter, without reading the outline again.

/** Chapters in reading order, the order the projection numbers them in. */
export async function chaptersInOrder(novelId: string) {
    const chapters = await prisma.chapter.findMany({
        where: { novelId },
        select: { id: true, title: true, actNumber: true, order: true },
    })
    return chapters.sort((left, right) => left.actNumber - right.actNumber || left.order - right.order || left.id.localeCompare(right.id))
}

/** A chapter's act, book-wide number and neighbours. */
export async function chapterPlace(novelId: string, chapterId: string) {
    const chapters = await chaptersInOrder(novelId)
    const index = chapters.findIndex((chapter) => chapter.id === chapterId)
    return {
        actNumber: chapters[index]?.actNumber ?? null,
        chapterNumber: index + 1,
        previousChapter: chapters[index - 1]?.title ?? null,
        nextChapter: chapters[index + 1]?.title ?? null,
    }
}

/** Book-wide chapter number of every chapter in the novel, by chapter id. */
export async function chapterNumbers(novelId: string) {
    const chapters = await chaptersInOrder(novelId)
    return new Map(chapters.map((chapter, index) => [chapter.id, index + 1]))
}
