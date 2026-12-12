import { createRequire } from 'node:module'
import path from 'node:path'

import { prisma } from '@/lib/db'
import { CHAPTER_EXCERPT_CHARACTERS, searchNovelChapters } from '@/lib/server/hybrid-retrieval'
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
            direct: true,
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
                '- Write `query` as one self-contained sentence that keeps the names, places, objects and actions involved, not a pronoun or "what happened next". Ask about unrelated events in separate calls.',
                `- Each result has chapterId, chapterTitle, the book-wide chapterNumber and an \`excerpt\` of the chapter's prose (at most ${CHAPTER_EXCERPT_CHARACTERS} characters, taken around the query's words where they appear; a leading or trailing … marks a cut). Results are ranked best first. Answer from the excerpts when they are enough; open novel/chapters/<chapterId>.md only when the sentence you need is cut off.`,
                '- With no useful result, retry once with more specific names or actions, then say that nothing was found.',
                '- includeKnowledgeGraph also searches the Story State ledger and adds `storyState`: the entities, facts and sources (episodes) that match, with a few of their neighbours. Only facts that still have a source are found. Whether a fact holds is decided by its validFrom / validTo, not by its rank; without atMomentId, states that have already ended come after everything else, so a place someone has left does not answer "where is X now". atMomentId keeps what is true at that moment (the states that hold then, the events up to it); afterMomentId keeps what starts after that moment. Both apply to storyState only.',
            ].join('\n'),
            narrowHint: 'Pass a lower topK to get less.',
            parameters: {
                type: 'object',
                properties: {
                    query: {
                        type: 'string',
                        description: 'A concise natural-language description of the event, character detail, location, object, or earlier passage to find.',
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
                        chapterTitle: result.chapterTitle,
                        chapterNumber: numbers.get(result.chapterId),
                        excerpt: result.excerpt,
                    })),
                    ...(storyState ? { storyState: storyState.results } : {}),
                    ...(warnings.length > 0 ? { warnings } : {}),
                }
            },
        },
    ]
}
