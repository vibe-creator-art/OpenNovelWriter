/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader, table } = require('./agent/tools/test-harness.cjs')
const { mergeChapterContent } = require('./manuscript-edit.cjs')

/** Plain text of manuscript HTML, close enough to count what a test chapter holds. */
const plain = (html) => String(html ?? '').replace(/<[^>]+>/g, '')
const p = (...texts) => texts.map((text) => `<p>${text}</p>`).join('')

/** The review actions over an in-memory novel: `chapters` as [id, actNumber, order, title, content]. */
function review({ chapters }) {
    const prisma = {
        chapter: table(chapters.map(([id, actNumber, order, title, content]) => ({ id, novelId: 'novel', actNumber, order, title, content, wordCount: plain(content).length })), 'chapter'),
        manuscriptEdit: table([], 'edit'),
        agentSession: table([{ id: 'session', ownerId: 'owner', novelId: 'novel' }, { id: 'other', ownerId: 'owner', novelId: 'novel' }], 'session'),
        continuationDraft: table([], 'draft'),
    }
    prisma.agentSession.deleteMany = async ({ where }) => {
        const index = prisma.agentSession.rows.findIndex((row) => row.id === where.id && row.ownerId === where.ownerId)
        return { count: index < 0 ? 0 : prisma.agentSession.rows.splice(index, 1).length }
    }
    const inOrder = () => [...prisma.chapter.rows].sort((left, right) => left.actNumber - right.actNumber || left.order - right.order)
    const mocks = {
        '@/lib/db': { prisma, getPrismaClient: () => prisma },
        '@/lib/server/agent/tools/structure': { chaptersInOrder: async () => inOrder() },
        '@/lib/server/manuscript-word-count': {
            updateChapterContentWithStats: async (db, chapterId, html) => ({
                chapter: await db.chapter.update({ where: { id: chapterId }, data: { content: html, wordCount: plain(html).length } }),
                dropped: [],
            }),
        },
        '@/lib/server/novel-workspace': { syncNovelWorkspaceChapter: async () => {}, syncNovelWorkspaceOutline: async () => {} },
        // Deleting a session, for the edits it leaves behind.
        '@/lib/server/agent/runtime': { stopAgentRun: async () => false, releaseAgentSession: async () => {} },
        '@/lib/server/agent/paths': { deleteAgentSessionState: async () => {} },
        '@/lib/server/agent-session-workspace': { deleteAgentSessionWorkspace: async () => {} },
        '@/lib/server/image-gc': { scheduleImageGcSweep() {} },
    }
    const load = createLoader({ mocks, real: ['@/lib/server/chapter-write-lock'] })
    const actions = load('lib/server/manuscript-edit-actions.ts')
    mocks['@/lib/server/manuscript-edit-actions'] = actions
    const { diffManuscriptEdits } = load('lib/server/manuscript-edit-records.ts')
    const chapter = (chapterId) => prisma.chapter.rows.find((row) => row.id === chapterId)
    const edit = (editId) => prisma.manuscriptEdit.rows.find((row) => row.id === editId)
    let clock = 0
    return {
        ...actions,
        deleteSession: (sessionId) => load('lib/server/agent-session-deletion.ts').deleteAgentSession('owner', sessionId),
        sessions: () => prisma.agentSession.rows.map((row) => row.id),
        content: (chapterId) => chapter(chapterId).content,
        setContent: (chapterId, content) => { chapter(chapterId).content = content },
        deleteChapter: (chapterId) => prisma.chapter.rows.splice(prisma.chapter.rows.indexOf(chapter(chapterId)), 1),
        edit,
        statuses: () => Object.fromEntries(prisma.manuscriptEdit.rows.map((row) => [row.afterText || `-${row.beforeText}`, row.status])),
        /** What Agent does: change the chapter and record each edit as pending. Returns the new record ids. */
        async agentWrites(chapterId, html, status = 'pending') {
            const ids = []
            for (const region of diffManuscriptEdits(chapter(chapterId).content, html)) {
                const row = await prisma.manuscriptEdit.create({ data: { novelId: 'novel', chapterId, sessionId: 'session', status, createdAt: new Date(clock += 1000), ...region } })
                ids.push(row.id)
            }
            chapter(chapterId).content = html
            return ids
        },
        /** What an author's save does: store the text and carry the pending edits along. `undone` names edits the editor undid in it. */
        async authorSaves(chapterId, html, undone = []) {
            const prev = chapter(chapterId).content
            chapter(chapterId).content = html
            await actions.syncPendingManuscriptEdits(chapterId, prev, html, undone)
        },
        /**
         * What the save of an editor that holds `base`, older than the stored text, does: merge the
         * two, close the records of the Agent changes that lost, carry the rest along.
         */
        async authorSavesFrom(chapterId, base, html) {
            const prev = chapter(chapterId).content
            const { html: merged, dropped } = mergeChapterContent(base, html, prev)
            chapter(chapterId).content = merged
            await actions.rejectDroppedManuscriptEdits(chapterId, prev, dropped)
            await actions.syncPendingManuscriptEdits(chapterId, prev, merged)
        },
    }
}

