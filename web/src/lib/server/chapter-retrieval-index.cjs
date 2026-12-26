const crypto = require('node:crypto')

function decodeHtmlEntities(value) {
    return String(value)
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
        .replace(/&amp;/g, '&')
}

function chapterHtmlToRetrievalText(html) {
    return decodeHtmlEntities(
        String(html ?? '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/\s*(p|h[1-6]|blockquote|pre|li|tr)\s*>/gi, '\n')
            .replace(/<hr\b[^>]*>|<\/\s*(td|th)\s*>/gi, ' ')
            // What is left stands inside a line: a name that is half bold or colored is still found.
            .replace(/<[^>]+>/g, '')
    )
        .normalize('NFKC')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

function hashRetrievalText(text) {
    return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex')
}

async function syncChapterRetrievalIndex(db, input) {
    const searchText = chapterHtmlToRetrievalText(input.content)
    if (!searchText) {
        await db.chapterRetrievalIndex.deleteMany({ where: { chapterId: input.chapterId } })
        return null
    }

    const contentHash = hashRetrievalText(searchText)
    return db.chapterRetrievalIndex.upsert({
        where: { chapterId: input.chapterId },
        create: {
            chapterId: input.chapterId,
            novelId: input.novelId,
            searchText,
            contentHash,
        },
        update: {
            novelId: input.novelId,
            searchText,
            contentHash,
        },
    })
}

async function syncNovelChapterRetrievalIndexes(db, novelId) {
    const [chapters, indexes] = await Promise.all([
        db.chapter.findMany({
            where: { novelId },
            select: { id: true, content: true },
        }),
        db.chapterRetrievalIndex.findMany({
            where: { novelId },
            select: { chapterId: true, contentHash: true },
        }),
    ])
    const hashesByChapterId = new Map(indexes.map((index) => [index.chapterId, index.contentHash]))
    let updated = 0

    for (const chapter of chapters) {
        const searchText = chapterHtmlToRetrievalText(chapter.content)
        const contentHash = searchText ? hashRetrievalText(searchText) : null
        if (contentHash && hashesByChapterId.get(chapter.id) === contentHash) continue
        if (!contentHash && !hashesByChapterId.has(chapter.id)) continue
        await syncChapterRetrievalIndex(db, {
            chapterId: chapter.id,
            novelId,
            content: chapter.content,
        })
        updated += 1
    }

    return { chapterCount: chapters.length, updated }
}

module.exports = {
    hashRetrievalText,
    syncChapterRetrievalIndex,
    syncNovelChapterRetrievalIndexes,
}
