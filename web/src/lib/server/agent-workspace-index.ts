import { randomUUID } from 'crypto'
import fs from 'fs/promises'
import path from 'path'

import { prisma } from '@/lib/db'
import type { MaterialFormat } from '@/lib/materials'
import { materialStats } from '@/lib/server/material-stats'
import { getNovelWorkspaceDetailedOutlinesPath, getNovelWorkspaceOutlinePath } from '@/lib/server/novel-workspace'
import {
    formatActHeading,
    isChineseLanguage,
    normalizeMarkdownHeading,
    normalizeOptionalMarkdownHeading,
} from '@/lib/server/novel-workspace-projection.cjs'
import {
    DEFAULT_TERM_CATEGORY_IDS,
    buildTermProjectionSnapshots,
    getCustomCategories,
} from '@/lib/server/novel-workspace-terms.cjs'
import type { StoryStateSourceKind } from '@/lib/story-state-model'

/**
 * The map at the root of an Agent session's workspace (index.md): what is under novel/ and
 * artifacts/, with the novel's real numbers, so the model starts from facts instead of spending
 * requests on ls and wc and guessing counts from line counts. It is written again at the start of
 * every turn and after every ONW write tool (agent-session-workspace.ts), so it must stay cheap:
 * counts and short columns, never chapter prose or fact text. Two exceptions: the term state is one
 * JSON column and is read whole for the names, and a material's text is read only when this server
 * has not measured it yet.
 */

/** A category lists this many term names, then only counts the rest. */
const LISTED_TERMS_PER_CATEGORY = 50
/** The empty chapters after the last written one are named up to this many, then only counted. */
const LISTED_EMPTY_CHAPTERS = 5
/** Detailed outlines are listed by number while that takes at most this many ranges. */
const LISTED_OUTLINE_RANGES = 20

// The folders of novel/DetailedOutline/, as syncNovelWorkspaceDetailedOutlinesUnlocked writes them.
const DETAILED_OUTLINE_CHAPTERS_DIR = 'chapters'
const DETAILED_OUTLINE_ACTS_DIR = 'acts'

const CHAPTER_SUMMARY_SOURCE: StoryStateSourceKind = 'CHAPTER_SUMMARY'

export type AgentWorkspaceIndexInput = {
    title: string
    language: string | null
    acts: Array<{ number: number; title: string | null }>
    chapters: Array<{
        id: string
        title: string
        actNumber: number
        order: number
        wordCount: number
        /** The summary has text: outline.md and the ledger both pass over a blank one. */
        hasSummary: boolean
        /** A ledger source read from this chapter's summary still counts. */
        recorded: boolean
    }>
    /** Characters in the projected outline.md. */
    outlineLength: number
    /** The detailed outlines that have a file: chapters by id, acts by number. */
    detailedOutlines: { chapterIds: string[]; actNumbers: number[] }
    /** In the order the term panel shows them; only categories that hold a term. */
    termCategories: Array<{ label: string; terms: Array<{ title: string; fileName: string }> }>
    snippetCount: number
    storyState: { entityCount: number; factCount: number }
    /** As the top-level novel/materials/index.md lists them. */
    materials: { count: number; pageCount: number }
}

type NumberedChapter = AgentWorkspaceIndexInput['chapters'][number] & { number: number }

const formatCount = (value: number) => Number(value || 0).toLocaleString('en-US')

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** A table cell: one line, and a | in a title does not end the cell. */
const cell = (text: string) => oneLine(text).replace(/\|/g, '\\|')

/** 1, 2, 3, 5 → [[1, 3], [5, 5]] */
function toRanges(numbers: number[]) {
    const sorted = [...new Set(numbers)].sort((left, right) => left - right)
    const ranges: Array<[number, number]> = []
    for (const value of sorted) {
        const last = ranges.at(-1)
        if (last && value === last[1] + 1) last[1] = value
        else ranges.push([value, value])
    }
    return ranges
}

const formatRange = ([first, last]: [number, number]) => (first === last ? String(first) : `${first}–${last}`)