/** Three chapters, stored out of reading order. */
const BOOK = {
    chapters: [
        ['c3', 2, 0, '夜谈', '<p></p>'],
        ['c2', 1, 1, '午后', p('甲。', '乙。')],
        ['c1', 1, 0, '开端', p('一。', '二。', '三。', '四。')],
    ],
}

/** One chapter whose paragraphs are long enough for a rewrite to be told from a replacement. */
const ROOM = {
    chapters: [['c1', 1, 0, '开端', p('林羽推开门。', '屋里没有人。', '桌上有一封信。')]],
}

test('pending edits are listed in reading order, with what the editor needs to know about each', async () => {
    const novel = review(BOOK)
    // Written last chapter first, and inside a chapter last paragraph first.
    await novel.agentWrites('c3', p('新的一场。', '第二段。'))
    await novel.agentWrites('c2', p('甲。'))
    await novel.agentWrites('c1', p('一。', '二。', '三。', '肆。'))
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '肆。'))

    const listed = await novel.listPendingManuscriptEdits('novel')
    assert.deepEqual(listed.map((edit) => [edit.chapterId, edit.beforeText, edit.afterText, edit.afterAnchorHtml, edit.revertible, edit.wholeChapter]), [
        ['c1', '一。', '壹。', '<p>二。</p>', true, false],
        ['c1', '四。', '肆。', '', true, false],
        ['c2', '乙。', '', '', true, false],
        ['c3', '', '新的一场。\n\n第二段。', '', true, true],
    ])
    assert.deepEqual(Object.keys(listed[0]).sort(), [
        'afterAnchorHtml', 'afterHtml', 'afterText', 'beforeHtml', 'beforeText', 'chapterId', 'id', 'revertible', 'sessionId', 'wholeChapter',
    ])
    assert.deepEqual([listed[0].beforeHtml, listed[0].afterHtml], ['<p>一。</p>', '<p>壹。</p>'])

    // One chapter's, for the answer to a save.
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel', 'c1')).map((edit) => edit.afterText), ['壹。', '肆。'])
})

test('an edit the author has rewritten since is listed last in its chapter and cannot be undone', async () => {
    const novel = review(BOOK)
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '四。'))
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '肆。'))
    novel.setContent('c1', p('作者重写了第一段。', '二。', '三。', '肆。'))
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.afterText, edit.revertible]), [['肆。', true], ['壹。', false]])
})

test('a removal is listed in front of the edit that follows it', async () => {
    const novel = review(ROOM)
    await novel.agentWrites('c1', p('林羽推开门。', '桌上放着一封信。'))
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.beforeText, edit.afterText]), [
        ['屋里没有人。', ''],
        ['桌上有一封信。', '桌上放着一封信。'],
    ])
})

