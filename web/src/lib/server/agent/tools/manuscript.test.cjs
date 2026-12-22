/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner, jiti, table } = require('./test-harness.cjs')

const { findManuscriptEditPayload } = jiti('@/lib/agent-manuscript-edit')
/** Plain text of manuscript HTML, close enough to count what a test chapter holds. */
const plain = (html) => String(html ?? '').replace(/<[^>]+>/g, '')

/**
 * The manuscript tools over an in-memory novel: `acts`, `chapters` as [id, actNumber, order, title, content],
 * `drafts` as the chapter ids that host a continuation panel.
 */
function manuscript(t, { acts = [], chapters = [], drafts = [], sessionId = 'session' } = {}) {
    const workspace = createSessionWorkspace(t)
    const prisma = {
        novel: { findFirst: async () => ({ id: 'novel', language: 'zh-CN' }) },
        act: table(acts.map((number) => ({ id: `act-${number}`, novelId: 'novel', number, title: null, summary: null })), 'new-act'),
        chapter: table(chapters.map(([id, actNumber, order, title, content = '']) => ({ id, novelId: 'novel', actNumber, order, title, content, summary: null, wordCount: plain(content).length })), 'new-chapter'),
        outline: table([], 'outline'),
        continuationDraft: table(drafts.map((chapterId, index) => ({ panelId: `panel-${index}`, novelId: 'novel', chapterId })), 'draft'),
        manuscriptEdit: table([], 'edit'),
    }
    const createEdit = prisma.manuscriptEdit.create
    let clock = 0
    prisma.manuscriptEdit.create = async ({ data, select }) => {
        const row = await createEdit({ data: { createdAt: new Date(clock += 1000), ...data } })
        return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]))
    }
    prisma.$transaction = (run) => Array.isArray(run) ? Promise.all(run) : run(prisma)
    const embeddingRequests = []
    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma, getPrismaClient: () => prisma },
            '@/lib/server/agent-session-workspace': { refreshAgentSessionNovelContext: async () => {} },
            '@/lib/server/retrieval-auto-embedding': { scheduleNovelEmbeddingUpdate: (input) => { embeddingRequests.push(input) } },
            '@/lib/server/manuscript-word-count': {
                calculateManuscriptWordCount: (html) => plain(html).length,
                updateChapterContentWithStats: async (db, chapterId, html) => {
                    const before = plain((await db.chapter.findUnique({ where: { id: chapterId }, select: { content: true } })).content).length
                    return {
                        chapter: await db.chapter.update({ where: { id: chapterId }, data: { content: html, wordCount: plain(html).length } }),
                        delta: plain(html).length - before,
                    }
                },
            },
            '@/lib/server/story-state': { deactivateStoryEpisodesForChapter: async () => {} },
            '@/lib/server/novel-workspace': {
                syncNovelWorkspaceChapter: async () => {},
                syncNovelWorkspaceChapterFiles: async () => {},
                syncNovelWorkspaceDetailedOutlines: async () => {},
                syncNovelWorkspaceOutline: async () => {},
                syncNovelWorkspaceStoryState: async () => {},
            },
        },
    })
    const createTools = load('lib/server/agent/tools/manuscript.ts').createManuscriptTools
    const runner = createToolRunner(load, { ...workspace.context, sessionId }, createTools)
    const inOrder = (rows, ...keys) => [...rows].sort((left, right) => keys.reduce((result, key) => result || left[key] - right[key], 0))
    return {
        ...runner,
        /** The same tools as another session of the same novel. */
        session: (otherSessionId) => createToolRunner(load, { ...workspace.context, sessionId: otherSessionId }, createTools),
        actNumbers: () => inOrder(prisma.act.rows, 'number').map((act) => `${act.number}:${act.title ?? act.id}`),
        chapterOrder: () => inOrder(prisma.chapter.rows, 'actNumber', 'order').map((chapter) => `${chapter.actNumber}/${chapter.title}`),
        summaries: () => Object.fromEntries(prisma.chapter.rows.map((chapter) => [chapter.id, chapter.summary])),
        /** What the tools asked to embed in the background, in order. */
        embeddingRequests,
        content: (chapterId) => prisma.chapter.rows.find((chapter) => chapter.id === chapterId).content,
        setContent: (chapterId, content) => { prisma.chapter.rows.find((chapter) => chapter.id === chapterId).content = content },
        /** Every review record, in the order it was made. */
        edits: () => prisma.manuscriptEdit.rows,
        /** The author undoing every pending change of a chapter from the review list. */
        undoAll: (chapterId) => load('lib/server/manuscript-edit-actions.ts').resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId }),
    }
}

