import type { ContentSelectionTarget, ContentSelectionTreatAs, PromptContentSelectionInputDefinition } from '@/lib/prompt-inputs'
import { htmlToText } from '@/lib/html-to-text'

type TemplateChapter = {
    id: string
    title: string
    order: number
    actNumber: number
    summary: string | null
    content: string
    labelIds: string[]
}

type TemplateAct = {
    number: number
    title: string | null
    summary?: string | null
    labelIds: string[]
}

export type ContentSelectionTemplateResources = {
    acts: TemplateAct[]
    chapters: TemplateChapter[]
    chaptersById: Map<string, TemplateChapter>
    novelOutlineFull?: string | null
    /** Detail-outline (细纲) Markdown keyed by act number. */
    outlineTextByActNumber?: Map<number, string>
    /** Detail-outline (细纲) Markdown keyed by chapter id. */
    outlineTextByChapterId?: Map<string, string>
}

export type ContentSelectionTemplateListItem = {
    text: string
    value: string
}

export type ContentSelectionTemplateCollectionKind =
    | 'fullNovel'
    | 'act'
    | 'chapter'
    | 'actOutline'
    | 'chapterOutline'

function normalizeLocale(locale: string | null | undefined) {
    return locale?.trim().toLowerCase() ?? ''
}

function isEnglishLocale(locale: string | null | undefined) {
    return normalizeLocale(locale).startsWith('en')
}

function formatFullNovelLabel(locale: string | null | undefined) {
    return isEnglishLocale(locale) ? 'Full Novel' : '全书'
}

function formatActLabel(actNumber: number, title: string | null | undefined, locale: string | null | undefined) {
    const base = isEnglishLocale(locale) ? `Act ${actNumber}` : `第 ${actNumber} 卷`
    const trimmedTitle = title?.trim() ?? ''
    return trimmedTitle ? `${base}: ${trimmedTitle}` : base
}

function formatChapterLabel(chapterNumber: number, title: string | null | undefined, locale: string | null | undefined) {
    const base = isEnglishLocale(locale) ? `Chapter ${chapterNumber}` : `第 ${chapterNumber} 章`
    const trimmedTitle = title?.trim() ?? ''
    return trimmedTitle ? `${base}: ${trimmedTitle}` : base
}

function formatActOutlineLabel(actNumber: number, title: string | null | undefined, locale: string | null | undefined) {
    const base = formatActLabel(actNumber, title, locale)
    return isEnglishLocale(locale) ? `${base} Outline` : `${base} 细纲`
}

function formatChapterOutlineLabel(
    chapterNumber: number,
    title: string | null | undefined,
    locale: string | null | undefined
) {
    const base = chapterNumber > 0 ? formatChapterLabel(chapterNumber, title, locale) : (title?.trim() ?? '')
    if (!base) return isEnglishLocale(locale) ? 'Chapter Outline' : '章纲'
    return isEnglishLocale(locale) ? `${base} Outline` : `${base} 细纲`
}

function getSortedChapters(resources: ContentSelectionTemplateResources) {
    return [...resources.chapters].sort((left, right) => {
        if (left.actNumber !== right.actNumber) return left.actNumber - right.actNumber
        if (left.order !== right.order) return left.order - right.order
        return left.id.localeCompare(right.id)
    })
}

function normalizeText(value: string | null | undefined) {
    return typeof value === 'string' ? value.trim() : ''
}

function buildStructuredBlock(heading: string, body?: string | null) {
    const normalizedHeading = normalizeText(heading)
    const normalizedBody = normalizeText(body)
    if (!normalizedHeading) return normalizedBody
    if (!normalizedBody) return ''
    return `${normalizedHeading}\n${normalizedBody}`.trim()
}

function getChapterRenderValue(
    chapter: TemplateChapter | null,
    treatAs: ContentSelectionTreatAs,
    params: {
        chapterNumber: number
        locale?: string | null
    }
) {
    if (!chapter) return ''
    const chapterHeading = formatChapterLabel(params.chapterNumber, chapter.title, params.locale)
    const body = treatAs === 'summary'
        ? chapter.summary ?? ''
        : htmlToText(chapter.content ?? '', { paragraphSeparator: '\n' })
    return buildStructuredBlock(chapterHeading, body)
}

function getActRenderValue(
    act: TemplateAct | null,
    treatAs: ContentSelectionTreatAs,
    resources: ContentSelectionTemplateResources,
    params: {
        chapterNumberById: Map<string, number>
        locale?: string | null
    }
) {
    const actHeading = formatActLabel(act?.number ?? 0, act?.title ?? null, params.locale)

    if (treatAs === 'summary') {
        return buildStructuredBlock(actHeading, act?.summary ?? '')
    }

    const chapterSections = getSortedChapters(resources)
        .filter((chapter) => chapter.actNumber === act?.number)
        .map((chapter) =>
            getChapterRenderValue(chapter, treatAs, {
                chapterNumber: params.chapterNumberById.get(chapter.id) ?? 0,
                locale: params.locale,
            })
        )
        .filter(Boolean)
        .join('\n\n')
        .trim()

    return buildStructuredBlock(actHeading, chapterSections)
}