test('writing into a chapter that already has prose is not a whole-chapter write', async () => {
    const novel = review(BOOK)
    await novel.agentWrites('c2', p('甲。', '乙。', '丙。'))
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.afterText, edit.wholeChapter]), [['丙。', false]])
})

test('several edits are accepted or undone by id, by chapter, or for the whole novel', async () => {
    const novel = review(BOOK)
    const [first] = await novel.agentWrites('c1', p('壹。', '二。', '三。', '四。'))
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '肆。'))
    await novel.agentWrites('c2', p('甲。', '乙。', '丙。'))

    // By id: only that record, even though its chapter has another pending.
    assert.deepEqual(await novel.resolveManuscriptEdits('owner', 'novel', 'accept', { ids: [first, 'no-such-edit'] }), { processed: 1, failed: [], chapters: [] })
    assert.deepEqual(novel.statuses(), { '壹。': 'accepted', '肆。': 'pending', '丙。': 'pending' })

    // By chapter: the text goes back, the other chapter is untouched, and the answer has the chapter as stored.
    const c1 = p('壹。', '二。', '三。', '四。')
    assert.deepEqual(await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId: 'c1' }), {
        processed: 1, failed: [], chapters: [{ id: 'c1', content: c1, wordCount: plain(c1).length }],
    })
    assert.equal(novel.content('c1'), c1)
    assert.deepEqual(novel.statuses(), { '壹。': 'accepted', '肆。': 'rejected', '丙。': 'pending' })

    // The whole novel.
    const result = await novel.resolveManuscriptEdits('owner', 'novel', 'reject', {})
    assert.deepEqual([result.processed, result.chapters.map((chapter) => chapter.id)], [1, ['c2']])
    assert.equal(novel.content('c2'), p('甲。', '乙。'))
})

test('undoing several reports the ones that could not be undone and leaves them pending', async () => {
    const novel = review(BOOK)
    const [stale] = await novel.agentWrites('c1', p('壹。', '二。', '三。', '四。'))
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '肆。'))
    novel.setContent('c1', p('作者重写了第一段。', '二。', '三。', '肆。'))

    const result = await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId: 'c1' })
    assert.equal(result.processed, 1)
    assert.deepEqual(result.failed.map((item) => item.id), [stale])
    assert.equal(novel.content('c1'), p('作者重写了第一段。', '二。', '三。', '四。'))
    assert.deepEqual(novel.statuses(), { '壹。': 'pending', '肆。': 'rejected' })
})

test('deleting a session undoes the changes it left for review; one the author rewrote since stays for review', async () => {
    const novel = review(BOOK)
    const [stale] = await novel.agentWrites('c1', p('壹。', '二。', '三。', '四。'))
    await novel.agentWrites('c1', p('壹。', '二。', '三。', '肆。'))
    await novel.agentWrites('c2', p('甲。', '乙。', '丙。'))
    // Another session's change is not touched.
    const [others] = await novel.agentWrites('c3', p('夜。'))
    novel.edit(others).sessionId = 'other'
    novel.setContent('c1', p('作者重写了第一段。', '二。', '三。', '肆。'))

    const result = await novel.deleteSession('session')
    assert.deepEqual([result.undoneEdits, result.keptEdits, result.chapters.map((chapter) => chapter.id).sort()], [2, 1, ['c1', 'c2']])
    assert.equal(novel.content('c1'), p('作者重写了第一段。', '二。', '三。', '四。'))
    assert.equal(novel.content('c2'), p('甲。', '乙。'))
    assert.equal(novel.content('c3'), p('夜。'))
    assert.deepEqual(novel.statuses(), { '壹。': 'pending', '肆。': 'rejected', '丙。': 'rejected', '夜。': 'pending' })
    assert.equal(novel.edit(stale).status, 'pending')
    assert.deepEqual(novel.sessions(), ['other'])
    // A session that is gone is not deleted twice.
    assert.equal(await novel.deleteSession('session'), null)
})