function englishList(items: string[]) {
    return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

function englishCount(value: number, one: string, many: string) {
    return `${formatCount(value)} ${value === 1 ? one : many}`
}

/** Chapters in book order with book-wide numbers, and the acts, the way novel/chapters.md numbers them. */
function numberBook(input: AgentWorkspaceIndexInput) {
    const chapters: NumberedChapter[] = [...input.chapters]
        .sort((left, right) => left.actNumber - right.actNumber || left.order - right.order || left.id.localeCompare(right.id))
        .map((chapter, index) => ({ ...chapter, wordCount: chapter.wordCount || 0, number: index + 1 }))
    const actTitles = new Map<number, string | null>()
    for (const act of input.acts) {
        if (Number.isInteger(act.number) && act.number > 0) actTitles.set(act.number, act.title)
    }
    const actNumbers = [...new Set([...actTitles.keys(), ...chapters.map((chapter) => chapter.actNumber)])].sort((left, right) => left - right)
    const acts = actNumbers.map((number) => {
        const actChapters = chapters.filter((chapter) => chapter.actNumber === number)
        return {
            number,
            heading: formatActHeading(number, actTitles.get(number), input.language) as string,
            first: actChapters[0]?.number ?? null,
            last: actChapters.at(-1)?.number ?? null,
            chapterCount: actChapters.length,
            wordCount: actChapters.reduce((sum, chapter) => sum + chapter.wordCount, 0),
        }
    })
    return { chapters, acts, wordTotal: chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0) }
}

/** Where the prose stands: the last chapter in book order with words, and the empty chapters around it. */
function proseProgress(chapters: NumberedChapter[]) {
    let lastIndex = -1
    chapters.forEach((chapter, index) => {
        if (chapter.wordCount > 0) lastIndex = index
    })
    if (lastIndex < 0) return null
    return {
        last: chapters[lastIndex],
        emptyAfter: chapters.slice(lastIndex + 1).map((chapter) => chapter.number),
        emptyBefore: chapters.slice(0, lastIndex).filter((chapter) => chapter.wordCount === 0).length,
    }
}

function storyStateProgress(chapters: NumberedChapter[], storyState: AgentWorkspaceIndexInput['storyState']) {
    const withSummary = chapters.filter((chapter) => chapter.hasSummary)
    // As pending.md counts them: a chapter is recorded when it has a summary and a source of it still counts.
    const recorded = withSummary.filter((chapter) => chapter.recorded)
    return {
        withSummary: withSummary.length,
        recorded: recorded.length,
        latest: recorded.at(-1)?.number ?? null,
        bookLast: chapters.at(-1)?.number ?? 0,
        empty: storyState.entityCount === 0 && storyState.factCount === 0 && recorded.length === 0,
    }
}

type Progress = ReturnType<typeof proseProgress>
type StoryProgress = ReturnType<typeof storyStateProgress>
type Book = ReturnType<typeof numberBook>

/** The sentences of the file in one language. Both languages say the same things in the same places. */
type Copy = {
    notice: string
    heading: string
    opening(title: string, book: Book, progress: Progress): string
    paths: string
    filesHeading: string
    chapterList(count: number): string
    outline(length: number, withSummary: number): string
    chapterFiles(count: number): string
    detailedOutlines(chapterRanges: Array<[number, number]>, chapterCount: number, actRanges: Array<[number, number]>, actCount: number): string
    terms(count: number): string
    snippets(count: number): string
    storyState(state: AgentWorkspaceIndexInput['storyState'], progress: StoryProgress): string
    storyStateFiles: string[]
    materials(materials: AgentWorkspaceIndexInput['materials']): string
    artifacts: string
    actsHeading: string
    actsTableHead: string[]
    noActs: string
    termsHeading: string
    termFileNames(noted: boolean): string
    noTerms: string
    termLine(label: string, total: number, names: string[]): string
    termWithFile(title: string, fileName: string): string
}

