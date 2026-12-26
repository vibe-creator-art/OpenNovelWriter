const { isSectionBreakLine, mergeChapterContent } = require('./manuscript-edit.cjs')
const { syncChapterRetrievalIndex } = require('./chapter-retrieval-index.cjs')

// The words of manuscript HTML on one line. A section break (<hr>), and a line that reads as one
// (`* * *`), is not text: the editor's counts skip those lines of the plain text too (word-count.ts).
function htmlToPlainText(html) {
    return String(html ?? '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<hr\b[^>]*>|<\/(p|h[1-6]|blockquote|pre|li|td|th)\s*>/gi, '\n')
        // What is left stands inside a line: a word that is half bold or colored is still one word.
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .split('\n')
        .filter((line) => !isSectionBreakLine(line))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function calculateManuscriptWordCount(content) {
    const text = htmlToPlainText(content)
    if (!text) return 0

    const cjkCharacters = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g)?.length || 0
    const latinWords = text
        .replace(/[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length

    return cjkCharacters + latinWords
}

function getLocalDateKey(date = new Date()) {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
}

async function getNovelTotalWordCount(db, novelId) {
    const aggregate = await db.chapter.aggregate({
        where: { novelId },
        _sum: { wordCount: true },
    })
    return aggregate._sum.wordCount ?? 0
}

async function recordNovelWritingDelta(db, novelId, delta, dateKey = getLocalDateKey()) {
    const endingWordCount = await getNovelTotalWordCount(db, novelId)
    if (delta !== 0) {
        await db.novelWritingDay.upsert({
            where: { novelId_dateKey: { novelId, dateKey } },
            create: { novelId, dateKey, netWordCount: delta, endingWordCount },
            update: { netWordCount: { increment: delta }, endingWordCount },
        })
    }
    return endingWordCount
}

/**
 * Write a chapter's content and keep its word count, writing stats and the retrieval index in step.
 * `options.baseContent` is the stored content an author's edit started from: when the chapter has
 * been changed since (Agent wrote to it), the edit is merged into the stored text by block
 * instead of replacing it. `dropped` lists the Agent changes that lost to the author's, with where
 * each stood in `previousContent` (see mergeChapterContent).
 */
async function updateChapterContentWithStats(prisma, chapterId, authorContent, options = {}) {
    const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.chapter.findUnique({
            where: { id: chapterId },
            select: { id: true, content: true, wordCount: true, novelId: true },
        })
        if (!existing) throw new Error(`Chapter ${chapterId} was not found.`)

        let content = authorContent
        let dropped = []
        if (typeof options.baseContent === 'string' && existing.content !== options.baseContent && existing.content !== content) {
            const merge = mergeChapterContent(options.baseContent, content, existing.content)
            content = merge.html
            dropped = merge.dropped
        }

        const wordCount = calculateManuscriptWordCount(content)
        const delta = wordCount - existing.wordCount
        const chapter = await tx.chapter.update({
            where: { id: chapterId },
            data: { content, wordCount },
        })
        await syncChapterRetrievalIndex(tx, {
            chapterId,
            novelId: existing.novelId,
            content,
        })
        const endingWordCount = options.recordStats === false
            ? await getNovelTotalWordCount(tx, existing.novelId)
            : await recordNovelWritingDelta(tx, existing.novelId, delta, options.dateKey)
        return { chapter, previousContent: existing.content, delta, endingWordCount, dropped }
    })

    return result
}

module.exports = {
    calculateManuscriptWordCount,
    getLocalDateKey,
    recordNovelWritingDelta,
    updateChapterContentWithStats,
}