test('undoing all of a chapter\'s edits brings back the text they were made from', async () => {
    const novel = review(ROOM)
    const original = novel.content('c1')
    await novel.agentWrites('c1', p('林羽轻轻推开门。', '窗外下起了大雨。', '院子里很安静。', '桌上放着一封信。', '最后加一段。'))
    assert.equal(novel.edit('edit-1').afterText, '林羽轻轻推开门。')
    assert.deepEqual(await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId: 'c1' }).then((result) => result.processed), 4)
    assert.equal(novel.content('c1'), original)
})

test('a short paragraph Agent added that also stands elsewhere in the chapter can be undone', async () => {
    const novel = review({ chapters: [['c1', 1, 0, '开端', p('他问。', '“嗯。”', '她又问。', '他走了。')]] })
    await novel.agentWrites('c1', p('他问。', '“嗯。”', '她又问。', '“嗯。”', '他走了。'))
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => edit.revertible), [true])

    const result = await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId: 'c1' })
    assert.deepEqual([result.processed, result.failed], [1, []])
    assert.equal(novel.content('c1'), p('他问。', '“嗯。”', '她又问。', '他走了。'))
})

test('undoing one edit carries the chapter\'s other pending edits along', async () => {
    const novel = review(ROOM)
    // A removal in front of a rewritten paragraph: the removal is anchored to the rewrite.
    const [removal, rewrite] = await novel.agentWrites('c1', p('林羽推开门。', '桌上放着一封信。'))
    assert.equal(novel.edit(removal).afterAnchorHtml, '<p>桌上放着一封信。</p>')

    await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [rewrite] })
    assert.equal(novel.content('c1'), p('林羽推开门。', '桌上有一封信。'))
    assert.equal(novel.edit(removal).afterAnchorHtml, '<p>桌上有一封信。</p>')

    await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [removal] })
    assert.equal(novel.content('c1'), p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
})

test('typing inside a pending paragraph keeps it pending with the new text', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有一个人，只有风声。', '桌上有一封信。'))

    const { status, beforeText, afterText, afterHtml, afterAnchorHtml } = novel.edit(id)
    assert.deepEqual({ status, beforeText, afterText, afterHtml, afterAnchorHtml }, {
        status: 'pending',
        beforeText: '屋里没有人。',
        afterText: '屋里没有一个人，只有风声。',
        afterHtml: '<p>屋里没有一个人，只有风声。</p>',
        afterAnchorHtml: '<p>桌上有一封信。</p>',
    })
})

test('restoring the old paragraph closes the edit as rejected, keeping the text Agent wrote', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.deepEqual([novel.edit(id).status, novel.edit(id).afterText], ['rejected', '屋里没有一个人。'])
    assert.deepEqual(await novel.listPendingManuscriptEdits('novel'), [])
})

test('a save that joins two pending paragraphs leaves one pending edit and merges the other into it', async () => {
    const novel = review(ROOM)
    const [first, second] = await novel.agentWrites('c1', p('林羽轻轻推开门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽轻轻推开门。屋里没有一个人。', '桌上有一封信。'))

    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['pending', 'merged'])
    assert.deepEqual([novel.edit(first).beforeText, novel.edit(first).afterText], ['林羽推开门。\n\n屋里没有人。', '林羽轻轻推开门。屋里没有一个人。'])
})

test('putting the old text back over two pending paragraphs at once closes both as rejected', async () => {
    const novel = review(ROOM)
    const [first, second] = await novel.agentWrites('c1', p('林羽轻轻推开门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['rejected', 'rejected'])
    assert.deepEqual([novel.edit(first).afterText, novel.edit(second).afterText], ['林羽轻轻推开门。', '屋里没有一个人。'])
})

test('a removal left alone keeps a fresh anchor when the paragraph behind it is rewritten, and can still be undone', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '桌上放着一封信。'))
    assert.deepEqual([novel.edit(id).status, novel.edit(id).afterAnchorHtml], ['pending', '<p>桌上放着一封信。</p>'])

    await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [id] })
    assert.equal(novel.content('c1'), p('林羽推开门。', '屋里没有人。', '桌上放着一封信。'))
})

