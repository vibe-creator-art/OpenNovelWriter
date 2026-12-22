/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs/promises')
const path = require('node:path')
const { z } = require('zod')
const { assignShortIds } = require('../short-id.cjs')
const { getTermStateEntries, assignUniqueTermFileNames, getTermCategoryLabel } = require('./novel-workspace-terms.cjs')

const CONTENT_SEARCH_KINDS = ['full_novel', 'act', 'chapter', 'act_outline', 'chapter_outline', 'snippet', 'term', 'label', 'term_tag']
const searchInput = z.object({
    query: z.string().trim().min(1),
    kinds: z.array(z.enum(CONTENT_SEARCH_KINDS)).min(1).optional(),
    match: z.enum(['contains', 'exact']).default('contains'),
    limit: z.number().int().min(1).max(100).default(20),
    offset: z.number().int().min(0).default(0),
}).strict()

// The projection writes 「第 12 章：剑出鞘」, this search names it 「第12章 · 剑出鞘」, and a model may type
// either. Spaces and the separator do not decide a match.
const normalize = (value) => value.toLowerCase().replace(/[\s·:：]/g, '')

async function searchContent({ prisma, ownerId, novelId, workspaceRoot }, args) {
    const input = searchInput.parse(args)
    const novel = await prisma.novel.findFirst({
        where: { id: novelId, ownerId },
        select: {
            id: true, title: true, language: true,
            acts: { select: { id: true, number: true, title: true } },
            chapters: { select: { id: true, title: true, actNumber: true, order: true } },
            outlines: { select: { id: true, type: true, actNumber: true, chapterId: true } },
            snippets: { select: { id: true, title: true } },
            labels: { select: { id: true, name: true } },
            termState: { select: { stateJson: true } },
        },
    })
    if (!novel) throw new Error('Novel not found.')

    const chinese = novel.language?.toLowerCase().startsWith('zh')
    const actName = (number) => chinese ? `第${number}卷` : `Act ${number}`
    const chapterName = (number) => chinese ? `第${number}章` : `Chapter ${number}`
    const outlineName = (kind) => kind === 'act'
        ? (chinese ? '卷纲' : 'Act outline')
        : (chinese ? '章纲' : 'Chapter outline')
    const acts = new Map(novel.acts.map((act) => [act.number, act]))
    const chapters = [...novel.chapters].sort((a, b) => a.actNumber - b.actNumber || a.order - b.order || a.id.localeCompare(b.id))
    const chapterById = new Map(chapters.map((chapter, index) => [chapter.id, { ...chapter, number: index + 1 }]))
    // Files are named by short ids; a target keeps the full one.
    const chapterFiles = assignShortIds(chapters.map((chapter) => chapter.id))
    const snippetFiles = assignShortIds(novel.snippets.map((snippet) => snippet.id))
    // Context says where an item sits. It leaves out what the item's own title and target already say.
    const actContext = (number) => {
        const actTitle = acts.get(number)?.title?.trim()
        return { actNumber: number, ...(actTitle ? { actTitle } : {}) }
    }
    const chapterPlace = (chapter) => ({ ...actContext(chapter.actNumber), chapterNumber: chapter.number })

    const query = normalize(input.query)
    const kinds = new Set(input.kinds ?? CONTENT_SEARCH_KINDS)
    const candidates = []
    function add({ kind, title, context = {}, target, file = null, names = [] }) {
        if (!kinds.has(kind)) return
        const ranks = [title, ...names].filter(Boolean).map((name) => {
            const key = normalize(name)
            if (key === query) return 0
            if (input.match === 'exact') return 3
            return key.startsWith(query) ? 1 : key.includes(query) ? 2 : 3
        })
        const rank = Math.min(...ranks)
        if (rank < 3) candidates.push({ kind, title, context, target, file, rank })
    }

    add({ kind: 'full_novel', title: novel.title,
        names: [chinese ? '全书' : 'Full novel'], target: { kind: 'full_novel' },
        file: 'outline.md' })
    for (const act of novel.acts) {
        const title = act.title?.trim() || actName(act.number)
        add({ kind: 'act', title, context: actContext(act.number),
            names: [actName(act.number), `${actName(act.number)} · ${title}`],
            target: { kind: 'act', actNumber: act.number }, file: 'outline.md' })
    }
    for (const chapter of chapterById.values()) {
        const title = chapter.title.trim() || chapterName(chapter.number)
        const displayName = `${chapterName(chapter.number)} · ${title}`
        add({ kind: 'chapter', title, context: chapterPlace(chapter),
            names: [chapterName(chapter.number), displayName], target: { kind: 'chapter', chapterId: chapter.id },
            file: `chapters/${chapterFiles.get(chapter.id)}.md` })
    }
    for (const outline of novel.outlines) {
        if (outline.type === 'ACT') {
            const act = acts.get(outline.actNumber)
            if (!act) continue
            const title = act.title?.trim() || actName(act.number)
            add({ kind: 'act_outline', title: `${title} · ${outlineName('act')}`,
                names: [title, `${actName(act.number)} · ${outlineName('act')}`], context: actContext(act.number),
                target: { kind: 'act_outline', actNumber: act.number }, file: `DetailedOutline/acts/${act.number}.md` })
        } else if (outline.type === 'CHAPTER') {
            const chapter = chapterById.get(outline.chapterId)
            if (!chapter) continue
            const title = chapter.title.trim() || chapterName(chapter.number)
            add({ kind: 'chapter_outline', title: `${title} · ${outlineName('chapter')}`,
                names: [title, `${chapterName(chapter.number)} · ${outlineName('chapter')}`], context: chapterPlace(chapter),
                target: { kind: 'chapter_outline', chapterId: chapter.id }, file: `DetailedOutline/chapters/${chapterFiles.get(chapter.id)}.md` })
        }
    }
    for (const snippet of novel.snippets) add({
        kind: 'snippet', title: snippet.title.trim() || (chinese ? '未命名片段' : 'Untitled snippet'),
        target: { kind: 'snippet', snippetId: snippet.id }, file: `snippets/${snippetFiles.get(snippet.id)}.md`,
    })
    for (const label of novel.labels) add({ kind: 'label', title: label.name, target: { kind: 'label', labelId: label.id } })

    const state = novel.termState?.stateJson ? JSON.parse(novel.termState.stateJson) : {}
    const terms = getTermStateEntries(state).filter((term) => term.archived !== true && typeof term.id === 'string' && term.id && typeof term.title === 'string' && term.title.trim())
    const fileNames = assignUniqueTermFileNames(terms)
    const tags = new Map()
    for (const term of terms) {
        add({ kind: 'term', title: term.title.trim(),
            context: { categoryId: term.categoryId, categoryLabel: getTermCategoryLabel(term.categoryId, novel.language, state) },
            target: { kind: 'term', termId: term.id }, file: `terms/${fileNames.get(term.id)}` })
        for (const tag of Array.isArray(term.tags) ? term.tags : []) {
            if (typeof tag !== 'string' || !tag.trim()) continue
            const name = tag.trim()
            const key = normalize(name)
            if (!tags.has(key)) tags.set(key, name)
        }
    }
    for (const tag of tags.values()) add({ kind: 'term_tag', title: tag, target: { kind: 'term_tag', tag } })

    candidates.sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title) || a.kind.localeCompare(b.kind) || JSON.stringify(a.target).localeCompare(JSON.stringify(b.target)))
    const page = candidates.slice(input.offset, input.offset + input.limit)
    const items = await Promise.all(page.map(async ({ file, kind, title, context, target }) => {
        let relativePath = null
        if (file) {
            try {
                if ((await fs.stat(path.join(workspaceRoot, novel.id, file))).isFile()) relativePath = `novel/${file}`
            } catch (error) {
                if (error.code !== 'ENOENT') throw error
            }
        }
        return { kind, title, context, target, relativePath }
    }))
    return { ok: true, items, hasMore: input.offset + items.length < candidates.length }
}

module.exports = { CONTENT_SEARCH_KINDS, searchContent }