const CHINESE: Copy = {
    notice: '<!-- 由 OpenNovelWriter 生成：每轮对话开始和每次用工具修改小说之后更新。请勿直接编辑此文件。 -->',
    heading: '# 工作区索引',
    opening(title, book, progress) {
        const size = `《${title}》：${formatCount(book.acts.length)} 卷，${formatCount(book.chapters.length)} 章，${formatCount(book.wordTotal)} 字。`
        if (book.chapters.length === 0) return `${size}还没有章节。`
        if (!progress) return `${size}还没有哪一章有正文。`
        const chapterTitle = normalizeOptionalMarkdownHeading(progress.last.title)
        const after = progress.emptyAfter.length === 0
            ? ''
            : progress.emptyAfter.length <= LISTED_EMPTY_CHAPTERS
                ? `，之后的第 ${progress.emptyAfter.join('、')} 章还没有正文`
                : `，之后还有 ${formatCount(progress.emptyAfter.length)} 章没有正文`
        const before = progress.emptyBefore > 0 ? `；它之前另有 ${formatCount(progress.emptyBefore)} 章没有正文` : ''
        return `${size}正文写到第 ${progress.last.number} 章${chapterTitle ? `「${chapterTitle}」` : ''}${after}${before}。`
    },
    paths: '路径都从工作目录写起。`novel/` 只读，改小说用 ONW 工具；只有 `artifacts/` 可写。',
    filesHeading: '## 文件',
    chapterList: (count) =>
        `- \`novel/chapters.md\`：章节目录，${formatCount(count)} 章，每章一行：全书章号、章名、字数、chapter_id。按章号或章名找 chapter_id 时，在里面搜那一行。`,
    outline: (length, withSummary) =>
        `- \`novel/outline.md\`：卷摘要和各章摘要，${formatCount(length)} 字符，${withSummary > 0 ? `${formatCount(withSummary)} 章有摘要` : '还没有哪一章有摘要'}。要知道「发生过什么」时用；按章号搜，不要通读；只为找 id 不要读它。`,
    chapterFiles: (count) =>
        `- \`novel/chapters/<chapter_id>.md\`：一章的摘要和正文，${formatCount(count)} 个文件。文件名是 chapter_id，不是章名；按内容找（一句原话、一个名字）直接搜。正文里单独一行的 \`* * *\` 是章内的分隔线。`,
    detailedOutlines(chapterRanges, chapterCount, actRanges, actCount) {
        const listed = (ranges: Array<[number, number]>, unit: string) =>
            ranges.length > 0 && ranges.length <= LISTED_OUTLINE_RANGES ? `（第 ${ranges.map(formatRange).join('、')} ${unit}）` : ''
        return `- \`novel/DetailedOutline/chapters/<chapter_id>.md\`、\`novel/DetailedOutline/acts/<卷号>.md\`：细纲。章纲 ${formatCount(chapterCount)} 篇${listed(chapterRanges, '章')}，卷纲 ${formatCount(actCount)} 篇${listed(actRanges, '卷')}；没写的没有文件。`
    },
    terms: (count) =>
        count > 0 ? `- \`novel/terms/<词条名>.md\`：词条，${formatCount(count)} 个，名单见下。` : '- `novel/terms/<词条名>.md`：词条，还没有。',
    snippets: (count) =>
        count > 0
            ? `- \`novel/snippets.md\`：片段索引，${formatCount(count)} 条；正文在 \`novel/snippets/<snippet_id>.md\`。`
            : '- `novel/snippets.md`：片段索引，还没有片段。',
    storyState(state, progress) {
        const chapters = progress.withSummary === 0
            ? '还没有哪一章有摘要。'
            : progress.recorded === 0
                ? `${formatCount(progress.withSummary)} 章有摘要，都还没有记入。`
                : `${formatCount(progress.withSummary)} 章有摘要，${progress.recorded === progress.withSummary ? '都已记入' : `其中 ${formatCount(progress.recorded)} 章已记入`}，最靠后的是第 ${progress.latest} 章${progress.latest! < progress.bookLast ? '；之后的变化不在里面' : ''}。`
        if (progress.empty) return `- \`novel/story-state/\`：剧情状态，还是空的。${chapters}`
        return `- \`novel/story-state/\`：剧情状态，人物与事物 ${formatCount(state.entityCount)} 个，事实 ${formatCount(state.factCount)} 条。${chapters}`
    },
    storyStateFiles: [
        '    - `now.md`：现在成立的状态，按人物与事物分组。查「某人现在在哪」「某物在谁手里」先搜它。',
        '    - `timeline.md`：按故事里的先后列出时间点，和每个时间点上发生、开始、结束的事。查「什么时候发生了什么」搜它。',
        '    - `entities.md`：人物与事物和它们的别名。',
        '    - `pending.md`：待处理的问题，和有摘要却还没记入的章。',
    ],
    materials: (materials) =>
        materials.count === 0
            ? '- `novel/materials/`：没有参考资料。'
            : `- \`novel/materials/\`：作者导入的参考资料，${formatCount(materials.count)} 份，共 ${formatCount(materials.pageCount)} 页。可能是整本书，不要整份通读。任务要用到史实、设定出处或原文措辞时，先读 \`novel/materials/index.md\`（每份资料的名称、作者写的用途和规模）；有对得上的，就在它的目录 \`novel/materials/<material_id>/\` 里搜关键词，只读相关的几页（该目录的 \`index.md\` 是分页目录，正文按页分成 \`0001.md\`、\`0002.md\`……），并在回复里说明出自哪份资料的哪一章或第几页。与资料无关的任务不要翻这个目录。`,
    artifacts: '- `artifacts/`：你的草稿，以及工具的输入和输出。',
    actsHeading: '## 各卷',
    actsTableHead: ['| 卷 | 章号 | 章数 | 字数 |', '| --- | --- | --- | --- |'],
    noActs: '还没有卷。',
    termsHeading: '## 词条名单',
    termFileNames: (noted) => (noted ? '文件名就是词条名，注明的除外。' : '文件名就是词条名。'),
    noTerms: '还没有词条。',
    termLine(label, total, names) {
        const rest = total > names.length ? `……等共 ${formatCount(total)} 个，其余见 \`novel/terms/\`` : ''
        return `- ${label}（${formatCount(total)}）：${names.join('、')}${rest}`
    },
    termWithFile: (title, fileName) => `${title}（文件名 ${fileName}）`,
}

