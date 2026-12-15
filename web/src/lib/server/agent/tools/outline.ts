import { prisma } from '@/lib/db'
import { countMarkdownWords } from '@/lib/markdown/plain-text'
import { syncNovelWorkspaceDetailedOutlines } from '@/lib/server/novel-workspace'
import {
    artifactPathDescription,
    has,
    normalizeNewlines,
    readArtifactMarkdown,
    requireNonEmptyString,
    requireSessionNovel,
    requirePositiveInteger,
    requireString,
    type OnwToolContext,
    type OnwToolSpec,
    type ToolArgs,
} from './context'

type OutlineTarget = { type: 'CHAPTER'; chapterId: string } | { type: 'ACT'; actNumber: number }

const CHAPTER_ID = { type: 'string', description: 'Target chapter id for a chapter outline (章纲). Omit when using actNumber.' } as const
const ACT_NUMBER = { type: 'integer', description: 'Target act/volume number for an act outline (卷纲). Omit when using chapterId.' } as const

// A 细纲 is always bound to an existing chapter (chapterId) or act (actNumber) and has no handle of
// its own, so every tool locates it by that target. Content arrives as literal Markdown or an
// artifacts/*.md file and is stored as that Markdown.
export function createOutlineTools(context: OnwToolContext): OnwToolSpec[] {
    const { novelId } = context
    const sync = () => syncNovelWorkspaceDetailedOutlines(context.ownerId, novelId)

    async function outlineMarkdown(args: ToolArgs) {
        const hasContent = has(args, 'content')
        const hasMdPath = has(args, 'mdPath')
        if (hasContent && hasMdPath) throw new Error('Provide either content or mdPath, not both.')
        if (!hasContent && !hasMdPath) throw new Error('Outline content is required: provide content or mdPath.')
        const markdown = hasMdPath
            ? await readArtifactMarkdown(context, requireNonEmptyString(args.mdPath, 'mdPath'), 'mdPath')
            : normalizeNewlines(requireString(args.content, 'content')).trim()
        if (!markdown) throw new Error('The outline content is empty.')
        return markdown
    }

    return [
        {
            name: 'create_outline',
            description: 'Create the detailed outline (细纲) for ONE chapter or act that does not have one yet. A 细纲 is bound to an existing chapter (by chapterId) or act (by actNumber) — it is never free-standing; "create" fails if that chapter/act already has a 细纲 (use edit_outline instead). Pass exactly one of `chapterId` (from a `<!-- chapter_id: ... -->` comment in novel/chapters.md) or `actNumber` (the 1-based act/volume number from novel/chapters.md). Provide the body via exactly one of `content` (a literal Markdown string — best for short outlines) or `mdPath` (a .md file under this session\'s artifacts/ directory whose whole body becomes the outline). The content is Markdown and is stored and shown as written (headings, lists, task lists and tables all work). On success the projection appears at novel/DetailedOutline/chapters/<chapterId>.md or novel/DetailedOutline/acts/<actNumber>.md.',
            keywords: '细纲、章纲、卷纲、新建大纲',
            parameters: {
                type: 'object',
                properties: {
                    chapterId: { type: 'string', description: 'Target chapter id (from a `<!-- chapter_id: ... -->` comment). Provide this for a chapter outline (章纲); omit when using actNumber.' },
                    actNumber: { type: 'integer', description: 'Target act/volume number (1-based, from novel/chapters.md). Provide this for an act outline (卷纲); omit when using chapterId.' },
                    content: { type: 'string', description: 'Outline body as a literal Markdown string. Omit when using mdPath.' },
                    mdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the outline. Omit when using content.` },
                },
                additionalProperties: false,
            },
            async run(args) {
                await requireSessionNovel(context)
                const target = resolveOutlineTarget(args)
                await requireOutlineTargetExists(novelId, target)
                if (await findOutline(novelId, target)) {
                    throw new Error(`A detailed outline already exists for ${targetLabel(target)}. Use edit_outline to change it.`)
                }
                const markdown = await outlineMarkdown(args)
                const outline = await prisma.outline.create({
                    data: {
                        novelId,
                        type: target.type,
                        chapterId: target.type === 'CHAPTER' ? target.chapterId : null,
                        actNumber: target.type === 'ACT' ? target.actNumber : null,
                        content: markdown,
                        wordCount: countMarkdownWords(markdown),
                    },
                    select: { id: true, type: true, actNumber: true, chapterId: true, wordCount: true },
                })
                await sync()
                return { ok: true, outline, outlineFile: projectionFile(target) }
            },
        },
        {
            name: 'edit_outline',
            description: 'Replace the detailed outline (细纲) of ONE chapter or act that already has one. Locate the target by `chapterId` (章纲) or `actNumber` (卷纲) — the same identifier shown in the projection metadata at novel/DetailedOutline/chapters/<chapterId>.md or novel/DetailedOutline/acts/<actNumber>.md; the 细纲 does not have its own id. Provide exactly one of `chapterId` or `actNumber`, and exactly one of `content` (literal Markdown) or `mdPath` (a .md file under this session\'s artifacts/ directory — for long rewrites copy the Markdown under the projection\'s Detailed Outline (细纲) heading into artifacts/, edit it there, then point `mdPath` at it). Errors if that chapter/act has no 细纲 yet (use create_outline first). The content is Markdown and is stored and shown as written (headings, lists, task lists and tables all work).',
            keywords: '细纲、章纲、卷纲、修改大纲',
            parameters: {
                type: 'object',
                properties: {
                    chapterId: CHAPTER_ID,
                    actNumber: ACT_NUMBER,
                    content: { type: 'string', description: 'New outline body as a literal Markdown string. Omit when using mdPath.' },
                    mdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the new outline. Omit when using content.` },
                },
                additionalProperties: false,
            },
            async run(args) {
                await requireSessionNovel(context)
                const target = resolveOutlineTarget(args)
                const existing = await findOutline(novelId, target)
                if (!existing) throw new Error(`No detailed outline exists for ${targetLabel(target)} yet. Use create_outline first.`)
                const markdown = await outlineMarkdown(args)
                const outline = await prisma.outline.update({
                    where: { id: existing.id },
                    data: { content: markdown, wordCount: countMarkdownWords(markdown) },
                    select: { id: true, type: true, actNumber: true, chapterId: true, wordCount: true },
                })
                await sync()
                return { ok: true, outline, outlineFile: projectionFile(target) }
            },
        },
        {
            name: 'delete_outline',
            description: 'Permanently delete the detailed outline (细纲) of ONE chapter or act. Locate the target by `chapterId` (章纲) or `actNumber` (卷纲) from the projection metadata. This is destructive and cannot be undone; call it only when the author clearly asked to delete that chapter/act outline.',
            keywords: '删除细纲、删除章纲、删除卷纲',
            destructive: true,
            parameters: {
                type: 'object',
                properties: { chapterId: CHAPTER_ID, actNumber: ACT_NUMBER },
                additionalProperties: false,
            },
            async run(args) {
                await requireSessionNovel(context)
                const target = resolveOutlineTarget(args)
                const existing = await findOutline(novelId, target)
                if (!existing) throw new Error(`No detailed outline exists for ${targetLabel(target)}.`)
                await prisma.outline.delete({ where: { id: existing.id } })
                await sync()
                return {
                    ok: true,
                    deleted: {
                        id: existing.id,
                        type: target.type,
                        chapterId: target.type === 'CHAPTER' ? target.chapterId : null,
                        actNumber: target.type === 'ACT' ? target.actNumber : null,
                    },
                }
            },
        },
    ]
}

