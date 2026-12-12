import { createPromptContentResolvers } from '@/lib/prompt-content-resolvers'
import { continuationConversationMarkdown, type ContinuationInputs } from '@/lib/continuation-prompt'
import { findPreviousChapterContent } from '@/lib/continuation'
import { prisma } from '@/lib/db'
import { htmlToText } from '@/lib/html-to-text'
import { buildNovelOutlineTexts } from '@/lib/novel-outline'
import { collectIncludedComponentPrompts, extractStringArgCallsFromMessages } from '@/lib/prompt-template'
import {
    renderPromptTemplateMessages,
    type PromptTemplateInputValue,
    type PromptTemplateRenderContext,
} from '@/lib/prompt-template-render'
import { deduplicateContentSelections, indexPromptInputs, normalizePromptInputValue, renderPromptCustomInputValue } from '@/lib/prompt-inputs'
import { isEmptyPromptTemplateInput } from '@/lib/prompt-validation'
import { getTermStateEntries } from '@/lib/term-state'
import { renderTermTemplateValue } from '@/lib/term-template'
import { buildTermMentionMatcher, findMentionedTermIds } from '@/components/editor/terms/term-mentions-utils'
import type { CustomTermCategory, TermEntry } from '@/components/editor/terms/types'
import { describeBoundModels, type BoundModel } from '@/lib/server/model-runner'
import { toPromptDto } from '@/lib/server/prompt-helpers'
import { describePromptIssueForAgent } from '@/lib/server/prompt-issue-report'

export type ComposedContinuation = {
    markdown: string
    promptName: string
    /** The prompt's bound models a run can use, in binding order. */
    models: BoundModel[]
    missingInputs: string[]
    /** The template's warnings, one line each. */
    warnings: string[]
}

function normalizeKey(value: string) {
    return value.trim().toLowerCase()
}

async function loadAgentPromptByName(ownerId: string, promptName: string) {
    const wanted = normalizeKey(promptName)
    if (!wanted) return null
    const records = await prisma.prompt.findMany({ where: { ownerId } })
    const dtos = records.map(toPromptDto)
    const prompt = dtos.find((item) => normalizeKey(item.name) === wanted) ?? null
    if (!prompt || prompt.category !== 'chapter_continuation') return { dtos, prompt: null }
    return { dtos, prompt }
}

function toTermEntry(raw: Record<string, unknown>): TermEntry | null {
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!id) return null
    // Term state stores TermEntry-shaped records; pass them through (the consuming helpers only read
    // title/aliases/categoryId/subtitle/description/experiences/researchNotes/archived/color/aiContextPolicy).
    return raw as unknown as TermEntry
}

/** Split the chapter prose so a virtual continuation panel sits right after `afterText`. */
function splitChapterAtAnchor(chapterText: string, afterText: string) {
    const anchor = afterText.trim()
    if (!anchor) {
        // Empty anchor = insert at the very front (panel before all prose).
        return { before: '', after: chapterText.trim() }
    }
    const first = chapterText.indexOf(anchor)
    if (first === -1) {
        throw new Error(`afterParagraph was not found in the chapter prose. Copy an exact run of existing chapter text, or omit it to insert at the front.`)
    }
    if (chapterText.indexOf(anchor, first + anchor.length) !== -1) {
        throw new Error(`afterParagraph "${anchor.slice(0, 40)}…" matches more than one place in the chapter. Add surrounding context so it is unique.`)
    }
    const splitAt = first + anchor.length
    return {
        before: chapterText.slice(0, splitAt).trim(),
        after: chapterText.slice(splitAt).trim(),
    }
}