const ENGLISH: Copy = {
    notice: '<!-- Generated by OpenNovelWriter: updated at the start of every turn and after every tool that changes the novel. Do not edit this file directly. -->',
    heading: '# Workspace index',
    opening(title, book, progress) {
        const size = `"${title}": ${englishCount(book.acts.length, 'act', 'acts')}, ${englishCount(book.chapters.length, 'chapter', 'chapters')}, ${englishCount(book.wordTotal, 'word', 'words')}.`
        if (book.chapters.length === 0) return `${size} There are no chapters yet.`
        if (!progress) return `${size} No chapter has any prose yet.`
        const chapterTitle = normalizeOptionalMarkdownHeading(progress.last.title)
        const after = progress.emptyAfter.length === 0
            ? ''
            : progress.emptyAfter.length === 1
                ? ` Chapter ${progress.emptyAfter[0]} after it has no prose yet.`
                : progress.emptyAfter.length <= LISTED_EMPTY_CHAPTERS
                    ? ` Chapters ${englishList(progress.emptyAfter.map(String))} after it have no prose yet.`
                    : ` The ${formatCount(progress.emptyAfter.length)} chapters after it have no prose yet.`
        const before = progress.emptyBefore === 0
            ? ''
            : progress.emptyBefore === 1
                ? ' 1 chapter before it has no prose either.'
                : ` ${formatCount(progress.emptyBefore)} chapters before it have no prose either.`
        return `${size} The prose reaches chapter ${progress.last.number}${chapterTitle ? `, "${chapterTitle}"` : ''}.${after}${before}`
    },
    paths: 'Paths are written from the working directory. `novel/` is read-only: change the novel with ONW\'s tools. Only `artifacts/` is writable.',
    filesHeading: '## Files',
    chapterList: (count) =>
        `- \`novel/chapters.md\`: the chapter list, ${englishCount(count, 'chapter', 'chapters')}, one line each: book-wide chapter number, title, word count, chapter_id. To find a chapter_id by chapter number or title, search for its line here.`,
    outline: (length, withSummary) =>
        `- \`novel/outline.md\`: the act summaries and chapter summaries, ${englishCount(length, 'character', 'characters')}; ${withSummary > 0 ? `${englishCount(withSummary, 'chapter has', 'chapters have')} a summary` : 'no chapter has a summary yet'}. Use it to learn what has happened; search it by chapter number instead of reading it through; do not read it only to find an id.`,
    chapterFiles: (count) =>
        `- \`novel/chapters/<chapter_id>.md\`: one chapter's summary and prose, ${englishCount(count, 'file', 'files')}. The file name is the chapter_id, not the title; to find something by its content (a quoted sentence, a name), search these files directly. A line \`* * *\` on its own in the prose is a section break within the chapter.`,
    detailedOutlines(chapterRanges, chapterCount, actRanges, actCount) {
        const listed = (ranges: Array<[number, number]>, one: string, many: string) =>
            ranges.length > 0 && ranges.length <= LISTED_OUTLINE_RANGES
                ? ` (${ranges.length === 1 && ranges[0][0] === ranges[0][1] ? one : many} ${ranges.map(formatRange).join(', ')})`
                : ''
        return `- \`novel/DetailedOutline/chapters/<chapter_id>.md\`, \`novel/DetailedOutline/acts/<act number>.md\`: detailed outlines. ${englishCount(chapterCount, 'chapter outline', 'chapter outlines')}${listed(chapterRanges, 'chapter', 'chapters')}, ${englishCount(actCount, 'act outline', 'act outlines')}${listed(actRanges, 'act', 'acts')}; an outline that is not written has no file.`
    },
    terms: (count) =>
        count > 0
            ? `- \`novel/terms/<term name>.md\`: terms, ${formatCount(count)}; the names are listed below.`
            : '- `novel/terms/<term name>.md`: terms, none yet.',
    snippets: (count) =>
        count > 0
            ? `- \`novel/snippets.md\`: the snippet index, ${englishCount(count, 'snippet', 'snippets')}; each one's text is in \`novel/snippets/<snippet_id>.md\`.`
            : '- `novel/snippets.md`: the snippet index, no snippets yet.',
    storyState(state, progress) {
        const all = progress.withSummary === 1 ? 'it is recorded' : 'all are recorded'
        const chapters = progress.withSummary === 0
            ? 'No chapter has a summary yet.'
            : progress.recorded === 0
                ? `${englishCount(progress.withSummary, 'chapter has', 'chapters have')} a summary; none is recorded yet.`
                : `${englishCount(progress.withSummary, 'chapter has', 'chapters have')} a summary; ${progress.recorded === progress.withSummary ? all : `${formatCount(progress.recorded)} of them ${progress.recorded === 1 ? 'is' : 'are'} recorded`}, the latest being chapter ${progress.latest}.${progress.latest! < progress.bookLast ? ' Changes after it are not in the ledger.' : ''}`
        if (progress.empty) return `- \`novel/story-state/\`: the Story State ledger, still empty. ${chapters}`
        return `- \`novel/story-state/\`: the Story State ledger: ${englishCount(state.entityCount, 'person or thing', 'people and things')}, ${englishCount(state.factCount, 'fact', 'facts')}. ${chapters}`
    },
    storyStateFiles: [
        '    - `now.md`: the states that hold now, grouped by person or thing. To find where someone is now or who holds something, search it first.',
        '    - `timeline.md`: the moments in story order, with what happens, starts and ends at each. To find when something happened, search it.',
        '    - `entities.md`: the people and things, with their aliases.',
        '    - `pending.md`: what needs fixing, and the chapters that have a summary but are not recorded yet.',
    ],
    materials: (materials) =>
        materials.count === 0
            ? '- `novel/materials/`: no reference materials.'
            : `- \`novel/materials/\`: reference materials the author imported, ${englishCount(materials.count, 'material', 'materials')}, ${englishCount(materials.pageCount, 'page', 'pages')} in all. One may be a whole book: never read a material through. When a task needs historical fact, the source of a setting or the original wording, read \`novel/materials/index.md\` first (each material's name, the author's note on what it is for, and its size); if one fits, search its folder \`novel/materials/<material_id>/\` for keywords and read only the few pages that matter (that folder's \`index.md\` lists its pages; the text is split into \`0001.md\`, \`0002.md\`… one file per page), and say in your reply which material, and which chapter or page of it, you drew on. Leave this folder alone for tasks that have nothing to do with the materials.`,
    artifacts: '- `artifacts/`: your drafts, and the input and output of tools.',
    actsHeading: '## Acts',
    actsTableHead: ['| Act | Chapter numbers | Chapters | Words |', '| --- | --- | --- | --- |'],
    noActs: 'No acts yet.',
    termsHeading: '## Terms',
    termFileNames: (noted) => (noted ? 'File names are the term names, except where noted.' : 'File names are the term names.'),
    noTerms: 'No terms yet.',
    termLine(label, total, names) {
        const rest = total > names.length ? ` and ${formatCount(total - names.length)} more; the rest are in \`novel/terms/\`` : ''
        return `- ${label} (${formatCount(total)}): ${names.join(', ')}${rest}`
    },
    termWithFile: (title, fileName) => `${title} (file ${fileName})`,
}