test('create_act adds the act after the last one unless told where to put it', async (t) => {
    const novel = manuscript(t, { acts: [1, 2], chapters: [['c1', 1, 1, '开端'], ['c2', 2, 1, '转折']] })

    assert.deepEqual(await novel.call('create_act', { title: '新卷' }), { ok: true, actNumber: 3, title: '新卷', totalActs: 3 })
    assert.deepEqual(novel.actNumbers(), ['1:act-1', '2:act-2', '3:新卷'])
    assert.deepEqual(novel.chapterOrder(), ['1/开端', '2/转折'])

    assert.equal((await novel.call('create_act', { title: '卷首', position: 'start' })).actNumber, 1)
    assert.deepEqual(novel.actNumbers(), ['1:卷首', '2:act-1', '3:act-2', '4:新卷'])
    assert.deepEqual(novel.chapterOrder(), ['2/开端', '3/转折'])

    assert.equal((await novel.call('create_act', { title: '插入', afterActNumber: 2 })).actNumber, 3)
    assert.deepEqual(novel.actNumbers(), ['1:卷首', '2:act-1', '3:插入', '4:act-2', '5:新卷'])

    assert.match(await novel.fail('create_act', { afterActNumber: 1, position: 'start' }), /either afterActNumber or position/)
    assert.match(await novel.fail('create_act', { position: 'first' }), /position must be one of: end, start/)
})

test('create_act counts acts that only exist through their chapters, and starts an empty novel at act 1', async (t) => {
    const withChapters = manuscript(t, { chapters: [['c1', 1, 1, '开端'], ['c2', 2, 1, '转折']] })
    assert.equal((await withChapters.call('create_act', {})).actNumber, 3)

    const empty = manuscript(t)
    assert.equal((await empty.call('create_act', {})).actNumber, 1)
})

test('create_chapter adds the chapter after the last one of its act unless told where to put it', async (t) => {
    const novel = manuscript(t, { acts: [1, 2], chapters: [['c1', 1, 1, '第 1 章'], ['c2', 1, 2, '夜谈'], ['c3', 2, 1, '第 3 章']] })

    // The result places the new chapter, so the outline need not be read again to check it.
    const appended = await novel.call('create_chapter', { actNumber: 1 })
    assert.deepEqual(appended, { ok: true, chapterId: appended.chapterId, title: '第 3 章', actNumber: 1, chapterNumber: 3, previousChapter: '夜谈', nextChapter: '第 4 章' })
    // The placeholder title follows the chapter's place in the whole book; the one it pushed back is renumbered.
    assert.deepEqual(novel.chapterOrder(), ['1/第 1 章', '1/夜谈', '1/第 3 章', '2/第 4 章'])

    const first = await novel.call('create_chapter', { actNumber: 1, title: '序', position: 'start' })
    assert.deepEqual([first.chapterNumber, first.previousChapter, first.nextChapter], [1, null, '第 2 章'])
    assert.deepEqual(novel.chapterOrder(), ['1/序', '1/第 2 章', '1/夜谈', '1/第 4 章', '2/第 5 章'])

    await novel.call('create_chapter', { actNumber: 1, title: '间章', afterChapterId: 'c1' })
    assert.deepEqual(novel.chapterOrder(), ['1/序', '1/第 2 章', '1/间章', '1/夜谈', '1/第 5 章', '2/第 6 章'])

    assert.match(await novel.fail('create_chapter', { actNumber: 1, afterChapterId: 'c1', position: 'end' }), /either afterChapterId or position/)
})

test('update_chapter_title answers with where the chapter sits', async (t) => {
    const novel = manuscript(t, { acts: [1, 2], chapters: [['c1', 1, 1, '开端'], ['c2', 1, 2, '夜谈'], ['c3', 2, 1, '转折']] })
    assert.deepEqual(await novel.call('update_chapter_title', { chapterId: 'c3', title: '惊变' }), {
        ok: true, chapterId: 'c3', title: '惊变', actNumber: 2, chapterNumber: 3, previousChapter: '夜谈', nextChapter: null,
    })
    assert.match(await novel.fail('update_chapter_title', { chapterId: 'nope', title: 'x' }), /Chapter nope was not found in this novel/)
})

