import type { TermEntry } from '@/components/editor/terms/types'
import {
    getContentSelectionTemplateItems,
    type ContentSelectionTemplateCollectionKind,
    type ContentSelectionTemplateResources,
} from '@/lib/content-selection-template'
import type { ContentSelectionTarget, PromptContentSelectionInputDefinition } from '@/lib/prompt-inputs'
import type { PromptTemplateContentInputValue } from '@/lib/prompt-template-types'
import { resolveTrackedTermIds } from '@/lib/term-template'

function joinBlocks(blocks: string[]) {
    return blocks.filter(Boolean).join('\n\n').trim()
}

export function createPromptContentResolvers(params: {
    getInput: (name: string) => { input: PromptContentSelectionInputDefinition; selections: ContentSelectionTarget[] } | null
    resources: ContentSelectionTemplateResources
    termsById: Map<string, TermEntry>
    snippets: Array<{ id: string; title: string; content: string }>
    resolveTermValue: (termId: string) => string | null | undefined
    /**
     * The writing position. Its act's and chapter's detailed outlines reach the template as `act.outline` and
     * `chapter.outline`, so a content input leaves them out even when they are picked.
     */
    currentChapterId?: string | null
    currentActNumber?: number | null
    locale?: string | null
}) {
    const applyTermPolicy = (termIds: string[]) => resolveTrackedTermIds({ mentionedTermIds: termIds, termsById: params.termsById })

    const isCurrentOutline = (selection: ContentSelectionTarget) =>
        (selection.kind === 'act_outline' && params.currentActNumber != null && selection.actNumber === params.currentActNumber)
        || (selection.kind === 'chapter_outline' && params.currentChapterId != null && selection.chapterId === params.currentChapterId)

    const pickedTermIds = (selections: ContentSelectionTarget[]) => {
        const terms = [...params.termsById.values()].filter((term) => !term.archived)
        const byTitle = (left: TermEntry, right: TermEntry) => left.title.localeCompare(right.title, undefined, { sensitivity: 'base' })
        return [...new Set(selections.flatMap((selection) => {
            if (selection.kind === 'term') {
                const term = params.termsById.get(selection.termId)
                return term && !term.archived ? [term.id] : []
            }
            if (selection.kind !== 'term_tag') return []
            const tag = selection.tag.trim().toLocaleLowerCase()
            return terms
                .filter((term) => term.tags?.some((candidate) => candidate.trim().toLocaleLowerCase() === tag))
                .sort(byTitle)
                .map((term) => term.id)
        }))]
    }

    const snippetBlocks = (selections: ContentSelectionTarget[]) =>
        [...new Set(selections.flatMap((selection) => (selection.kind === 'snippet' ? [selection.snippetId] : [])))]
            .map((id) => params.snippets.find((snippet) => snippet.id === id)?.content.trim() ?? '')

    /** The value of a content-selection input, or null when no such input is defined. */
    const resolveContentInput = (name: string): PromptTemplateContentInputValue | null => {
        const defined = params.getInput(name)
        if (!defined) return null
        const selections = defined.selections.filter((selection) => !isCurrentOutline(selection))
        const blocks = (kind: ContentSelectionTemplateCollectionKind) => [...new Set(
            getContentSelectionTemplateItems({ kind, input: defined.input, selections, resources: params.resources, locale: params.locale })
                .map((item) => item.value)
        )]
        const manuscript = joinBlocks([...blocks('fullNovel'), ...blocks('act'), ...blocks('chapter')])
        const actOutlines = joinBlocks(blocks('actOutline'))
        const chapterOutlines = joinBlocks(blocks('chapterOutline'))
        const snippets = joinBlocks(snippetBlocks(selections))
        const termIds = pickedTermIds(selections)
        const pickedTerms = selections.some((selection) => selection.kind === 'term' || selection.kind === 'term_tag')
        const termBlocks = pickedTerms ? applyTermPolicy(termIds).map((id) => params.resolveTermValue(id)?.trim() ?? '') : []
        return {
            kind: 'content',
            all: joinBlocks([manuscript, actOutlines, chapterOutlines, snippets, ...termBlocks]),
            manuscript,
            snippets,
            actOutlines,
            chapterOutlines,
            termIds,
        }
    }

    return { applyTermPolicy, resolveContentInput }
}