/** The text of index.md. Pure: everything comes from `input`. */
export function buildAgentWorkspaceIndexMarkdown(input: AgentWorkspaceIndexInput): string {
    const copy = isChineseLanguage(input.language) ? CHINESE : ENGLISH
    const book = numberBook(input)
    const story = storyStateProgress(book.chapters, input.storyState)

    const chapterNumberById = new Map(book.chapters.map((chapter) => [chapter.id, chapter.number]))
    const outlinedChapters = input.detailedOutlines.chapterIds.flatMap((id) => chapterNumberById.get(id) ?? [])
    const outlinedActs = input.detailedOutlines.actNumbers.filter((number) => Number.isInteger(number) && number > 0)
    const termCount = input.termCategories.reduce((sum, category) => sum + category.terms.length, 0)

    const lines = [
        copy.notice,
        '',
        copy.heading,
        '',
        copy.opening(normalizeMarkdownHeading(input.title), book, proseProgress(book.chapters)),
        '',
        copy.paths,
        '',
        copy.filesHeading,
        '',
        copy.chapterList(book.chapters.length),
        copy.outline(input.outlineLength, story.withSummary),
        copy.chapterFiles(book.chapters.length),
        copy.detailedOutlines(toRanges(outlinedChapters), new Set(outlinedChapters).size, toRanges(outlinedActs), new Set(outlinedActs).size),
        copy.terms(termCount),
        copy.snippets(input.snippetCount),
        copy.storyState(input.storyState, story),
        ...(story.empty ? [] : copy.storyStateFiles),
        copy.materials(input.materials),
        copy.artifacts,
        '',
        copy.actsHeading,
        '',
    ]

    if (book.acts.length === 0) {
        lines.push(copy.noActs)
    } else {
        lines.push(...copy.actsTableHead)
        for (const act of book.acts) {
            const range = act.first === null ? '—' : formatRange([act.first, act.last!])
            lines.push(`| ${cell(act.heading)} | ${range} | ${formatCount(act.chapterCount)} | ${formatCount(act.wordCount)} |`)
        }
    }

    lines.push('', copy.termsHeading, '')
    if (termCount === 0) {
        lines.push(copy.noTerms)
    } else {
        // A title the file name cannot hold as it is (a / in it, or a second term of the same name) is noted.
        const fileDiffers = (term: { title: string; fileName: string }) => term.fileName !== `${oneLine(term.title)}.md`
        const named = (term: { title: string; fileName: string }) =>
            fileDiffers(term) ? copy.termWithFile(oneLine(term.title), term.fileName) : oneLine(term.title)
        const listed = input.termCategories.map((category) => category.terms.slice(0, LISTED_TERMS_PER_CATEGORY))
        lines.push(copy.termFileNames(listed.some((terms) => terms.some(fileDiffers))), '')
        input.termCategories.forEach((category, index) => {
            if (category.terms.length === 0) return
            lines.push(copy.termLine(oneLine(category.label), category.terms.length, listed[index].map(named)))
        })
    }

    return `${lines.join('\n')}\n`
}