test('update_chapter_summary writes a whole batch in one call and reports each chapter\'s place and length', async (t) => {
    const novel = manuscript(t, { acts: [1, 2], chapters: [['c1', 1, 1, '开端'], ['c2', 1, 2, '夜谈'], ['c3', 2, 1, '转折']] })
    const result = await novel.call('update_chapter_summary', { chapters: [
        { chapterId: 'c3', summary: '  林羽夜访苏雪。 ' }, { chapterId: 'c1', summary: '林羽下山。' }, { chapterId: 'c2', summary: '' },
    ] })
    assert.deepEqual(result, { ok: true, updated: [
        { chapterId: 'c3', chapterNumber: 3, summaryChars: 7 },
        { chapterId: 'c1', chapterNumber: 1, summaryChars: 5 },
        { chapterId: 'c2', chapterNumber: 2, summaryChars: 0 },
    ] })
    // An empty summary clears the field.
    assert.deepEqual(novel.summaries(), { c1: '林羽下山。', c2: null, c3: '林羽夜访苏雪。' })
    // The prose of those chapters gets vectors in the background.
    assert.deepEqual(novel.embeddingRequests, [{ ownerId: 'owner', novelId: 'novel', chapterIds: ['c3', 'c1', 'c2'] }])
})

test('update_chapter_summary writes nothing unless every entry is valid', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端'], ['c2', 1, 2, '夜谈']] })
    const untouched = { c1: null, c2: null }
    assert.match(await novel.fail('update_chapter_summary', { chapters: [{ chapterId: 'c1', summary: 'a' }, { chapterId: 'gone', summary: 'b' }] }), /Not found in this novel: chapter gone\. Nothing was written/)
    assert.match(await novel.fail('update_chapter_summary', { chapters: [{ chapterId: 'c1', summary: 'a' }, { chapterId: 'c1', summary: 'b' }] }), /chapters\[1\]: chapter c1 is listed twice/)
    assert.match(await novel.fail('update_chapter_summary', { chapters: [{ chapterId: 'c1', summary: 'a' }, { chapterId: 'c2' }] }), /chapters\[1\]/)
    assert.match(await novel.fail('update_chapter_summary', { chapters: [] }), /non-empty array/)
    assert.match(await novel.fail('update_chapter_summary', { chapterId: 'c1', summary: 'a' }), /non-empty array/)
    assert.match(await novel.fail('update_chapter_summary', { chapters: Array.from({ length: 51 }, (_, index) => ({ chapterId: `x${index}`, summary: 'a' })) }), /at most 50 per call/)
    assert.deepEqual(novel.summaries(), untouched)
    assert.deepEqual(novel.embeddingRequests, [])
})

test('deleting answers with what is left, so the outline need not be read again', async (t) => {
    const novel = manuscript(t, { acts: [1, 2, 3], chapters: [['c1', 1, 1, '开端'], ['c2', 1, 2, '夜谈']] })
    assert.deepEqual(await novel.call('delete_chapter', { chapterId: 'c2' }), { ok: true, deleted: { chapterId: 'c2', title: '夜谈' }, totalChapters: 1 })
    assert.deepEqual(await novel.call('delete_act', { actNumber: 3 }), { ok: true, deleted: { actNumber: 3 }, totalActs: 2 })
})

test('delete_chapter refuses a chapter with prose or a continuation panel; section breaks alone are not prose', async (t) => {
    const novel = manuscript(t, {
        acts: [1], chapters: [['c1', 1, 1, '开端', '<p>林羽下山。</p>'], ['c2', 1, 2, '夜谈', '<p></p><hr><p></p>'], ['c3', 1, 3, '转折']],
        drafts: ['c3'],
    })
    assert.match(await novel.fail('delete_chapter', { chapterId: 'c1' }), /Chapter c1 has prose and cannot be deleted/)
    assert.match(await novel.fail('delete_chapter', { chapterId: 'c3' }), /Chapter c3 still hosts an inline continuation panel/)
    assert.deepEqual(await novel.call('delete_chapter', { chapterId: 'c2' }), { ok: true, deleted: { chapterId: 'c2', title: '夜谈' }, totalChapters: 2 })
    assert.match(await novel.fail('delete_chapter', { chapterId: 'gone' }), /Chapter gone was not found in this novel/)
})