test('a save leaves alone an edit it cannot find', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '屋里没有一个人。', '桌上有一封信。'))
    novel.setContent('c1', p('林羽推开门。', '作者自己写的。', '桌上有一封信。'))
    const before = { ...novel.edit(id) }
    await novel.authorSaves('c1', p('林羽推开门。', '作者自己写的。', '桌上放着一封信。'))
    assert.deepEqual(novel.edit(id), before)
})

test('paragraphs typed in side by side stay two edits', async () => {
    const novel = review(ROOM)
    const [first, second] = await novel.agentWrites('c1', p('林羽推开了门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽慢慢推开了门。', '屋里没有一个人影。', '桌上有一封信。'))
    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['pending', 'pending'])
    assert.deepEqual([novel.edit(first).afterHtml, novel.edit(first).beforeHtml], [p('林羽慢慢推开了门。'), p('林羽推开门。')])
    assert.deepEqual([novel.edit(second).afterHtml, novel.edit(second).beforeHtml], [p('屋里没有一个人影。'), p('屋里没有人。')])
})

test('edits side by side undone in one save are each rejected, and each can be reopened', async () => {
    const novel = review(ROOM)
    const [first, second] = await novel.agentWrites('c1', p('林羽推开了门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['rejected', 'rejected'])
    assert.equal(novel.edit(second).afterHtml, p('屋里没有一个人。'))

    novel.setContent('c1', p('林羽推开了门。', '屋里没有一个人。', '桌上有一封信。'))
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', first), { ok: true, editStatus: 'pending' })
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', second), { ok: true, editStatus: 'pending' })
})

test('an edit the editor names as undone is rejected, and typing beside it in the same save is not read into its neighbours', async () => {
    const novel = review(ROOM)
    // Agent rewrote the first paragraph, removed the second and added two after the third.
    const [rewrite, removal, added] = await novel.agentWrites('c1', p('林羽推开了门。', '桌上有一封信。', '信封上没有署名。', '他把信揣进怀里。'))
    // The author typed in the rewritten paragraph, then undid the removal right after it.
    await novel.authorSaves('c1', p('林羽慢慢推开了门。', '屋里没有人。', '桌上有一封信。', '信封上没有署名。', '他把信揣进怀里。'), [removal])
    assert.deepEqual([novel.edit(rewrite).status, novel.edit(removal).status, novel.edit(added).status], ['pending', 'rejected', 'pending'])
    assert.deepEqual([novel.edit(rewrite).afterHtml, novel.edit(rewrite).beforeHtml], [p('林羽慢慢推开了门。'), p('林羽推开门。')])
    assert.equal(novel.edit(rewrite).afterAnchorHtml, p('屋里没有人。'))
    assert.equal(novel.edit(added).afterHtml, p('信封上没有署名。', '他把信揣进怀里。'))

    // Without the names the same save reads the restored paragraph as part of the rewrite.
    const guess = review(ROOM)
    const [guessed] = await guess.agentWrites('c1', p('林羽推开了门。', '桌上有一封信。', '信封上没有署名。', '他把信揣进怀里。'))
    await guess.authorSaves('c1', p('林羽慢慢推开了门。', '屋里没有人。', '桌上有一封信。', '信封上没有署名。', '他把信揣进怀里。'))
    assert.equal(guess.edit(guessed).afterHtml, p('林羽慢慢推开了门。', '屋里没有人。'))
})

test('an edit named as undone that cannot be found in the chapter is rejected all the same', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '屋里没有一个人。', '桌上有一封信。'))
    novel.setContent('c1', p('林羽推开门。', '作者自己写的。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '作者自己写的，又改了。', '桌上有一封信。'), [id, 'not-an-edit'])
    assert.equal(novel.edit(id).status, 'rejected')
})

test('an undone rewrite is reopened once its text is back, and not before', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '屋里没有一个人。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.equal(novel.edit(id).status, 'rejected')
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', id).then((result) => [result.ok, result.status]), [false, 409])

    // The author takes the undo back, and the paragraph after it has changed meanwhile.
    novel.setContent('c1', p('林羽推开门。', '屋里没有一个人。', '桌上放着一封信。'))
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', id), { ok: true, editStatus: 'pending' })
    assert.deepEqual([novel.edit(id).status, novel.edit(id).afterAnchorHtml], ['pending', '<p>桌上放着一封信。</p>'])
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', id), { ok: true, editStatus: 'pending' })

    await novel.resolveManuscriptEdits('owner', 'novel', 'accept', { ids: [id] })
    assert.equal((await novel.reopenManuscriptEdit('owner', 'c1', id)).status, 409)
    assert.equal((await novel.reopenManuscriptEdit('owner', 'c1', 'no-such-edit')).status, 404)
    assert.equal((await novel.reopenManuscriptEdit('owner', 'another-chapter', id)).status, 404)
})