type TermSnapshot = { term: { title: string; categoryId: string; categoryLabel: string }; fileName: string }

const termNameCollator = new Intl.Collator(['zh-Hans', 'zh', 'en'], { numeric: true, sensitivity: 'base' })
const isLatinLeading = (value: string) => /^[A-Za-z0-9]/.test(value)

/**
 * The active terms by category, with the file name novel/terms/ gives each. Categories come in the
 * term panel's order: the default ones, the author's own in the order they were made, then any other category a term still names. The data keeps no order of
 * terms the author chose, so they come by name, as the panel lists them by default.
 */
export function groupAgentWorkspaceIndexTerms(language: string | null, state: unknown): AgentWorkspaceIndexInput['termCategories'] {
    // The same snapshots the term files are written from, so the names and labels are theirs.
    const snapshots = buildTermProjectionSnapshots({ language, state }) as unknown as TermSnapshot[]
    const panelOrder: string[] = [
        ...DEFAULT_TERM_CATEGORY_IDS,
        ...getCustomCategories(state).map((category: { id: string }) => category.id),
    ]
    const rank = new Map<string, number>()
    panelOrder.forEach((id, index) => {
        if (!rank.has(id)) rank.set(id, index)
    })

    const groups = new Map<string, { label: string; terms: Array<{ title: string; fileName: string }> }>()
    for (const { term, fileName } of snapshots) {
        let group = groups.get(term.categoryId)
        if (!group) groups.set(term.categoryId, group = { label: term.categoryLabel, terms: [] })
        group.terms.push({ title: term.title, fileName })
    }
    const seen = [...groups.keys()]
    const ordered = [...seen].sort((left, right) =>
        (rank.get(left) ?? panelOrder.length + seen.indexOf(left)) - (rank.get(right) ?? panelOrder.length + seen.indexOf(right)))
    return ordered.map((id) => {
        const group = groups.get(id)!
        const terms = [...group.terms].sort((left, right) =>
            Number(isLatinLeading(right.title)) - Number(isLatinLeading(left.title)) || termNameCollator.compare(left.title, right.title))
        return { label: group.label, terms }
    })
}