function getFullNovelRenderValue(
    treatAs: ContentSelectionTreatAs,
    resources: ContentSelectionTemplateResources,
    params: {
        chapterNumberById: Map<string, number>
        locale?: string | null
    }
) {
    if (treatAs === 'summary') {
        return normalizeText(resources.novelOutlineFull)
    }

    const actByNumber = new Map(resources.acts.map((act) => [act.number, act]))
    const actNumbers = [...new Set([...resources.acts.map((act) => act.number), ...resources.chapters.map((chapter) => chapter.actNumber)])].sort(
        (left, right) => left - right
    )

    return actNumbers
        .map((actNumber) =>
            getActRenderValue(actByNumber.get(actNumber) ?? { number: actNumber, title: null, labelIds: [] }, 'full_text', resources, {
                chapterNumberById: params.chapterNumberById,
                locale: params.locale,
            })
        )
        .filter(Boolean)
        .join('\n\n')
        .trim()
}

export function getContentSelectionTemplateItems(params: {
    kind: ContentSelectionTemplateCollectionKind
    input: PromptContentSelectionInputDefinition
    selections: ContentSelectionTarget[]
    resources: ContentSelectionTemplateResources
    locale?: string | null
}) {
    const sortedChapters = getSortedChapters(params.resources)
    const chapterNumberById = new Map(sortedChapters.map((chapter, index) => [chapter.id, index + 1]))
    const selectedLabelIds = new Set(
        params.selections.flatMap((selection) => selection.kind === 'label' ? [selection.labelId] : [])
    )
    if (params.kind === 'fullNovel') {
        const treatAs = params.input.contentSelection.options.fullNovel.treatAs
        return params.selections
            .filter((selection): selection is Extract<ContentSelectionTarget, { kind: 'full_novel' }> => selection.kind === 'full_novel')
            .map(() => ({
                text: formatFullNovelLabel(params.locale),
                value: getFullNovelRenderValue(treatAs, params.resources, {
                    chapterNumberById,
                    locale: params.locale,
                }),
            }))
            .filter((item) => item.text || item.value)
    }

    if (params.kind === 'act') {
        const actByNumber = new Map(params.resources.acts.map((act) => [act.number, act]))
        const selectedActs = new Map<number, ContentSelectionTreatAs>()
        for (const selection of params.selections) {
            if (selection.kind === 'act') {
                selectedActs.set(selection.actNumber, params.input.contentSelection.options.act.treatAs)
            }
        }
        for (const act of [...params.resources.acts].sort((left, right) => left.number - right.number)) {
            if (!selectedActs.has(act.number) && act.labelIds.some((id) => selectedLabelIds.has(id))) {
                selectedActs.set(act.number, params.input.contentSelection.options.label.actTreatAs)
            }
        }
        return [...selectedActs]
            .map(([actNumber, treatAs]) => ({
                text: formatActLabel(actNumber, actByNumber.get(actNumber)?.title ?? null, params.locale),
                value: getActRenderValue(
                    actByNumber.get(actNumber) ?? { number: actNumber, title: null, labelIds: [] },
                    treatAs,
                    params.resources,
                    {
                        chapterNumberById,
                        locale: params.locale,
                    }
                ),
            }))
            .filter((item) => item.text || item.value)
    }

    if (params.kind === 'chapter') {
        const selectedChapters = new Map<string, ContentSelectionTreatAs>()
        for (const selection of params.selections) {
            if (selection.kind === 'chapter' && !selectedChapters.has(selection.chapterId)) {
                selectedChapters.set(selection.chapterId, params.input.contentSelection.options.chapter.treatAs)
            }
        }
        for (const chapter of sortedChapters) {
            if (!selectedChapters.has(chapter.id) && chapter.labelIds.some((id) => selectedLabelIds.has(id))) {
                selectedChapters.set(chapter.id, params.input.contentSelection.options.label.chapterTreatAs)
            }
        }
        return [...selectedChapters]
            .map(([chapterId, treatAs]) => {
                const chapter = params.resources.chaptersById.get(chapterId) ?? null
                const chapterNumber = chapterNumberById.get(chapterId) ?? 0
                return {
                    text: chapterNumber > 0 ? formatChapterLabel(chapterNumber, chapter?.title ?? null, params.locale) : (chapter?.title?.trim() ?? ''),
                    value: getChapterRenderValue(chapter, treatAs, {
                        chapterNumber,
                        locale: params.locale,
                    }),
                }
            })
            .filter((item) => item.text || item.value)
    }

    if (params.kind === 'actOutline') {
        const actByNumber = new Map(params.resources.acts.map((act) => [act.number, act]))
        const outlineTextByActNumber = params.resources.outlineTextByActNumber ?? new Map<number, string>()
        return params.selections
            .filter((selection): selection is Extract<ContentSelectionTarget, { kind: 'act_outline' }> => selection.kind === 'act_outline')
            .map((selection) => {
                const text = formatActOutlineLabel(selection.actNumber, actByNumber.get(selection.actNumber)?.title ?? null, params.locale)
                return { text, value: buildStructuredBlock(text, outlineTextByActNumber.get(selection.actNumber)) }
            })
            .filter((item) => item.value)
    }

    const outlineTextByChapterId = params.resources.outlineTextByChapterId ?? new Map<string, string>()
    return params.selections
        .filter(
            (selection): selection is Extract<ContentSelectionTarget, { kind: 'chapter_outline' }> =>
                selection.kind === 'chapter_outline'
        )
        .map((selection) => {
            const chapter = params.resources.chaptersById.get(selection.chapterId) ?? null
            const text = formatChapterOutlineLabel(chapterNumberById.get(selection.chapterId) ?? 0, chapter?.title ?? null, params.locale)
            return { text, value: buildStructuredBlock(text, outlineTextByChapterId.get(selection.chapterId)) }
        })
        .filter((item) => item.value)
}