test('an undone removal is reopened only once its text is gone again', async () => {
    const novel = review(ROOM)
    const [id] = await novel.agentWrites('c1', p('林羽推开门。', '桌上有一封信。'))
    await novel.authorSaves('c1', p('林羽推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.equal(novel.edit(id).status, 'rejected')
    assert.equal((await novel.reopenManuscriptEdit('owner', 'c1', id)).status, 409)

    novel.setContent('c1', p('林羽推开门。', '桌上有一封信。'))
    assert.deepEqual(await novel.reopenManuscriptEdit('owner', 'c1', id), { ok: true, editStatus: 'pending' })
})

test('a reopened edit cannot take the place of one still pending', async () => {
    const novel = review({ chapters: [['c1', 1, 0, '开端', p('他问。', '她问。', '他走了。')]] })
    const [first, second] = await novel.agentWrites('c1', p('他问。', '“嗯。”', '她问。', '“嗯。”', '他走了。'))
    await novel.authorSaves('c1', p('他问。', '她问。', '“嗯。”', '他走了。'))
    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['rejected', 'pending'])
    assert.equal((await novel.reopenManuscriptEdit('owner', 'c1', first)).status, 409)
    assert.equal(novel.edit(first).status, 'rejected')
})

test('the conversation is told each record\'s status and where each chapter sits now', async () => {
    const novel = review(BOOK)
    const [merged] = await novel.agentWrites('c2', p('甲。', '乙。', '丙。'), 'merged')
    const [pending] = await novel.agentWrites('c3', '<p></p><p>新的一场。</p>')
    novel.deleteChapter('c1')

    assert.deepEqual(await novel.describeManuscriptEdits('novel', [merged, pending, 'no-such-edit'], ['c3', 'c1', 'c2']), {
        statuses: [{ id: merged, status: 'merged' }, { id: pending, status: 'pending' }],
        // c1 is gone, so c2 is now the first chapter of the book; they come in reading order.
        chapters: [
            { chapterId: 'c2', chapterNumber: 1, chapterTitle: '午后' },
            { chapterId: 'c3', chapterNumber: 2, chapterTitle: '夜谈' },
        ],
    })
    assert.deepEqual(await novel.describeManuscriptEdits('novel', [], []), { statuses: [], chapters: [] })
})

test('a save that kept the author\'s text closes the pending records of the Agent changes it left out', async () => {
    const novel = review(ROOM)
    const base = novel.content('c1')
    const [rewrite, removal] = await novel.agentWrites('c1', p('林羽轻轻推开门。', '屋里没有人。'))
    // The author, from the text before Agent's, rewrote the first paragraph and saves.
    await novel.authorSavesFrom('c1', base, p('林羽猛地推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.equal(novel.content('c1'), p('林羽猛地推开门。', '屋里没有人。'))
    assert.deepEqual([novel.edit(rewrite).status, novel.edit(removal).status], ['rejected', 'pending'])

    // A removal next to the rewrite was part of the same Agent change, and comes back with the author's text.
    const joined = review(ROOM)
    const [first, second] = await joined.agentWrites('c1', p('林羽轻轻推开门。', '桌上有一封信。'))
    await joined.authorSavesFrom('c1', base, p('林羽猛地推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.equal(joined.content('c1'), p('林羽猛地推开门。', '屋里没有人。', '桌上有一封信。'))
    assert.deepEqual([joined.edit(first).status, joined.edit(second).status], ['rejected', 'rejected'])
})

const HR = '<hr>'
/** 甲 | 乙 丙 | 丁, the bars being section breaks. */
const SECTIONS = { chapters: [['c1', 1, 0, '开端', `${p('甲。')}${HR}${p('乙。', '丙。')}${HR}${p('丁。')}`]] }

test('undoing a removal at the end of a middle section puts the text back in that section', async () => {
    const novel = review(SECTIONS)
    const original = novel.content('c1')
    const [id] = await novel.agentWrites('c1', `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`)
    // The break alone also stands after 甲: the anchor goes on to the paragraph after it.
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.afterAnchorHtml, edit.revertible]), [[`${HR}${p('丁。')}`, true]])

    assert.deepEqual((await novel.rejectManuscriptEdit('owner', id)).ok, true)
    assert.equal(novel.content('c1'), original)
})

test('a removal at the end of the first section, the last, or the chapter is undone in its place', async () => {
    const chapters = [
        [`${p('甲。', '甲二。')}${HR}${p('乙。')}${HR}${p('丁。')}`, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`],
        [`${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。', '戊。')}`, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`],
        [`${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}${HR}`, `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`],
        [`${p('甲。')}${HR}${p('夹在中间。')}${HR}${p('乙。')}${HR}${p('丙。')}`, `${p('甲。')}${HR}${HR}${p('乙。')}${HR}${p('丙。')}`],
        [p('“嗯。”', '他点头。', '删掉的。', '“嗯。”', '她走了。'), p('“嗯。”', '他点头。', '“嗯。”', '她走了。')],
    ]
    for (const [original, written] of chapters) {
        const novel = review({ chapters: [['c1', 1, 0, '开端', original]] })
        await novel.agentWrites('c1', written)
        assert.deepEqual(await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { chapterId: 'c1' }).then((result) => [result.processed, result.failed]), [1, []])
        assert.equal(novel.content('c1'), original)
    }
})

test('a removal before a break stays in its section after a save adds or removes a break above it', async () => {
    // A break and a new section added at the top.
    const added = review(SECTIONS)
    const [first] = await added.agentWrites('c1', `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`)
    await added.authorSaves('c1', `${p('序。')}${HR}${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`)
    assert.equal(added.edit(first).afterAnchorHtml, `${HR}${p('丁。')}`)
    await added.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [first] })
    assert.equal(added.content('c1'), `${p('序。')}${HR}${p('甲。')}${HR}${p('乙。', '丙。')}${HR}${p('丁。')}`)

    // The first break taken out: the one left is unique, and enough.
    const removed = review(SECTIONS)
    const [second] = await removed.agentWrites('c1', `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`)
    await removed.authorSaves('c1', `${p('甲。', '乙。')}${HR}${p('丁。')}`)
    assert.equal(removed.edit(second).afterAnchorHtml, HR)
    await removed.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [second] })
    assert.equal(removed.content('c1'), `${p('甲。', '乙。', '丙。')}${HR}${p('丁。')}`)

    // A break added below it, after 丁, makes the anchor longer again.
    const below = review(SECTIONS)
    const [third] = await below.agentWrites('c1', `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}`)
    await below.authorSaves('c1', `${p('甲。')}${HR}${p('乙。')}${HR}${p('丁。')}${HR}${p('甲。')}`)
    await below.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [third] })
    assert.equal(below.content('c1'), `${p('甲。')}${HR}${p('乙。', '丙。')}${HR}${p('丁。')}${HR}${p('甲。')}`)
})