export async function composeContinuation(params: {
    ownerId: string
    promptName: string
    novelId: string
    chapterId: string
    instruction: string
    inputs?: ContinuationInputs
    afterParagraph?: string
}): Promise<{ ok: true; result: ComposedContinuation } | { ok: false; detail: string }> {
    const loaded = await loadAgentPromptByName(params.ownerId, params.promptName)
    if (!loaded || !loaded.prompt) {
        return {
            ok: false,
            detail: `No chapter-continuation prompt named "${params.promptName}" was found.`,
        }
    }
    const { dtos, prompt } = loaded

    const chapter = await prisma.chapter.findFirst({
        where: { id: params.chapterId, novelId: params.novelId, novel: { ownerId: params.ownerId } },
        select: { id: true, content: true, actNumber: true },
    })
    if (!chapter) {
        return { ok: false, detail: `Chapter ${params.chapterId} was not found in novel ${params.novelId}.` }
    }

    const [novel, termState, outlines, snippets] = await Promise.all([
        prisma.novel.findFirst({
            where: { id: params.novelId, ownerId: params.ownerId },
            select: {
                language: true,
                outlineActSummaryCollapsesChapters: true,
                labels: { select: { id: true } },
                termContextIncludesRelations: true,
                termContextIncludesExperiences: true,
                acts: { select: { number: true, title: true, summary: true, labelIdsJson: true } },
                chapters: {
                    select: {
                        id: true,
                        title: true,
                        actNumber: true,
                        order: true,
                        summary: true,
                        content: true,
                        labelIdsJson: true,
                    },
                },
            },
        }),
        prisma.novelTermState.findUnique({ where: { novelId: params.novelId }, select: { stateJson: true } }),
        prisma.outline.findMany({ where: { novelId: params.novelId } }),
        prisma.snippet.findMany({ where: { novelId: params.novelId }, select: { id: true, title: true, content: true } }),
    ])
    if (!novel) {
        return { ok: false, detail: `Novel ${params.novelId} was not found.` }
    }

    // Term context (for terms(...) detection and term blocks), parsed the same way the editor does.
    let termState_parsed: unknown = {}
    try {
        termState_parsed = termState?.stateJson ? JSON.parse(termState.stateJson) : {}
    } catch {
        termState_parsed = {}
    }
    const termEntries = getTermStateEntries(termState_parsed)
        .map(toTermEntry)
        .filter((entry): entry is TermEntry => entry !== null)
    const termsById = new Map(termEntries.map((entry) => [entry.id, entry]))
    const customCategories = Array.isArray((termState_parsed as { customCategories?: unknown }).customCategories)
        ? ((termState_parsed as { customCategories?: CustomTermCategory[] }).customCategories ?? undefined)
        : undefined

    const matcher = buildTermMentionMatcher(termEntries)

    // Chapter prose + the virtual insertion split, as the panel builds it: paragraphs joined by '\n',
    // and with nothing before the insertion point the previous chapter stands in.
    const chapterText = htmlToText(chapter.content ?? '', { paragraphSeparator: '\n' })
    const { before, after: textAfter } = splitChapterAtAnchor(chapterText, params.afterParagraph ?? '')
    const textBefore = before || htmlToText(
        findPreviousChapterContent({ chapters: novel.chapters, currentChapterId: chapter.id }),
        { paragraphSeparator: '\n' }
    ).trim()

    const outline = buildNovelOutlineTexts({
        acts: novel.acts,
        chapters: novel.chapters,
        currentChapterId: chapter.id,
        language: novel.language,
        collapseChaptersWhenActSummary: novel.outlineActSummaryCollapsesChapters,
    })

    // Detailed outlines reach the prompt as the Markdown they are stored in.
    const outlineTextByChapterId = new Map(outlines.filter((item) => item.type === 'CHAPTER' && item.chapterId).map((item) => [item.chapterId!, item.content.trim()]))
    const outlineTextByActNumber = new Map(outlines.filter((item) => item.type === 'ACT' && item.actNumber != null).map((item) => [item.actNumber!, item.content.trim()]))
    const chapterOutlineText = outlineTextByChapterId.get(chapter.id) ?? ''
    const actOutlineText = outlineTextByActNumber.get(chapter.actNumber) ?? ''
    const labelIds = (text: string): string[] => JSON.parse(text)
    const acts = novel.acts.map((act) => ({ ...act, labelIds: labelIds(act.labelIdsJson) }))
    const chapters = novel.chapters.map((item) => ({ ...item, labelIds: labelIds(item.labelIdsJson) }))
    const componentByKey = new Map<string, (typeof dtos)[number]>()
    for (const item of dtos) {
        if (item.category !== 'component') continue
        const key = normalizeKey(item.name)
        if (key && !componentByKey.has(key)) componentByKey.set(key, item)
    }
    const { included } = collectIncludedComponentPrompts({
        rootMessages: prompt.messages,
        resolveComponentByNameKey: (key) => componentByKey.get(key) ?? null,
    })
    const inputByKey = indexPromptInputs([
        ...prompt.inputs,
        ...included.flatMap((item) => item.prompt.inputs),
    ])
    const custom = new Map(Object.entries(params.inputs?.custom ?? {}).map(([name, value]) => [normalizeKey(name), value]))
    const checkbox = new Map(Object.entries(params.inputs?.checkbox ?? {}).map(([name, value]) => [normalizeKey(name), value]))
    const selected = new Map(Object.entries(params.inputs?.contentSelection ?? {}).map(([name, value]) => [normalizeKey(name), deduplicateContentSelections(value)]))
    for (const [values, type] of [[custom, 'custom'], [checkbox, 'checkbox'], [selected, 'content_selection']] as const) {
        for (const name of values.keys()) {
            if (inputByKey.get(name)?.type !== type) return { ok: false, detail: `Unknown or incorrectly typed prompt input: ${name}` }
        }
    }
    for (const [name, value] of custom) {
        const input = inputByKey.get(name)!
        if (input.type !== 'custom') continue
        const ids = value.dropdownOptionIds ?? []
        const text = value.text ?? ''
        const { dropdown, text: textConfig } = input.custom
        if (ids.length && !dropdown.enabled) return { ok: false, detail: `${input.name} does not allow dropdown selections.` }
        if (text && !textConfig.enabled) return { ok: false, detail: `${input.name} does not allow free text.` }
        if (!dropdown.allowMultiple && ids.length > 1) return { ok: false, detail: `${input.name} accepts one dropdown option.` }
        if (!dropdown.allowMultiple && ids.length && text) return { ok: false, detail: `${input.name} accepts either a dropdown option or free text, not both.` }
        if (new Set(ids).size !== ids.length) return { ok: false, detail: `${input.name} cannot select the same dropdown option twice.` }
        for (const id of ids) {
            if (!dropdown.options.some((option) => option.id === id)) return { ok: false, detail: `Unknown dropdown option ID in ${input.name}: ${id}` }
        }
    }
    for (const [name, refs] of selected) {
        const input = inputByKey.get(name)!
        if (input.type !== 'content_selection') continue
        if (!input.contentSelection.allowMultiple && refs.length > 1) return { ok: false, detail: `${input.name} accepts one selection.` }
        const options = input.contentSelection.options
        for (const ref of refs) {
            let valid = false
            switch (ref.kind) {
                case 'full_novel': valid = options.fullNovel.enabled; break
                case 'act': valid = options.act.enabled && acts.some((item) => item.number === ref.actNumber); break
                case 'chapter': valid = options.chapter.enabled && chapters.some((item) => item.id === ref.chapterId); break
                case 'act_outline': valid = options.outline.enabled && options.outline.act.enabled && outlineTextByActNumber.has(ref.actNumber); break
                case 'chapter_outline': valid = options.outline.enabled && options.outline.chapter.enabled && outlineTextByChapterId.has(ref.chapterId); break
                case 'snippet': valid = options.snippet.enabled && snippets.some((item) => item.id === ref.snippetId); break
                case 'label': valid = options.label.enabled && novel.labels.some((item) => item.id === ref.labelId); break
                case 'term_tag': valid = options.termTag.enabled && termEntries.some((item) => !item.archived && item.tags?.some((tag) => normalizeKey(tag) === normalizeKey(ref.tag))); break
                case 'term': {
                    const term = termsById.get(ref.termId)
                    const key = term && Object.hasOwn(options.term.allowedTypes, term.categoryId) ? term.categoryId as keyof typeof options.term.allowedTypes : 'others'
                    valid = options.term.enabled && Boolean(term && !term.archived) && options.term.allowedTypes[key]
                    break
                }
            }
            if (!valid) return { ok: false, detail: `Unavailable or disallowed selection in ${input.name}: ${JSON.stringify(ref)}` }
        }
    }
    const resolveTermValue = (termId: string) =>
        renderTermTemplateValue({
            entry: termsById.get(termId) ?? null,
            termsById,
            includeRelations: novel.termContextIncludesRelations,
            includeExperiences: novel.termContextIncludesExperiences,
            locale: novel.language,
            customCategories,
        }) || null

    const contentResolvers = createPromptContentResolvers({
        getInput: (name) => {
            const input = inputByKey.get(normalizeKey(name))
            if (input?.type !== 'content_selection') return null
            const value = normalizePromptInputValue(input, selected.get(normalizeKey(name)) ?? [])
            return { input, selections: value.kind === 'content_selection' ? value.selections : [] }
        },
        resources: {
            acts, chapters, chaptersById: new Map(chapters.map((item) => [item.id, item])),
            novelOutlineFull: outline.full, outlineTextByActNumber, outlineTextByChapterId,
        },
        termsById, snippets, resolveTermValue, locale: novel.language,
        currentChapterId: chapter.id,
        currentActNumber: chapter.actNumber,
    })
    const resolveInput = (name: string): PromptTemplateInputValue | null => {
        const key = normalizeKey(name)
        const input = inputByKey.get(key)
        if (!input) return null
        if (input.type === 'content_selection') return contentResolvers.resolveContentInput(name)
        if (input.type === 'checkbox') return { kind: 'checkbox', checked: checkbox.get(key) ?? input.checkbox.defaultChecked }
        const value = normalizePromptInputValue(input, custom.get(key))
        return { kind: 'text', value: value.kind === 'custom' ? renderPromptCustomInputValue(input, value) : '' }
    }
    const resolveInclude = (name: string): string | null => {
        const component = componentByKey.get(normalizeKey(name))
        return component?.messages?.[0]?.content ?? null
    }
    const referencedInputs = new Set([prompt, ...included.map((item) => item.prompt)]
        .flatMap((item) => extractStringArgCallsFromMessages(item.messages, 'input')).map(normalizeKey))
    const missingInputs = [...referencedInputs].flatMap((key) => {
        const input = inputByKey.get(key)
        return input?.required && isEmptyPromptTemplateInput(resolveInput(input.name)) ? [input.name] : []
    })

    const context: PromptTemplateRenderContext = {
        novelLanguage: novel.language ?? null,
        novelStorySoFar: outline.storysofar,
        novelFullSummary: outline.full,
        chapterTextBefore: textBefore,
        chapterTextAfter: textAfter,
        chapterOutline: chapterOutlineText,
        actOutline: actOutlineText,
        instruction: params.instruction,
    }
    const messages = prompt.messages ?? []
    const rendered = renderPromptTemplateMessages({
        texts: messages.map((message) => message.content ?? ''),
        context,
        resolvers: {
            resolveInput,
            resolveInclude,
            resolveTextTermIds: (text) => [...findMentionedTermIds(text, matcher)],
            applyTermPolicy: contentResolvers.applyTermPolicy,
            resolveTermValue,
        },
    })
    if (rendered.errors.length > 0) {
        return {
            ok: false,
            detail: [
                `Nothing was composed: the template of prompt "${prompt.name}" has ${rendered.errors.length === 1 ? 'an error' : `${rendered.errors.length} errors`}. Fix each issue below in the prompt (edit-prompts skill, apply_prompt_changes), then compose again.`,
                ...rendered.errors.map((issue) => `- ${describePromptIssueForAgent(prompt.name, issue)}`),
            ].join('\n'),
        }
    }

    const models = await describeBoundModels(params.ownerId, prompt.modelRefs)
    const markdown = continuationConversationMarkdown(messages.map((message, index) => ({ role: message.role, content: rendered.texts[index] })))

    return {
        ok: true,
        result: {
            markdown,
            promptName: prompt.name,
            models,
            missingInputs: [...new Set(missingInputs)],
            warnings: rendered.warnings.map((issue) => describePromptIssueForAgent(prompt.name, issue)),
        },
    }
}
