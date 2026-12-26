import { createRequire } from 'node:module'

import { prisma } from '@/lib/db'
import { calculateManuscriptWordCount, updateChapterContentWithStats } from '@/lib/server/manuscript-word-count'
import { withChapterWriteLock } from '@/lib/server/chapter-write-lock'
import {
    syncNovelWorkspaceChapter,
    syncNovelWorkspaceChapterFiles,
    syncNovelWorkspaceDetailedOutlines,
    syncNovelWorkspaceOutline,
    syncNovelWorkspaceStoryState,
} from '@/lib/server/novel-workspace'
import { scheduleNovelEmbeddingUpdate } from '@/lib/server/retrieval-auto-embedding'
import { deactivateStoryEpisodesForChapter } from '@/lib/server/story-state'
import {
    has,
    LLM_REPLY_SOURCE_SCHEMA,
    requireNonEmptyString,
    requireOneOf,
    requireSessionNovel,
    requirePositiveInteger,
    requireRecord,
    requireString,
    resolveLlmReplySource,
    resolveTextOrSource,
    type OnwToolScope,
    type OnwToolSpec,
    type ToolArgs,
    withToolDisplay,
} from './context'
import { chapterNumbers, chapterPlace, chaptersInOrder } from './structure'
import { diffManuscriptEdits, placeManuscriptEdits, undoManuscriptEdits } from '../../manuscript-edit-records'

const cjsRequire = createRequire(import.meta.url)
const { applyHunk, splitBlocks } = cjsRequire('../../manuscript-edit.cjs') as {
    applyHunk: (html: string, oldText: string, newText: string) => { ok: true; newHtml: string } | { ok: false; error: string }
    splitBlocks: (html: string) => string[]
}

const ACT_NUMBER_PROPERTY = { type: 'integer', description: 'The 1-based act/volume number shown in novel/chapters.md.' } as const