test('edit_chapter_content tells the model what changed in numbers and gives the conversation the records to review', async (t) => {
    const novel = manuscript(t, {
        acts: [1, 2], chapters: [['c1', 1, 1, '开端'], ['c2', 2, 1, '夜谈', '<p>林羽推开门。</p><p>屋里没有人。</p><p>桌上有一封信。</p>']],
    })
    const { result, display } = await novel.callWithDisplay('edit_chapter_content', { chapterId: 'c2', edits: [
        { old_text: '林羽推开门。', new_text: '林羽推开吱呀作响的木门。' },
        { old_text: '这句话不在章节里', new_text: 'x' },
        { old_text: '', new_text: '信封上没有署名。' },
    ] })
    assert.equal(novel.content('c2'), '<p>林羽推开吱呀作响的木门。</p><p>屋里没有人。</p><p>桌上有一封信。</p><p>信封上没有署名。</p>')

    // What the model reads: how much changed where, what failed. None of the prose it just wrote.
    assert.deepEqual(result, {
        ok: true, chapterId: 'c2',
        regions: [{ removedChars: 6, addedChars: 12 }, { removedChars: 0, addedChars: 8 }],
        chapterWordCount: plain(novel.content('c2')).length,
        wordCountChange: 14,
        failed: [{ index: 1, error: result.failed[0].error }],
        note: 'Saved. The author sees these as pending changes to accept or reject.',
    })
    assert.doesNotMatch(JSON.stringify(result), /木门|署名|beforeText|afterText/)

    // What the conversation line is drawn from: the records, not their text.
    const edits = novel.edits()
    assert.deepEqual(findManuscriptEditPayload(display), { chapterId: 'c2', failedCount: 1, editIds: edits.map((edit) => edit.id) })
    assert.doesNotMatch(JSON.stringify(display), /木门|署名/)
    assert.deepEqual(edits.map((edit) => [edit.status, edit.sessionId, edit.chapterId, edit.beforeText, edit.afterText]), [
        ['pending', 'session', 'c2', '林羽推开门。', '林羽推开吱呀作响的木门。'],
        ['pending', 'session', 'c2', '', '信封上没有署名。'],
    ])
})

test('a line * * * in the new text is a section break: stored as a divider, no words, and removable like a paragraph', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p>']] })
    const written = await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '', new_text: '* * *\n\n二。' }] })
    assert.equal(novel.content('c1'), '<p>一。</p><hr><p>二。</p>')
    assert.deepEqual([written.chapterWordCount, written.wordCountChange], [4, 2])
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。\n\n* * *\n\n二。', new_text: '一。\n\n二。' }] })
    assert.equal(novel.content('c1'), '<p>一。</p><p>二。</p>')
})

/** The chapter's records as [status, beforeText, afterText]. */
const records = (novel) => novel.edits().map((edit) => [edit.status, edit.beforeText, edit.afterText])

test('each rewritten paragraph is a record of its own, even next to another one', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>林羽推开门。</p><p>屋里没有人。</p><p>桌上有一封信。</p>']] })
    const result = await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [
        { old_text: '林羽推开门。\n\n屋里没有人。', new_text: '林羽轻轻推开门。\n\n屋里没有一个人。' },
    ] })
    assert.deepEqual(records(novel), [['pending', '林羽推开门。', '林羽轻轻推开门。'], ['pending', '屋里没有人。', '屋里没有一个人。']])
    assert.deepEqual(novel.edits().map((edit) => edit.afterAnchorHtml), ['<p>屋里没有一个人。</p>', '<p>桌上有一封信。</p>'])
    assert.deepEqual(result.regions, [{ removedChars: 6, addedChars: 8 }, { removedChars: 6, addedChars: 8 }])
})

test('a second edit to a chapter leaves one set of pending changes, measured from the text before the first', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '']] })

    // The model writes the chapter, then revises a paragraph of what it wrote.
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '', new_text: '林羽推开门。\n\n屋里没有人。\n\n桌上有一封信。' }] })
    const { result, display } = await novel.callWithDisplay('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '屋里没有人。', new_text: '屋里空无一人，只有风声。' }] })

    // One pending record, and its text is the chapter as it is now, not the first draft.
    assert.deepEqual(records(novel), [
        ['merged', '', '林羽推开门。\n\n屋里没有人。\n\n桌上有一封信。'],
        ['pending', '', '林羽推开门。\n\n屋里空无一人，只有风声。\n\n桌上有一封信。'],
    ])
    // The model is still told only what this call changed.
    assert.deepEqual(result.regions, [{ removedChars: 6, addedChars: 12 }])
    assert.deepEqual(findManuscriptEditPayload(display).editIds, [novel.edits()[1].id])
})