function parseJson(raw: string | null | undefined) {
    if (!raw) return null
    try {
        return JSON.parse(raw) as unknown
    } catch {
        return null
    }
}

function ignoreMissing<T>(fallback: T) {
    return (error: unknown): T => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
        throw error
    }
}

/** The names of the Markdown files in a folder without `.md`; none when there is no folder. */
async function markdownFileStems(directory: string) {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(ignoreMissing([]))
    return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => entry.name.slice(0, -'.md'.length))
}

/** What index.md is built from, or null when the owner has no such novel. */
async function gatherAgentWorkspaceIndexInput(ownerId: string, novelId: string): Promise<AgentWorkspaceIndexInput | null> {
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            title: true,
            language: true,
            acts: { select: { number: true, title: true } },
            chapters: {
                select: {
                    id: true,
                    title: true,
                    actNumber: true,
                    order: true,
                    wordCount: true,
                    // Read only to tell a blank summary from one with text, as outline.md and the ledger do.
                    summary: true,
                },
            },
            materials: { orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: { id: true, format: true } },
            termState: { select: { stateJson: true } },
        },
    })
    if (!novel) return null

    // Counts of their own, each on the novel's index: Prisma's relation counts group every novel's rows.
    const detailedOutlinesPath = getNovelWorkspaceDetailedOutlinesPath(ownerId, novelId)
    const [snippetCount, entityCount, factCount, recordedSources, outline, outlinedChapterIds, outlinedActs] = await Promise.all([
        prisma.snippet.count({ where: { novelId } }),
        prisma.storyEntity.count({ where: { novelId } }),
        prisma.storyFact.count({ where: { novelId } }),
        // The sources pending.md counts a chapter recorded by: read from its summary, and still counting.
        prisma.storyEpisode.findMany({
            where: { novelId, sourceKind: CHAPTER_SUMMARY_SOURCE, inactiveAt: null, sourceChapterId: { not: null } },
            select: { sourceChapterId: true },
        }),
        fs.readFile(getNovelWorkspaceOutlinePath(ownerId, novelId), 'utf8').catch(ignoreMissing('')),
        // The files, not the rows: an outline with no readable text has a row and no file.
        markdownFileStems(path.join(detailedOutlinesPath, DETAILED_OUTLINE_CHAPTERS_DIR)),
        markdownFileStems(path.join(detailedOutlinesPath, DETAILED_OUTLINE_ACTS_DIR)),
    ])

    // The numbers of the materials index. Measured once per server process (the workspace sync has
    // already done it); a material's text is read here only when it has not been.
    let materialCount = 0
    let pageCount = 0
    for (const material of novel.materials) {
        const stats = await materialStats(material.id, material.format as MaterialFormat, async () => {
            const row = await prisma.material.findFirst({ where: { id: material.id, novelId }, select: { content: true } })
            return row ? row.content : null
        })
        if (!stats) continue
        materialCount += 1
        pageCount += stats.pageCount
    }

    const recordedChapterIds = new Set(recordedSources.map((source) => source.sourceChapterId))
    return {
        title: novel.title,
        language: novel.language,
        acts: novel.acts,
        chapters: novel.chapters.map((chapter) => ({
            id: chapter.id,
            title: chapter.title,
            actNumber: chapter.actNumber,
            order: chapter.order,
            wordCount: chapter.wordCount,
            hasSummary: Boolean(chapter.summary?.trim()),
            recorded: recordedChapterIds.has(chapter.id),
        })),
        outlineLength: outline.length,
        detailedOutlines: {
            chapterIds: outlinedChapterIds,
            actNumbers: outlinedActs.filter((stem) => /^\d+$/.test(stem)).map(Number),
        },
        termCategories: groupAgentWorkspaceIndexTerms(novel.language, parseJson(novel.termState?.stateJson)),
        snippetCount,
        storyState: { entityCount, factCount },
        materials: { count: materialCount, pageCount },
    }
}