export function createManuscriptTools(context: OnwToolScope): OnwToolSpec[] {
    const { ownerId, novelId } = context

    const syncOutline = () => syncNovelWorkspaceOutline(ownerId, novelId)
    const syncChapter = (chapterId: string) => syncNovelWorkspaceChapter(ownerId, novelId, chapterId)
    const syncDetailedOutlines = () => syncNovelWorkspaceDetailedOutlines(ownerId, novelId)

    async function findAct(actNumber: number) {
        const act = await prisma.act.findUnique({
            where: { novelId_number: { novelId, number: actNumber } },
            select: { id: true },
        })
        if (!act) throw new Error(`Act ${actNumber} was not found in this novel.`)
        return act
    }

    return [
        {
            name: 'update_novel_title',
            description: 'Update the title of an OpenNovelWriter novel.',
            keywords: '书名、小说标题、修改书名',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'The new novel title.' },
                },
                required: ['title'],
                additionalProperties: false,
            },
            async run(args) {
                const title = requireNonEmptyString(args.title, 'title')
                await requireSessionNovel(context)
                await prisma.novel.update({ where: { id: novelId }, data: { title } })
                await syncOutline()
                return { ok: true, title }
            },
        },
        {
            name: 'update_act_title',
            description: 'Update the title of an act/volume in an OpenNovelWriter novel.',
            keywords: '卷名、卷标题、修改卷名',
            parameters: {
                type: 'object',
                properties: {
                    actNumber: ACT_NUMBER_PROPERTY,
                    title: { type: 'string', description: 'The new act/volume title.' },
                },
                required: ['actNumber', 'title'],
                additionalProperties: false,
            },
            async run(args) {
                const actNumber = requirePositiveInteger(args.actNumber, 'actNumber')
                const title = requireNonEmptyString(args.title, 'title')
                await requireSessionNovel(context)
                const act = await findAct(actNumber)
                await prisma.act.update({ where: { id: act.id }, data: { title } })
                await syncOutline()
                return { ok: true, actNumber, title }
            },
        },
        {
            name: 'update_chapter_title',
            description: 'Update the title of a chapter. The result gives the chapter\'s act, its book-wide chapter number and the titles of the chapters before and after it, so there is no need to read the outline again to check.',
            keywords: '章名、章节标题、修改章名',
            parameters: {
                type: 'object',
                properties: {
                    chapterId: { type: 'string', description: 'The chapter id from novel/chapters.md.' },
                    title: { type: 'string', description: 'The new chapter title.' },
                },
                required: ['chapterId', 'title'],
                additionalProperties: false,
            },
            async run(args) {
                const chapterId = requireString(args.chapterId, 'chapterId')
                const title = requireNonEmptyString(args.title, 'title')
                await requireSessionNovel(context)
                const chapter = await prisma.chapter.findFirst({ where: { id: chapterId, novelId }, select: { id: true } })
                if (!chapter) throw new Error(`Chapter ${chapterId} was not found in this novel.`)
                await prisma.chapter.update({ where: { id: chapterId }, data: { title } })
                await Promise.all([syncOutline(), syncChapter(chapterId)])
                return { ok: true, chapterId, title, ...(await chapterPlace(novelId, chapterId)) }
            },
        },
        {
            name: 'update_chapter_summary',
            description: 'Update the summary of one or more chapters in one call. Each entry of `chapters` names a chapter and gives exactly one of `summary` (a literal string) or `source` (a reference to a run_llm reply, which is read server-side so you do not retype it). Send every chapter of the task together rather than one call per chapter. Nothing is written unless every entry is valid. The result lists each chapter with its book-wide chapter number and the length of the saved summary.',
            keywords: '章节摘要、章节总结、梗概',
            parameters: {
                type: 'object',
                properties: {
                    chapters: {
                        type: 'array',
                        minItems: 1,
                        maxItems: MAX_SUMMARIES_PER_CALL,
                        description: 'The chapters to update, each at most once.',
                        items: {
                            type: 'object',
                            properties: {
                                chapterId: { type: 'string', description: 'The chapter id from novel/chapters.md.' },
                                summary: { type: 'string', description: 'The new chapter summary as a literal string. Use an empty string to clear it. Omit this when using `source`.' },
                                source: LLM_REPLY_SOURCE_SCHEMA,
                            },
                            required: ['chapterId'],
                            additionalProperties: false,
                        },
                    },
                },
                required: ['chapters'],
                additionalProperties: false,
            },
            async run(args) {
                if (!Array.isArray(args.chapters) || args.chapters.length === 0) {
                    throw new Error('chapters must be a non-empty array of { chapterId, summary }.')
                }
                if (args.chapters.length > MAX_SUMMARIES_PER_CALL) {
                    throw new Error(`chapters holds ${args.chapters.length} entries; send at most ${MAX_SUMMARIES_PER_CALL} per call.`)
                }
                const entries: Array<{ chapterId: string; summary: string }> = []
                for (let index = 0; index < args.chapters.length; index += 1) {
                    const field = `chapters[${index}]`
                    const entry = requireRecord(args.chapters[index], field)
                    const chapterId = requireNonEmptyString(entry.chapterId, `${field}.chapterId`)
                    if (entries.some((item) => item.chapterId === chapterId)) throw new Error(`${field}: chapter ${chapterId} is listed twice.`)
                    entries.push({ chapterId, summary: (await resolveTextOrSource(context, entry, 'summary', field)).trim() })
                }
                await requireSessionNovel(context)
                const numbers = await chapterNumbers(novelId)
                const missing = entries.filter((entry) => !numbers.has(entry.chapterId)).map((entry) => entry.chapterId)
                if (missing.length > 0) throw new Error(`Not found in this novel: chapter ${missing.join(', ')}. Nothing was written.`)

                await prisma.$transaction(entries.map((entry) => prisma.chapter.update({
                    where: { id: entry.chapterId },
                    data: { summary: entry.summary || null },
                })))
                await Promise.all([syncOutline(), ...entries.map((entry) => syncChapter(entry.chapterId))])
                // A summary marks a chapter as written: its prose gets a vector now if it lacks a fresh one.
                scheduleNovelEmbeddingUpdate({ ownerId, novelId, chapterIds: entries.map((entry) => entry.chapterId) })

                return {
                    ok: true,
                    updated: entries.map((entry) => ({ chapterId: entry.chapterId, chapterNumber: numbers.get(entry.chapterId), summaryChars: entry.summary.length })),
                }
            },
        },
        {
            name: 'update_act_summary',
            description: 'Update the summary of an act/volume in an OpenNovelWriter novel. The summary stands in for the whole volume in memory recall. Provide exactly one of `summary` (a literal string) or `source` (a reference to a run_llm reply, which is read server-side so you do not retype it).',
            keywords: '卷摘要、卷总结',
            parameters: {
                type: 'object',
                properties: {
                    actNumber: ACT_NUMBER_PROPERTY,
                    summary: { type: 'string', description: 'The new act/volume summary as a literal string. Use an empty string to clear it. Omit this when using `source`.' },
                    source: LLM_REPLY_SOURCE_SCHEMA,
                },
                required: ['actNumber'],
                additionalProperties: false,
            },
            async run(args) {
                const actNumber = requirePositiveInteger(args.actNumber, 'actNumber')
                const summary = (await resolveTextOrSource(context, args, 'summary')).trim()
                await requireSessionNovel(context)
                const act = await findAct(actNumber)
                await prisma.act.update({ where: { id: act.id }, data: { summary: summary || null } })
                await syncOutline()
                return { ok: true, actNumber, summaryChars: summary.length }
            },
        },
        {
            name: 'edit_chapter_content',
            description: [
                'Edit the prose body (Content/正文) of one chapter with search/replace hunks; not for summaries, titles or workspace files. Read the chapter in novel/chapters/<chapter_id>.md first; to append, what get_writing_context shows is enough.',
                '- Each hunk replaces `old_text` with `new_text`. Copy `old_text` exactly from the chapter\'s Content section, punctuation and **bold** / *italic* markers included, and make it unique within the chapter by adding context. An empty `old_text` appends to the end of the chapter, which is also how to write into an empty chapter. An empty `new_text` deletes the match. Separate paragraphs with a blank line. The only formatting is **bold**, *italic* and colored text.',
                '- Colored text stands between `<span style="color:#cc0000">` and `</span>` (any CSS color; it may run over several paragraphs). The tags are part of the chapter\'s text for `old_text`, and text you rewrite keeps its color only when `new_text` has them too. Add a color only when the author asks for one or the chapter already marks such text that way.',
                '- A line `* * *` in the chapter is a section break: a divider between two parts of the chapter, which counts no words. To add one, put `* * *` on a line of its own, with a blank line before and after it; to remove one, include it in `old_text` and leave it out of `new_text`.',
                '- Put every change to a chapter into one call. Keep each hunk small and unrelated changes in separate hunks, so `old_text` stays unique and one failure does not take the others with it. Hunks apply in order: a later `old_text` must match the text as the earlier hunks left it.',
                '- To insert a long model-written passage (such as a continuation), use an empty `old_text` plus `source`, so the prose comes straight from the run_llm artifact instead of being retyped.',
                '- A success is already saved and shown to the author as pending changes they accept or reject; you cannot confirm for them. The result gives `regions` (each place this call changed, with characters removed and added), `chapterWordCount` (the chapter\'s length now), `wordCountChange` (what this call added or took away) and `failed`. Do not re-read the file to verify, and do not quote the new prose back in your reply. When `failed` is not empty the other hunks are saved: fix and resend only the failed ones, because resending an append that worked writes it twice.',
                '- When the author asks for a length, write the prose straight into this call and read `wordCountChange`; only when it is far off, add or cut with another call. Do not count words with a script and do not write a draft to a file first.',
            ].join('\n'),
            direct: true,
            parameters: {
                type: 'object',
                properties: {
                    chapterId: { type: 'string', description: 'The chapter id from novel/chapters.md; the chapter\'s file is named by it.' },
                    edits: {
                        type: 'array',
                        minItems: 1,
                        description: 'Search/replace hunks applied in order. Each provides exactly one of `new_text` or `source`.',
                        items: {
                            type: 'object',
                            properties: {
                                old_text: { type: 'string', description: 'Exact existing chapter text to replace, unique within the chapter. An empty string appends to the end of the chapter.' },
                                new_text: { type: 'string', description: 'Replacement text. An empty string deletes the match. A line `* * *` writes a section break. Omit this when using `source`.' },
                                source: LLM_REPLY_SOURCE_SCHEMA,
                            },
                            required: ['old_text'],
                            additionalProperties: false,
                        },
                    },
                },
                required: ['chapterId', 'edits'],
                additionalProperties: false,
            },
            run: (args) => editChapterContent(context, args),
        },
        {
            name: 'create_act',
            description: 'Add a new empty act/volume to an OpenNovelWriter novel and return its act number. Acts are identified by their 1-based number (the `<!-- act_number: N -->` shown in novel/chapters.md), not a string id. By default the new act goes after the last act, and no existing act is renumbered. Pass `afterActNumber` to insert it right after that act, or `position: "start"` to make it act 1; either way every later act (with its chapters and act outline/卷纲) shifts up by one. The new act starts with no chapters. Optionally set `title`/`summary` here, or leave them and use update_act_title / update_act_summary later.',
            keywords: '新建卷、新增卷、插入卷、添加一卷',
            parameters: {
                type: 'object',
                properties: {
                    afterActNumber: { type: 'integer', description: 'Insert the new act right after this existing 1-based act number. Omit to add it after the last act.' },
                    position: INSERT_POSITION_PROPERTY,
                    title: { type: 'string', description: 'Optional title for the new act. Omit to leave it untitled.' },
                    summary: { type: 'string', description: 'Optional summary for the new act.' },
                },
                additionalProperties: false,
            },
            async run(args) {
                await requireSessionNovel(context)
                const atStart = insertsAtStart(args, 'afterActNumber')
                let insertNumber: number
                if (has(args, 'afterActNumber')) {
                    const afterActNumber = requirePositiveInteger(args.afterActNumber, 'afterActNumber')
                    if (!(await actExistsInNovel(novelId, afterActNumber))) {
                        throw new Error(`Act ${afterActNumber} was not found in this novel.`)
                    }
                    insertNumber = afterActNumber + 1
                } else {
                    insertNumber = atStart ? 1 : (await highestActNumber(novelId)) + 1
                }
                await shiftActsFrom(novelId, insertNumber, 1)
                const title = has(args, 'title') ? requireString(args.title, 'title').trim() || null : null
                const summary = has(args, 'summary') ? requireString(args.summary, 'summary').trim() || null : null
                await prisma.act.create({ data: { novelId, number: insertNumber, title, summary } })
                await Promise.all([syncOutline(), syncDetailedOutlines()])
                return { ok: true, actNumber: insertNumber, title, totalActs: await highestActNumber(novelId) }
            },
        },
        {
            name: 'create_chapter',
            description: 'Add a new chapter to a given act of an OpenNovelWriter novel and return its chapter id. Pass `actNumber` (the 1-based act the chapter belongs to; the act must already exist — create it with create_act first); by default the new chapter goes after the last chapter of that act. Pass `afterChapterId` (a chapter id from novel/chapters.md) to insert it right after that chapter, or `position: "start"` to put it first in the act; the chapters after it in the act shift down by one. The new chapter starts empty; write its prose with edit_chapter_content afterwards. Optionally set `title`; when omitted it gets the positional default title ("第 N 章" / "Chapter N", matching manual chapter creation), and the placeholder titles of the chapters it pushed down are renumbered to stay in order. Returns the new chapterId.',
            keywords: '新建章节、新增章、插入章节、添加一章',
            parameters: {
                type: 'object',
                properties: {
                    actNumber: { type: 'integer', description: 'The 1-based act number the new chapter belongs to. The act must already exist (has an act row or chapters).' },
                    afterChapterId: { type: 'string', description: 'Insert right after this chapter id (it must belong to actNumber). Omit to add it after the last chapter of the act.' },
                    position: INSERT_POSITION_PROPERTY,
                    title: { type: 'string', description: 'Optional title for the new chapter. Omit to get the positional default title ("第 N 章" / "Chapter N").' },
                },
                required: ['actNumber'],
                additionalProperties: false,
            },
            run: (args) => createChapter(context, args),
        },
        {
            name: 'delete_act',
            description: 'Delete an empty act/volume (no chapters) from an OpenNovelWriter novel, by its 1-based `actNumber`. Fails if the act still has any chapter — delete those chapters first; no tool moves chapters, so to keep them the author has to drag them into another act in the app. On success the act metadata and its act outline (卷纲) are removed and every later act renumbers down by one so the numbering stays contiguous. This is destructive and cannot be undone; call it only when the author clearly asked to delete that act.',
            keywords: '删除卷、删掉一卷',
            destructive: true,
            parameters: {
                type: 'object',
                properties: {
                    actNumber: { type: 'integer', description: 'The 1-based act number to delete. The act must have no chapters.' },
                },
                required: ['actNumber'],
                additionalProperties: false,
            },
            async run(args) {
                const actNumber = requirePositiveInteger(args.actNumber, 'actNumber')
                await requireSessionNovel(context)
                const [actRow, actOutline, chapterCount] = await Promise.all([
                    prisma.act.findUnique({ where: { novelId_number: { novelId, number: actNumber } }, select: { id: true } }),
                    prisma.outline.findUnique({ where: { novelId_type_actNumber: { novelId, type: 'ACT', actNumber } }, select: { id: true } }),
                    prisma.chapter.count({ where: { novelId, actNumber } }),
                ])
                if (!actRow && !actOutline && chapterCount === 0) throw new Error(`Act ${actNumber} was not found in this novel.`)
                if (chapterCount > 0) {
                    throw new Error(`Act ${actNumber} still has ${chapterCount} chapter${chapterCount === 1 ? '' : 's'} and cannot be deleted. Delete its chapters first, or ask the author to move them to another act in the app (no tool moves chapters).`)
                }
                if (actRow) await prisma.act.delete({ where: { id: actRow.id } })
                if (actOutline) await prisma.outline.delete({ where: { id: actOutline.id } })
                // Close the numbering gap so acts stay contiguous (mirrors the upward shift on insert).
                await shiftActsFrom(novelId, actNumber + 1, -1)
                await Promise.all([syncOutline(), syncDetailedOutlines()])
                return { ok: true, deleted: { actNumber }, totalActs: await highestActNumber(novelId) }
            },
        },
        {
            name: 'delete_chapter',
            description: 'Delete an empty chapter from an OpenNovelWriter novel, by its `chapterId`. "Empty" means the chapter has no prose (section breaks alone do not count); it also fails if the chapter still hosts an inline continuation panel (finish or discard it first). Fails if the chapter has text. On success the chapter and its chapter outline (章纲) are removed. This is destructive and cannot be undone; call it only when the author clearly asked to delete that chapter.',
            keywords: '删除章节、删掉一章',
            destructive: true,
            parameters: {
                type: 'object',
                properties: {
                    chapterId: { type: 'string', description: 'The id of the chapter to delete, from novel/chapters.md. The chapter must be empty.' },
                },
                required: ['chapterId'],
                additionalProperties: false,
            },
            async run(args) {
                const chapterId = requireNonEmptyString(args.chapterId, 'chapterId')
                const novel = await requireSessionNovel(context)
                const chapter = await prisma.chapter.findFirst({
                    where: { id: chapterId, novelId },
                    select: { id: true, title: true, content: true },
                })
                if (!chapter) throw new Error(`Chapter ${chapterId} was not found in this novel.`)
                if (calculateManuscriptWordCount(chapter.content) > 0) {
                    throw new Error(`Chapter ${chapterId} has prose and cannot be deleted. Clear its Content first.`)
                }
                if (await prisma.continuationDraft.count({ where: { chapterId } }) > 0) {
                    throw new Error(`Chapter ${chapterId} still hosts an inline continuation panel. Finish or discard it before deleting the chapter.`)
                }
                // The chapter outline (章纲) cascade-deletes with the chapter row.
                await prisma.$transaction(async (tx) => {
                    await deactivateStoryEpisodesForChapter(tx, chapterId)
                    await tx.chapter.delete({ where: { id: chapterId } })
                })
                await syncNovelWorkspaceChapterFiles(ownerId, novelId)
                // Renumber the placeholder "第 N 章" titles the deletion shifted, like the app's manual delete.
                const changedIds = await syncDefaultChapterTitles(novelId, novel.language)
                await Promise.all([
                    syncOutline(),
                    ...changedIds.map((id) => syncChapter(id)),
                    syncDetailedOutlines(),
                    syncNovelWorkspaceStoryState(ownerId, novelId),
                ])
                return { ok: true, deleted: { chapterId, title: chapter.title }, totalChapters: await prisma.chapter.count({ where: { novelId } }) }
            },
        },
    ]
}