function resolveOutlineTarget(args: ToolArgs): OutlineTarget {
    const hasChapter = has(args, 'chapterId')
    if (hasChapter === has(args, 'actNumber')) throw new Error('Provide exactly one of chapterId or actNumber.')
    return hasChapter
        ? { type: 'CHAPTER', chapterId: requireNonEmptyString(args.chapterId, 'chapterId') }
        : { type: 'ACT', actNumber: requirePositiveInteger(args.actNumber, 'actNumber') }
}

function targetLabel(target: OutlineTarget) {
    return target.type === 'CHAPTER' ? `chapter ${target.chapterId}` : `act ${target.actNumber}`
}

function projectionFile(target: OutlineTarget) {
    return target.type === 'CHAPTER'
        ? `novel/DetailedOutline/chapters/${target.chapterId}.md`
        : `novel/DetailedOutline/acts/${target.actNumber}.md`
}

async function requireOutlineTargetExists(novelId: string, target: OutlineTarget) {
    if (target.type === 'CHAPTER') {
        const chapter = await prisma.chapter.findFirst({ where: { id: target.chapterId, novelId }, select: { id: true } })
        if (!chapter) throw new Error(`Chapter ${target.chapterId} was not found in this novel.`)
        return
    }
    const act = await prisma.act.findUnique({
        where: { novelId_number: { novelId, number: target.actNumber } },
        select: { id: true },
    })
    if (act) return
    const chapter = await prisma.chapter.findFirst({ where: { novelId, actNumber: target.actNumber }, select: { id: true } })
    if (!chapter) throw new Error(`Act ${target.actNumber} was not found in this novel.`)
}

function findOutline(novelId: string, target: OutlineTarget) {
    if (target.type === 'CHAPTER') {
        return prisma.outline.findFirst({ where: { chapterId: target.chapterId, novelId }, select: { id: true } })
    }
    return prisma.outline.findUnique({
        where: { novelId_type_actNumber: { novelId, type: 'ACT', actNumber: target.actNumber } },
        select: { id: true },
    })
}
