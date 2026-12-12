import path from 'node:path'

import { prisma } from '@/lib/db'
import { countMarkdownWords } from '@/lib/markdown/plain-text'
import { removeNovelWorkspaceSnippet, syncNovelWorkspaceSnippets } from '@/lib/server/novel-workspace'
import {
    artifactPathDescription,
    has,
    normalizeNewlines,
    readArtifactMarkdown,
    requireBoolean,
    requireNonEmptyString,
    requireSessionNovel,
    requireString,
    resolveArtifactFile,
    type OnwToolContext,
    type OnwToolSpec,
} from './context'

const SNIPPET_ID = { type: 'string', description: 'The snippet id (from novel/snippets/<id>.md).' } as const
const SNIPPET_SELECT = { id: true, title: true, pinned: true, createdAt: true, updatedAt: true } as const

type SnippetRecord = { id: string; title: string; pinned: boolean; createdAt: Date; updatedAt: Date }

export function createSnippetTools(context: OnwToolContext): OnwToolSpec[] {
    const { ownerId, novelId } = context

    async function requireOwnedSnippet(snippetId: string) {
        const snippet = await prisma.snippet.findFirst({
            where: { id: snippetId, novelId, novel: { ownerId } },
            select: { id: true, title: true },
        })
        if (!snippet) throw new Error(`Snippet ${snippetId} was not found in this novel.`)
        return snippet
    }

    return [
        {
            name: 'create_snippet',
            description: 'Create a new OpenNovelWriter snippet in the current novel. Pass the Markdown as `content` with a `title`; for a long note, write it to a .md file under this session\'s artifacts/ directory and pass `mdPath` instead (the file name becomes the title unless `title` is given). The content is Markdown and is stored and shown as written (headings, lists, task lists and tables all work).',
            keywords: '片段、新建片段、保存片段、笔记',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'The snippet title. Defaults to the mdPath file name, or to the first heading or line of `content`.' },
                    content: { type: 'string', description: 'The snippet content as a literal Markdown string. Omit when using mdPath.' },
                    mdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the content. Omit when using content.` },
                    pinned: { type: 'boolean', description: 'Whether to pin the created snippet. Defaults to false.' },
                },
                additionalProperties: false,
            },
            async run(args) {
                const hasContent = has(args, 'content')
                const hasMdPath = has(args, 'mdPath')
                if (hasContent === hasMdPath) throw new Error('Provide exactly one of content or mdPath.')
                const title = has(args, 'title') ? requireString(args.title, 'title').trim() : ''
                const pinned = has(args, 'pinned') ? requireBoolean(args.pinned, 'pinned') : false
                const realPath = hasMdPath
                    ? await resolveArtifactFile(context, requireNonEmptyString(args.mdPath, 'mdPath'), 'mdPath', ['.md'])
                    : null
                await requireSessionNovel(context)
                const markdown = realPath
                    ? await readArtifactMarkdown(context, realPath, 'mdPath')
                    : normalizeNewlines(requireString(args.content, 'content')).trim()
                if (!markdown) throw new Error(realPath ? 'Markdown file is empty.' : 'The snippet content is empty.')
                const snippet = await prisma.snippet.create({
                    data: {
                        novelId,
                        title: title || inferSnippetTitle(realPath, markdown),
                        content: markdown,
                        pinned,
                        wordCount: countMarkdownWords(markdown),
                    },
                    select: SNIPPET_SELECT,
                })
                await syncNovelWorkspaceSnippets(ownerId, novelId)
                return { ok: true, snippet: serializeSnippet(snippet), snippetFile: `novel/snippets/${snippet.id}.md` }
            },
        },
        {
            name: 'edit_snippet',
            description: 'Edit an existing OpenNovelWriter snippet: update its title, pinned state, and/or content. Find the snippet id from its projection file novel/snippets/<id>.md (or a `(snippet — ... novel/snippets/<id>.md ...)` reference in the request). To change the content provide exactly one of `content` (a literal Markdown string — best for short edits) or `mdPath` (a .md file under this session\'s artifacts/ directory whose whole body becomes the new content — for long rewrites copy the Markdown under the projection\'s Content (内容) heading into artifacts/, edit it there, then point `mdPath` at it). At least one of title, pinned, content, or mdPath must be given. The content is Markdown and is stored and shown as written (headings, lists, task lists and tables all work).',
            keywords: '片段、修改片段、编辑片段',
            parameters: {
                type: 'object',
                properties: {
                    snippetId: SNIPPET_ID,
                    title: { type: 'string', description: 'New snippet title. Omit to leave unchanged; pass an empty string to clear it.' },
                    pinned: { type: 'boolean', description: 'New pinned state. Omit to leave unchanged.' },
                    content: { type: 'string', description: 'New snippet content as a literal Markdown string. Omit when using mdPath.' },
                    mdPath: { type: 'string', description: `${artifactPathDescription('A .md file')} Its whole body becomes the new content. Omit when using content.` },
                },
                required: ['snippetId'],
                additionalProperties: false,
            },
            async run(args) {
                const snippet = await requireOwnedSnippet(requireNonEmptyString(args.snippetId, 'snippetId'))
                const hasContent = has(args, 'content')
                const hasMdPath = has(args, 'mdPath')
                if (hasContent && hasMdPath) throw new Error('Provide either content or mdPath, not both.')
                const data: { title?: string; pinned?: boolean; content?: string; wordCount?: number } = {}
                if (has(args, 'title')) data.title = requireString(args.title, 'title').trim()
                if (has(args, 'pinned')) data.pinned = requireBoolean(args.pinned, 'pinned')
                if (hasContent || hasMdPath) {
                    const markdown = hasMdPath
                        ? await readArtifactMarkdown(context, requireNonEmptyString(args.mdPath, 'mdPath'), 'mdPath')
                        : normalizeNewlines(requireString(args.content, 'content')).trim()
                    if (!markdown) throw new Error('The new snippet content is empty.')
                    data.content = markdown
                    data.wordCount = countMarkdownWords(markdown)
                }
                if (Object.keys(data).length === 0) {
                    throw new Error('Nothing to update: provide at least one of title, pinned, content, or mdPath.')
                }
                const updated = await prisma.snippet.update({ where: { id: snippet.id }, data, select: SNIPPET_SELECT })
                await syncNovelWorkspaceSnippets(ownerId, novelId)
                return { ok: true, snippet: serializeSnippet(updated), snippetFile: `novel/snippets/${updated.id}.md` }
            },
        },
        {
            name: 'delete_snippet',
            description: 'Permanently delete an OpenNovelWriter snippet. Find the snippet id from its projection file novel/snippets/<id>.md. This is destructive and cannot be undone; call it only when the author clearly asked to delete that snippet.',
            keywords: '删除片段',
            destructive: true,
            parameters: {
                type: 'object',
                properties: { snippetId: SNIPPET_ID },
                required: ['snippetId'],
                additionalProperties: false,
            },
            async run(args) {
                const snippet = await requireOwnedSnippet(requireNonEmptyString(args.snippetId, 'snippetId'))
                await prisma.snippet.delete({ where: { id: snippet.id } })
                await removeNovelWorkspaceSnippet(ownerId, novelId, snippet.id)
                await syncNovelWorkspaceSnippets(ownerId, novelId)
                return { ok: true, deleted: { id: snippet.id, title: snippet.title } }
            },
        },
    ]
}

function serializeSnippet(snippet: SnippetRecord) {
    return {
        id: snippet.id,
        title: snippet.title,
        pinned: snippet.pinned,
        createdAt: snippet.createdAt.toISOString(),
        updatedAt: snippet.updatedAt.toISOString(),
    }
}

/** A title from the file name, else from the first heading or line of the content. */
function inferSnippetTitle(filePath: string | null, markdown: string) {
    const fileTitle = filePath ? path.basename(filePath, path.extname(filePath)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
    if (fileTitle) return fileTitle
    const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim()
    if (heading) return heading.slice(0, 80)
    const firstLine = markdown.split('\n').find((line) => line.trim())?.trim() ?? ''
    return firstLine.replace(/^#+\s*/, '').slice(0, 80)
}