async function editChapterContent(context: OnwToolScope, args: ToolArgs) {
    const { novelId } = context
    const chapterId = requireString(args.chapterId, 'chapterId')
    const edits = args.edits
    if (!Array.isArray(edits) || edits.length === 0) {
        throw new Error('edits must be a non-empty array of { old_text, new_text }.')
    }
    await requireSessionNovel(context)

    // Reading the chapter, writing it and recording what changed happen as one: another writer of
    // the chapter (another session, the author's save, an undo) waits until this is done.
    return withChapterWriteLock(chapterId, async () => {
        const chapter = await prisma.chapter.findFirst({
            where: { id: chapterId, novelId },
            select: { id: true, content: true },
        })
        if (!chapter) throw new Error(`Chapter ${chapterId} was not found in this novel.`)

        const originalHtml = chapter.content || ''
        let currentHtml = originalHtml
        const failed: Array<{ index: number; error: string }> = []

        // Apply every hunk to the live content first.
        for (let index = 0; index < edits.length; index += 1) {
            const edit = requireRecord(edits[index], `edits[${index}]`)
            const oldText = requireString(edit.old_text, `edits[${index}].old_text`)
            const hasSource = edit.source !== undefined && edit.source !== null
            const hasLiteral = edit.new_text !== undefined && edit.new_text !== null
            if (hasSource && hasLiteral) throw new Error(`edits[${index}]: provide either new_text or source, not both.`)
            if (!hasSource && !hasLiteral) throw new Error(`edits[${index}]: either new_text or source is required.`)
            const newText = hasSource
                ? await resolveLlmReplySource(context, edit.source, `edits[${index}].source`)
                : requireString(edit.new_text, `edits[${index}].new_text`)
            const result = applyHunk(currentHtml, oldText, newText)
            if (!result.ok) {
                failed.push({ index, error: result.error })
                continue
            }
            currentHtml = result.newHtml
        }

        // What this call changed, as regions: each rewritten paragraph is one, and so is each run of
        // paragraphs added or removed together.
        const ownRegions = currentHtml === originalHtml ? [] : diffManuscriptEdits(originalHtml, currentHtml)
        if (ownRegions.length === 0) {
            throw new Error(`No edits could be applied. ${failed.map((item) => `#${item.index}: ${item.error}`).join(' ')}`)
        }

        // A chapter keeps one set of pending changes, measured from the text the author last settled
        // on to the text as it is now. So the changes still pending from earlier calls are undone
        // first, to find that text, and the whole difference is recorded again in their place. One
        // that can no longer be found in the chapter stays as it is.
        const pending = await prisma.manuscriptEdit.findMany({
            where: { chapterId, status: 'pending' },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true, beforeHtml: true, afterHtml: true, afterAnchorHtml: true },
        })
        const blocks = splitBlocks(originalHtml)
        const placed = placeManuscriptEdits(blocks, pending)
        const reviewRegions = diffManuscriptEdits(undoManuscriptEdits(blocks, placed).join(''), currentHtml)

        const saved = await updateChapterContentWithStats(prisma, chapterId, currentHtml)
        await Promise.all([
            syncNovelWorkspaceOutline(context.ownerId, novelId),
            syncNovelWorkspaceChapter(context.ownerId, novelId, chapterId),
        ])

        const applied = await prisma.$transaction(async (tx) => {
            if (placed.length > 0) {
                await tx.manuscriptEdit.updateMany({ where: { id: { in: placed.map((edit) => edit.id) }, status: 'pending' }, data: { status: 'merged' } })
            }
            const created: Array<{ id: string }> = []
            for (const region of reviewRegions) {
                created.push(await tx.manuscriptEdit.create({
                    data: {
                        novelId,
                        chapterId,
                        sessionId: context.sessionId,
                        beforeHtml: region.beforeHtml,
                        afterHtml: region.afterHtml,
                        beforeText: region.beforeText,
                        afterText: region.afterText,
                        afterAnchorHtml: region.afterAnchorHtml,
                        status: 'pending',
                    },
                    select: { id: true },
                }))
            }
            return created
        })

        // The model gets what this call changed, in numbers. The conversation gets the records the
        // author reviews, through the display channel.
        return withToolDisplay({
            ok: true,
            chapterId,
            regions: ownRegions.map((region) => ({ removedChars: region.beforeText.length, addedChars: region.afterText.length })),
            chapterWordCount: saved.chapter.wordCount,
            wordCountChange: saved.delta,
            failed,
            note: 'Saved. The author sees these as pending changes to accept or reject.',
        }, {
            chapterId,
            failedCount: failed.length,
            applied,
        })
    })
}

