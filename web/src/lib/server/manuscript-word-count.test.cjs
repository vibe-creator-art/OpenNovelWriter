/* eslint-disable @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const test = require('node:test')

const { calculateManuscriptWordCount, updateChapterContentWithStats } = require('./manuscript-word-count.cjs')

const p = (...texts) => texts.map((text) => `<p>${text}</p>`).join('')

/** A novel of two chapters: just enough of Prisma for the content writer. */
function createDb(content) {
    const chapter = { id: 'chapter-1', novelId: 'novel-1', content, wordCount: calculateManuscriptWordCount(content) }
    const other = { id: 'chapter-2', novelId: 'novel-1', content: p('另一章。'), wordCount: 4 }
    const writingDays = []
    const retrievalIndexes = []
    const tx = {
        chapter: {
            findUnique: async ({ where }) => (where.id === chapter.id ? { ...chapter } : null),
            update: async ({ data }) => ({ ...Object.assign(chapter, data) }),
            aggregate: async ({ where }) => ({
                _sum: { wordCount: [chapter, other].filter((row) => row.novelId === where.novelId).reduce((sum, row) => sum + row.wordCount, 0) },
            }),
        },
        chapterRetrievalIndex: {
            deleteMany: async ({ where }) => { retrievalIndexes.push({ chapterId: where.chapterId, searchText: null }) },
            upsert: async ({ where, create }) => { retrievalIndexes.push({ chapterId: where.chapterId, searchText: create.searchText }) },
        },
        novelWritingDay: { upsert: async ({ create }) => { writingDays.push(create) } },
    }
    return { chapter, writingDays, retrievalIndexes, prisma: { $transaction: (run) => run(tx) } }
}

test('a section break adds nothing to the word count', () => {
    assert.equal(calculateManuscriptWordCount(p('林羽推开门。', 'He said hello.')), 9)
    assert.equal(calculateManuscriptWordCount(`${p('林羽推开门。')}<hr>${p('He said hello.')}`), 9)
    assert.equal(calculateManuscriptWordCount('<hr>'), 0)
})

test('a paragraph or line that reads * * * is a section break typed by hand and adds nothing either', () => {
    assert.equal(calculateManuscriptWordCount(`${p('林羽推开门。')}${p('* * *')}${p('He said hello.')}`), 9)
    assert.equal(calculateManuscriptWordCount(p('*  *&nbsp;*')), 0)
    assert.equal(calculateManuscriptWordCount('<p><em>* * *</em></p>'), 0)
    assert.equal(calculateManuscriptWordCount('<p>他说<br>* * *<br>然后</p>'), 4)
    // Asterisks inside a line of text, or not spaced as a break, are text.
    assert.equal(calculateManuscriptWordCount(p('他说 * * * 然后')), 7)
    assert.equal(calculateManuscriptWordCount(p('***')), 1)
})

test('a save counts the chapter\'s own content, and the day and the novel total move with it', async () => {
    const { chapter, writingDays, retrievalIndexes, prisma } = createDb(p('林羽推开门。'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, `${p('林羽推开门。')}<hr>${p('屋里没有人。')}`)

    assert.equal(chapter.wordCount, 12)
    assert.equal(result.chapter.wordCount, 12)
    assert.equal(result.delta, 6)
    // The other chapter's 4 words are part of the novel total.
    assert.equal(result.endingWordCount, 16)
    assert.deepEqual(writingDays.map(({ novelId, netWordCount, endingWordCount }) => [novelId, netWordCount, endingWordCount]), [['novel-1', 6, 16]])
    assert.deepEqual(retrievalIndexes, [{ chapterId: 'chapter-1', searchText: '林羽推开门。\n屋里没有人。' }])
})

test('a name that is half bold or colored is one word, and is found by it', async () => {
    const { chapter, retrievalIndexes, prisma } = createDb('')
    await updateChapterContentWithStats(prisma, chapter.id, '<p>洛<span style="color: rgb(204, 0, 0);">海</span>瑶 met Lu<strong>na</strong></p>')
    assert.equal(chapter.wordCount, 5)
    assert.equal(retrievalIndexes[0].searchText, '洛海瑶 met Luna')
})

test('a save without stats leaves the writing days alone', async () => {
    const { chapter, writingDays, prisma } = createDb(p('旧'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, p('新的一段'), { recordStats: false })

    assert.equal(result.endingWordCount, 8)
    assert.deepEqual(writingDays, [])
})

test('a save of a chapter that is not there fails', async () => {
    const { prisma } = createDb('')
    await assert.rejects(updateChapterContentWithStats(prisma, 'no-such-chapter', p('新')), /Chapter no-such-chapter was not found/)
})

test('a save without a base replaces the stored content', async () => {
    const { chapter, prisma } = createDb(p('旧'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, p('新'))

    assert.equal(chapter.content, p('新'))
    assert.deepEqual(result.dropped, [])
})

test('a save whose base is still the stored content replaces it', async () => {
    const { chapter, prisma } = createDb(p('一', '二'))
    await updateChapterContentWithStats(prisma, chapter.id, p('一', '二，接着写'), { baseContent: p('一', '二') })

    assert.equal(chapter.content, p('一', '二，接着写'))
})

test('a save made on older content is merged into what Agent wrote since', async () => {
    // The author typed in paragraph 3 while Agent rewrote paragraph 1.
    const { chapter, prisma } = createDb(p('Agent 改过的一', '二', '三'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, p('一', '二', '三，作者接着写'), {
        baseContent: p('一', '二', '三'),
    })

    assert.equal(chapter.content, p('Agent 改过的一', '二', '三，作者接着写'))
    assert.equal(result.chapter.content, chapter.content)
    assert.equal(result.previousContent, p('Agent 改过的一', '二', '三'))
    assert.deepEqual(result.dropped, [])
    // Counted on the merged text, not on what the author sent.
    assert.equal(chapter.wordCount, 13)
})

test('where both changed the same paragraph the author\'s text is stored and Agent\'s is reported', async () => {
    const { chapter, prisma } = createDb(p('一', 'Agent 的二'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, p('一', '作者的二'), { baseContent: p('一', '二') })

    assert.equal(chapter.content, p('一', '作者的二'))
    // Where Agent's paragraph stood in the content the save replaced.
    assert.deepEqual(result.dropped, [{ beforeHtml: p('二'), afterHtml: p('Agent 的二'), start: 1, end: 2 }])
})

test('sending the same save twice does not merge it with itself', async () => {
    const { chapter, prisma } = createDb(p('一', '二，接着写'))
    const result = await updateChapterContentWithStats(prisma, chapter.id, p('一', '二，接着写'), { baseContent: p('一', '二') })

    assert.equal(chapter.content, p('一', '二，接着写'))
    assert.deepEqual(result.dropped, [])
})