test('writing into a chapter emptied in the editor leaves no empty line in front of the new text', async (t) => {
    // The editor stores a chapter emptied by hand as one empty paragraph.
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p></p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '', new_text: '林羽推开门。\n\n屋里没有人。' }] })
    assert.equal(novel.content('c1'), '<p>林羽推开门。</p><p>屋里没有人。</p>')
    // Plain new text, with no old text to show; undoing it empties the chapter again.
    assert.deepEqual(novel.edits().map((edit) => [edit.status, edit.beforeHtml, edit.afterHtml, edit.afterAnchorHtml]), [
        ['pending', '', '<p>林羽推开门。</p><p>屋里没有人。</p>', ''],
    ])
    assert.deepEqual(await novel.undoAll('c1').then((result) => [result.processed, result.failed]), [1, []])
    assert.equal(novel.content('c1'), '')
})

test('text written at the end of a chapter goes before the empty paragraphs there', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p></p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '', new_text: '二。' }] })
    assert.equal(novel.content('c1'), '<p>一。</p><p>二。</p><p></p>')
    assert.deepEqual(novel.edits().map((edit) => [edit.beforeHtml, edit.afterHtml, edit.afterAnchorHtml]), [['', '<p>二。</p>', '<p></p>']])
})

test('changes to different paragraphs across calls stay separate regions of the one set', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p><p>三。</p><p>四。</p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '四。', new_text: '肆。' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '肆。', new_text: '第四段。' }] })
    assert.deepEqual(records(novel).filter(([status]) => status === 'pending'), [['pending', '一。', '壹。'], ['pending', '四。', '第四段。']])
    assert.equal(novel.edits().filter((edit) => edit.status === 'merged').length, 3)
})

test('the pending changes on both sides of a section break are one set, and the session that edits last records it', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><hr><p>二。</p>']] })
    await novel.session('earlier').call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '二。', new_text: '贰。' }] })
    assert.equal(novel.content('c1'), '<p>壹。</p><hr><p>贰。</p>')
    assert.deepEqual(novel.edits().map((edit) => [edit.status, edit.sessionId, edit.beforeText, edit.afterText]), [
        ['merged', 'earlier', '一。', '壹。'],
        ['pending', 'session', '一。', '壹。'],
        ['pending', 'session', '二。', '贰。'],
    ])
})

test('what the author already accepted is not put up for review again', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    novel.edits()[0].status = 'accepted'
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '二。', new_text: '贰。' }] })
    assert.deepEqual(records(novel), [['accepted', '一。', '壹。'], ['pending', '二。', '贰。']])
})

test('when the model puts the text back, nothing is left to review', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    const { result, display } = await novel.callWithDisplay('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '壹。', new_text: '一。' }] })
    assert.equal(novel.content('c1'), '<p>一。</p><p>二。</p>')
    assert.deepEqual(records(novel), [['merged', '一。', '壹。']])
    assert.deepEqual(result.regions, [{ removedChars: 2, addedChars: 2 }])
    assert.deepEqual(findManuscriptEditPayload(display), { chapterId: 'c1', failedCount: 0, editIds: [] })
})

test('a pending change the author has rewritten since is left alone, and the new edit is recorded beside it', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p><p>三。</p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    // The author rewrites the paragraph Agent changed, so that change can no longer be undone.
    novel.setContent('c1', '<p>作者自己写的第一段。</p><p>二。</p><p>三。</p>')
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '三。', new_text: '叁。' }] })
    assert.deepEqual(records(novel), [['pending', '一。', '壹。'], ['pending', '三。', '叁。']])
    assert.equal(novel.content('c1'), '<p>作者自己写的第一段。</p><p>二。</p><p>叁。</p>')
})