// --- Manuscript structure ---------------------------------------------------------------------
// Acts are keyed by their 1-based number (Act.number, unique per novel), which is also what the
// outline projection shows as `<!-- act_number -->`; chapters are keyed by cuid. Chapter.order is
// per-act and not unique, so a new chapter opens a slot by incrementing the orders after it.

/** An act exists when it has an Act row, any chapter, or an act outline: the union the outline projection uses. */
/** create_act / create_chapter: where the new one goes when no anchor is given. */
const INSERT_POSITION_PROPERTY = {
    type: 'string',
    enum: ['end', 'start'],
    description: 'Where the new one goes when no after… anchor is given: "end" (default) after the last one, "start" before the first one. Do not combine with an after… anchor.',
} as const

/** True when the call asks for the front. Without an anchor or a position the new one is appended. */
function insertsAtStart(args: ToolArgs, anchorField: string) {
    if (!has(args, 'position')) return false
    const position = requireOneOf(args.position, 'position', INSERT_POSITION_PROPERTY.enum)
    if (has(args, anchorField)) throw new Error(`Pass either ${anchorField} or position, not both.`)
    return position === 'start'
}

async function highestActNumber(novelId: string) {
    const [act, chapter, outline] = await Promise.all([
        prisma.act.findFirst({ where: { novelId }, orderBy: { number: 'desc' }, select: { number: true } }),
        prisma.chapter.findFirst({ where: { novelId }, orderBy: { actNumber: 'desc' }, select: { actNumber: true } }),
        prisma.outline.findFirst({ where: { novelId, type: 'ACT' }, orderBy: { actNumber: 'desc' }, select: { actNumber: true } }),
    ])
    return Math.max(0, act?.number ?? 0, chapter?.actNumber ?? 0, outline?.actNumber ?? 0)
}