test('a record whose break is still in the chapter stays pending when a dropped change elsewhere also wrote a break', async () => {
    const novel = review({ chapters: [['c1', 1, 0, '开端', p('甲。', '乙。', '丙。', '丁。')]] })
    const base = novel.content('c1')
    // Agent split 乙 into two sections and, in the same call, put a break in front of 丁.
    const [split, added] = await novel.agentWrites('c1', `${p('甲。', '乙上。')}${HR}${p('乙下。', '丙。')}${HR}${p('丁。')}`)
    assert.deepEqual([novel.edit(split).afterHtml, novel.edit(added).afterHtml], [`${p('乙上。')}${HR}${p('乙下。')}`, HR])
    // The author, from the text before, rewrote 乙: the split loses, the break before 丁 stays.
    await novel.authorSavesFrom('c1', base, p('甲。', '乙改。', '丙。', '丁。'))
    assert.equal(novel.content('c1'), `${p('甲。', '乙改。', '丙。')}${HR}${p('丁。')}`)
    assert.deepEqual([novel.edit(split).status, novel.edit(added).status], ['rejected', 'pending'])
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.id, edit.revertible]), [[added, true]])
})

test('a record that removed a break stays pending when a dropped change elsewhere removed another', async () => {
    const novel = review(SECTIONS)
    const base = novel.content('c1')
    // Agent took out both breaks.
    const [first, second] = await novel.agentWrites('c1', p('甲。', '乙。', '丙。', '丁。'))
    assert.deepEqual([novel.edit(first).beforeHtml, novel.edit(second).beforeHtml], [HR, HR])
    // The author, from the text before, rewrote 丙 and joined it to 丁 themselves: Agent's removal there loses.
    await novel.authorSavesFrom('c1', base, `${p('甲。')}${HR}${p('乙。', '丙改。', '丁。')}`)
    assert.equal(novel.content('c1'), p('甲。', '乙。', '丙改。', '丁。'))
    assert.deepEqual([novel.edit(first).status, novel.edit(second).status], ['pending', 'rejected'])
    await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [first] })
    assert.equal(novel.content('c1'), `${p('甲。')}${HR}${p('乙。', '丙改。', '丁。')}`)
})