/** Make a file that may be read-only replaceable: Windows will not rename over a read-only file. */
async function makeReplaceable(filePath: string) {
    await fs.chmod(filePath, 0o644).catch(ignoreMissing(undefined))
}

/**
 * Write `filePath` (a session's index.md) from the novel as it is now. A real read-only file, put in
 * place by a rename so a reader never sees half of it, and left alone when it already says the same.
 * When the owner has no such novel, a file left from before is removed and nothing is written.
 */
export async function writeAgentWorkspaceIndex(input: { ownerId: string; novelId: string; filePath: string }) {
    const data = await gatherAgentWorkspaceIndexInput(input.ownerId, input.novelId)
    if (!data) {
        await makeReplaceable(input.filePath)
        await fs.rm(input.filePath, { force: true })
        return
    }

    const markdown = buildAgentWorkspaceIndexMarkdown(data)
    const current = await fs.lstat(input.filePath).catch(ignoreMissing(null))
    if (current?.isFile() && (current.mode & 0o777) === 0o444 && await fs.readFile(input.filePath, 'utf8') === markdown) return

    // A name of its own, so two writes at once do not take each other's file away.
    const partialPath = path.join(path.dirname(input.filePath), `.${path.basename(input.filePath)}.${randomUUID()}.partial`)
    try {
        await fs.writeFile(partialPath, markdown, { encoding: 'utf8', mode: 0o444 })
        await makeReplaceable(input.filePath)
        await fs.rename(partialPath, input.filePath)
    } finally {
        await fs.rm(partialPath, { force: true })
    }
}
