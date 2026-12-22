import { createRequire } from 'node:module'
import path from 'node:path'

import { prisma } from '@/lib/db'
import { CHAPTER_EXCERPT_CHARACTERS, CHAPTER_EXCERPT_COUNT } from '@/lib/server/chapter-excerpt'
import { searchNovelChapters } from '@/lib/server/hybrid-retrieval'
import { getNovelWorkspacesRoot } from '@/lib/server/novel-workspace'
import { searchNovelStoryGraph } from '@/lib/server/story-graph-retrieval'

import {
    type OnwToolContext,
    type OnwToolSpec,
    requireNonEmptyString,
    requireSessionNovel,
    requirePositiveInteger,
} from './context'
import { chapterNumbers } from './structure'

const cjsRequire = createRequire(import.meta.url)
const { CONTENT_SEARCH_KINDS, searchContent } = cjsRequire('../../content-search.cjs') as {
    CONTENT_SEARCH_KINDS: string[]
    searchContent: (
        deps: { prisma: typeof prisma; ownerId: string; novelId: string; workspaceRoot: string },
        args: unknown
    ) => Promise<unknown>
}

export function createRetrievalTools(context: OnwToolContext): OnwToolSpec[] {
    const { ownerId, novelId } = context
    return [
        {
            name: 'search_content',
            keywords: '查找标题、定位章节、定位词条、标签、contentSelection、target',
            readOnly: true,
            description:
                'Find novel content by title/name or displayed structural name, such as 第12章 or a term title (not prose, summaries or term aliases). Use match=exact to check whether a named item exists, or contains for ranked candidates; `kinds` limits the types. Archived terms and their exclusive tags are excluded. Each item has kind, title, context (act, book-wide chapter number), `target` (the ids to pass to other tools, also usable as-is in compose_chapter_continuation inputs.contentSelection) and `relativePath` when a projection file exists (relative to the session root; full_novel and act point to the outline, chapters to their chapter file). A null relativePath does not mean the record is missing. hasMore means another page: advance offset by the returned item count. Read-only.',
            narrowHint: 'Pass a lower limit, or kinds, to get less.',
            parameters: {
                type: 'object',
                properties: {
                    query: { type: 'string', minLength: 1, description: 'Title/name to find. Matching ignores case, spaces and the · or : between a number and a title.' },
                    kinds: {
                        type: 'array',
                        minItems: 1,
                        items: { type: 'string', enum: CONTENT_SEARCH_KINDS },
                        description: 'Optional content types. Omit to search all supported types.',
                    },
                    match: { type: 'string', enum: ['contains', 'exact'], default: 'contains' },
                    limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
                    offset: { type: 'integer', minimum: 0, default: 0 },
                },
                required: ['query'],
                additionalProperties: false,
            },
            run(args) {
                return searchContent({ prisma, ownerId, novelId, workspaceRoot: path.join(getNovelWorkspacesRoot(), ownerId) }, args)
            },
        },
        {
            name: 'retrieve_story_context',
            direct: true,
            readOnly: true,
            description: [
                'Find the chapters of this novel that are relevant to a natural-language query, and optionally Story State entities, facts and episodes. Read-only.',
                '- Write `query` with the names, places, objects and actions involved. Leave out pronouns and question words such as "the first time" or "in which chapter". Ask about unrelated events in separate calls.',
                '- To find where a person, place or thing first appears, `grep` its name in novel/outline.md instead and look at the first matches: this search does not know which chapter came first.',
                `- Results are ranked best first. Each has chapterId, the book-wide chapterNumber, chapterTitle, the chapter's \`file\` and up to ${CHAPTER_EXCERPT_COUNT} \`excerpts\` of its prose, the passages that hold the most of the query's words (about ${CHAPTER_EXCERPT_CHARACTERS} characters each). \`text\` is as it stands in the file, at \`lines\`; … marks a cut inside a long paragraph. Answer from the excerpts when they are enough; when one stops short, \`read\` the file a few lines around it, not the whole chapter.`,
                '- With no useful result, retry once with more specific names or actions, then say that nothing was found.',
                '- includeKnowledgeGraph also searches the Story State ledger and adds `storyState`: the entities, facts and sources (episodes) that match, with a few of their neighbours. Only facts that still have a source are found. Whether a fact holds is decided by its validFrom / validTo, not by its rank; without atMomentId, states that have already ended come after everything else, so a place someone has left does not answer "where is X now". atMomentId keeps what is true at that moment (the states that hold then, the events up to it); afterMomentId keeps what starts after that moment. Both apply to storyState only.',
            ].join('\n'),
            narrowHint: 'Pass a lower topK to get less.',
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'The event, detail, place, object or earlier passage to find, with the names in it.',
                    },
                    topK: { type: 'integer', minimum: 1, maximum: 50, description: 'Optional result limit. Omit to use the novel setting, unless the author asked for a number.' },
                    includeKnowledgeGraph: { type: 'boolean', description: 'Also search the Story State knowledge graph. Defaults to false.' },
                    atMomentId: { type: 'string', description: 'A moment id (timeline.md). storyState keeps the states that hold at this moment and the events at or before it.' },
                    afterMomentId: { type: 'string', description: 'A moment id. storyState keeps the facts and sources that start after this moment.' },
                },
                required: ['query'],
                additionalProperties: false,
            },
            async run(args, { signal }) {
                const query = requireNonEmptyString(args.query, 'query')
                const topK = args.topK === undefined ? undefined : requirePositiveInteger(args.topK, 'topK')
                if (topK !== undefined && topK > 50) throw new Error('topK must not exceed 50.')
                const atMomentId = args.atMomentId === undefined ? null : requireNonEmptyString(args.atMomentId, 'atMomentId')
                const afterMomentId = args.afterMomentId === undefined ? null : requireNonEmptyString(args.afterMomentId, 'afterMomentId')
                await requireSessionNovel(context)

                const input = { ownerId, novelId, query, topK, signal }
                const [chapters, storyState] = await Promise.all([
                    searchNovelChapters(prisma, input),
                    args.includeKnowledgeGraph === true
                        ? searchNovelStoryGraph(prisma, { ...input, atMomentId, afterMomentId })
                        : null,
                ])
                const numbers = chapters.results.length > 0 ? await chapterNumbers(novelId) : new Map<string, number>()
                const warnings = [...chapters.warnings, ...(storyState?.warnings ?? [])]
                return {
                    ok: true,
                    results: chapters.results.map((result) => ({
                        chapterId: result.chapterId,
                        chapterNumber: numbers.get(result.chapterId),
                        chapterTitle: result.chapterTitle,
                        file: `novel/chapters/${result.chapterId}.md`,
                        excerpts: result.excerpts.map(({ firstLine, lastLine, text }) => ({
                            lines: firstLine === lastLine ? `${firstLine}` : `${firstLine}-${lastLine}`,
                            text,
                        })),
                    })),
                    ...(storyState ? { storyState: storyState.results } : {}),
                    ...(warnings.length > 0 ? { warnings } : {}),
                }
            },
        },
    ]
}