test('a dropped removal closes its record, and a removal standing at the same place from before does not', async () => {
    const novel = review({ chapters: [['c1', 1, 0, '开端', p('零。', '一。', '二。', '三。')]] })
    // A removal made before the text the author's editor holds.
    const [older] = await novel.agentWrites('c1', p('零。', '一。', '三。'))
    const base = novel.content('c1')
    // Then Agent removed 一, right in front of it; the author, from the text with 一, rewrote it.
    const [removal] = await novel.agentWrites('c1', p('零。', '三。'))
    await novel.authorSavesFrom('c1', base, p('零。', '一改。', '三。'))
    assert.equal(novel.content('c1'), p('零。', '一改。', '三。'))
    assert.deepEqual([novel.edit(older).status, novel.edit(removal).status], ['pending', 'rejected'])
    // The older one is still where 二 stood, after the author's paragraph.
    await novel.resolveManuscriptEdits('owner', 'novel', 'reject', { ids: [older] })
    assert.equal(novel.content('c1'), p('零。', '一改。', '二。', '三。'))
})

test('prose written into a chapter of section breaks alone is a whole-chapter write', async () => {
    const novel = review({ chapters: [['c1', 1, 0, '开端', `${HR}`], ['c2', 1, 1, '午后', p('* * *')]] })
    await novel.agentWrites('c1', `${HR}${p('新的一场。')}`)
    await novel.agentWrites('c2', p('* * *', '新的一场。'))
    assert.deepEqual((await novel.listPendingManuscriptEdits('novel')).map((edit) => [edit.chapterId, edit.wholeChapter]), [['c1', true], ['c2', true]])
})