test('a removal at the end of a chapter joins what Agent writes there next, so undoing it puts the text back in its place', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p><p>三。</p>']] })
    // A pending change the author has rewritten since, so it can no longer be found in the chapter.
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    novel.setContent('c1', '<p>作者写的。</p><p>二。</p><p>三。</p>')
    // Agent removes the last paragraph, then writes on from the end.
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '三。', new_text: '' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '', new_text: '四。' }] })
    assert.equal(novel.content('c1'), '<p>作者写的。</p><p>二。</p><p>四。</p>')
    assert.deepEqual(records(novel), [['pending', '一。', '壹。'], ['merged', '三。', ''], ['pending', '三。', '四。']])

    const result = await novel.undoAll('c1')
    assert.deepEqual([result.processed, result.failed.length], [1, 1])
    assert.equal(novel.content('c1'), '<p>作者写的。</p><p>二。</p><p>三。</p>')
})

test('a removal at the end of a middle section stays in that section through the next call, and undoes there', async (t) => {
    const original = '<p>甲。</p><hr><p>乙。</p><p>丙。</p><hr><p>丁。</p>'
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', original]] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '丙。', new_text: '' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '丁。', new_text: '丁改。' }] })
    assert.equal(novel.content('c1'), '<p>甲。</p><hr><p>乙。</p><hr><p>丁改。</p>')
    // The break alone also stands after 甲: the anchor goes on to the paragraph after it.
    assert.deepEqual(novel.edits().filter((edit) => edit.status === 'pending').map((edit) => [edit.beforeText, edit.afterText, edit.afterAnchorHtml]), [
        ['丙。', '', '<hr><p>丁改。</p>'],
        ['丁。', '丁改。', ''],
    ])

    assert.deepEqual(await novel.undoAll('c1').then((result) => [result.processed, result.failed]), [2, []])
    assert.equal(novel.content('c1'), original)
})

test('an added line that also stands elsewhere in the chapter is found again by the next call and can be undone', async (t) => {
    const original = '<p>他问。</p><p>“嗯。”</p><p>她又问。</p><p>他走了。</p>'
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', original]] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '她又问。', new_text: '她又问。\n\n“嗯。”' }] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '他走了。', new_text: '他转身走了。' }] })
    assert.deepEqual(records(novel), [['merged', '', '“嗯。”'], ['pending', '', '“嗯。”'], ['pending', '他走了。', '他转身走了。']])

    assert.deepEqual(await novel.undoAll('c1').then((result) => [result.processed, result.failed]), [2, []])
    assert.equal(novel.content('c1'), original)
})

test('the author\'s own edits elsewhere in the chapter are not counted as Agent changes', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p><p>三。</p>']] })
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] })
    novel.setContent('c1', '<p>壹。</p><p>作者改了第二段。</p><p>三。</p>')
    await novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '三。', new_text: '叁。' }] })
    assert.deepEqual(records(novel).filter(([status]) => status === 'pending'), [['pending', '一。', '壹。'], ['pending', '三。', '叁。']])
})

test('two edits to one chapter at the same moment go in one after the other, into one set of pending changes', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>一。</p><p>二。</p><p>三。</p><p>四。</p>']] })
    // Two sessions write to the same chapter at once: neither may start from the text the other is replacing.
    await Promise.all([
        novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '一。', new_text: '壹。' }] }),
        novel.call('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '四。', new_text: '肆。' }] }),
    ])
    assert.equal(novel.content('c1'), '<p>壹。</p><p>二。</p><p>三。</p><p>肆。</p>')
    assert.deepEqual(records(novel).filter(([status]) => status === 'pending'), [['pending', '一。', '壹。'], ['pending', '四。', '肆。']])
    assert.equal(novel.edits().filter((edit) => edit.status === 'merged').length, 1)
})

test('edit_chapter_content saves nothing when no hunk applies', async (t) => {
    const novel = manuscript(t, { acts: [1], chapters: [['c1', 1, 1, '开端', '<p>林羽推开门。</p>']] })
    assert.match(await novel.fail('edit_chapter_content', { chapterId: 'c1', edits: [{ old_text: '不存在', new_text: 'x' }] }), /No edits could be applied\. #0:/)
    assert.match(await novel.fail('edit_chapter_content', { chapterId: 'gone', edits: [{ old_text: '', new_text: 'x' }] }), /Chapter gone was not found in this novel/)
    assert.equal(novel.content('c1'), '<p>林羽推开门。</p>')
    assert.deepEqual(novel.edits(), [])
})