async function actExistsInNovel(novelId: string, actNumber: number) {
    const [actRow, chapter, outline] = await Promise.all([
        prisma.act.findUnique({ where: { novelId_number: { novelId, number: actNumber } }, select: { id: true } }),
        prisma.chapter.findFirst({ where: { novelId, actNumber }, select: { id: true } }),
        prisma.outline.findUnique({ where: { novelId_type_actNumber: { novelId, type: 'ACT', actNumber } }, select: { id: true } }),
    ])
    return Boolean(actRow || chapter || outline)
}

/**
 * Shift every act at or above `fromNumber` by `delta` (+1 to open a slot, -1 to close a gap).
 * Act.number and Outline(ACT).actNumber are unique per novel, so they move through a temporary
 * offset in two phases; chapters have no such constraint and shift in one pass.
 */
async function shiftActsFrom(novelId: string, fromNumber: number, delta: number) {
    if (delta === 0) return
    const [acts, actOutlines] = await Promise.all([
        prisma.act.findMany({ where: { novelId, number: { gte: fromNumber } }, select: { id: true, number: true } }),
        prisma.outline.findMany({ where: { novelId, type: 'ACT', actNumber: { gte: fromNumber } }, select: { id: true, actNumber: true } }),
    ])
    const highest = Math.max(0, ...acts.map((act) => act.number), ...actOutlines.map((outline) => outline.actNumber ?? 0))
    const tempOffset = highest + 1000
    await prisma.$transaction(async (tx) => {
        for (const act of acts) await tx.act.update({ where: { id: act.id }, data: { number: act.number + tempOffset } })
        for (const outline of actOutlines) {
            await tx.outline.update({ where: { id: outline.id }, data: { actNumber: (outline.actNumber ?? 0) + tempOffset } })
        }
        await tx.chapter.updateMany({ where: { novelId, actNumber: { gte: fromNumber } }, data: { actNumber: { increment: delta } } })
        for (const act of acts) await tx.act.update({ where: { id: act.id }, data: { number: act.number + delta } })
        for (const outline of actOutlines) {
            await tx.outline.update({ where: { id: outline.id }, data: { actNumber: (outline.actNumber ?? 0) + delta } })
        }
    })
}

/** update_chapter_summary: the most chapters one call may carry. */
const MAX_SUMMARIES_PER_CALL = 50

function formatDefaultChapterTitle(chapterNumber: number, language: string | null) {
    return language?.trim().toLowerCase().startsWith('zh') ? `第 ${chapterNumber} 章` : `Chapter ${chapterNumber}`
}

/** "第 N 章" / "Chapter N": a positional placeholder title. A blank title does not count. */
function isDefaultFormChapterTitle(title: string | null) {
    const trimmed = (title ?? '').trim()
    if (!trimmed) return false
    return /^第\s*\d+\s*章$/.test(trimmed) || /^Chapter\s+\d+$/i.test(trimmed)
}

/**
 * Re-derive every placeholder chapter title from its global (act, order) position, like the app's
 * manual chapter create/delete. `assignChapterId` is a new untitled chapter that should get one.
 * Returns the ids whose title changed.
 */
async function syncDefaultChapterTitles(novelId: string, language: string | null, assignChapterId: string | null = null) {
    const chapters = await chaptersInOrder(novelId)
    const changedIds: string[] = []
    for (let index = 0; index < chapters.length; index += 1) {
        const chapter = chapters[index]
        if (chapter.id !== assignChapterId && !isDefaultFormChapterTitle(chapter.title)) continue
        const desired = formatDefaultChapterTitle(index + 1, language)
        if (chapter.title !== desired) {
            await prisma.chapter.update({ where: { id: chapter.id }, data: { title: desired } })
            changedIds.push(chapter.id)
        }
    }
    return changedIds
}

async function createChapter(context: OnwToolScope, args: ToolArgs) {
    const { novelId } = context
    const actNumber = requirePositiveInteger(args.actNumber, 'actNumber')
    const novel = await requireSessionNovel(context)

    const [actRow, actChapters] = await Promise.all([
        prisma.act.findUnique({ where: { novelId_number: { novelId, number: actNumber } }, select: { id: true } }),
        prisma.chapter.findMany({ where: { novelId, actNumber }, orderBy: { order: 'asc' }, select: { id: true, order: true } }),
    ])
    // Require the act to exist (create_act first) so chapters never land in a numbering gap.
    if (!actRow && actChapters.length === 0) {
        throw new Error(`Act ${actNumber} was not found in this novel. Create it with create_act first.`)
    }

    const atStart = insertsAtStart(args, 'afterChapterId')
    const afterChapterId = has(args, 'afterChapterId') ? requireNonEmptyString(args.afterChapterId, 'afterChapterId') : null
    let newOrder: number
    if (afterChapterId) {
        const anchor = actChapters.find((chapter) => chapter.id === afterChapterId)
        if (!anchor) throw new Error(`Chapter ${afterChapterId} was not found in act ${actNumber} of this novel.`)
        await prisma.chapter.updateMany({ where: { novelId, actNumber, order: { gt: anchor.order } }, data: { order: { increment: 1 } } })
        newOrder = anchor.order + 1
    } else if (actChapters.length === 0) {
        newOrder = 1
    } else if (atStart) {
        const firstOrder = actChapters[0].order
        await prisma.chapter.updateMany({ where: { novelId, actNumber, order: { gte: firstOrder } }, data: { order: { increment: 1 } } })
        newOrder = firstOrder
    } else {
        newOrder = actChapters[actChapters.length - 1].order + 1
    }

    // Without a title, use the positional "第 N 章" default like manual chapter creation; a blank
    // title would show as the grey "无标题章节" placeholder in the editor.
    const title = has(args, 'title') ? requireString(args.title, 'title').trim() : ''
    const chapter = await prisma.chapter.create({
        data: { novelId, actNumber, order: newOrder, title, wordCount: 0 },
        select: { id: true },
    })

    const changedIds = await syncDefaultChapterTitles(novelId, novel.language, title ? null : chapter.id)
    const finalTitle = title
        || (await prisma.chapter.findUnique({ where: { id: chapter.id }, select: { title: true } }))?.title
        || title

    await Promise.all([
        syncNovelWorkspaceOutline(context.ownerId, novelId),
        ...[...new Set([chapter.id, ...changedIds])].map((id) => syncNovelWorkspaceChapter(context.ownerId, novelId, id)),
        syncNovelWorkspaceDetailedOutlines(context.ownerId, novelId),
    ])
    return { ok: true, chapterId: chapter.id, title: finalTitle, ...(await chapterPlace(novelId, chapter.id)) }
}
