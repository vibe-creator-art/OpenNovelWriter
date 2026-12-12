export type NovelOutlineAct = {
    number: number
    title?: string | null
    summary?: string | null
}

export type NovelOutlineChapter = {
    id: string
    title?: string | null
    actNumber: number
    order: number
    summary?: string | null
}

export type NovelOutlineTexts = {
    full: string
    storysofar: string
}

type NovelOutlinePosition = {
    chapterIndex: number
    actNumber: number
}

function normalizeText(value: string | null | undefined) {
    return typeof value === 'string' ? value.trim() : ''
}

function isChineseLanguage(language: string | null | undefined) {
    return normalizeText(language).toLowerCase().startsWith('zh')
}

function formatActHeading(actNumber: number, title: string | null | undefined, language?: string | null) {
    const trimmedTitle = normalizeText(title)
    if (isChineseLanguage(language)) {
        return trimmedTitle ? `第 ${actNumber} 卷：${trimmedTitle}` : `第 ${actNumber} 卷`
    }
    return trimmedTitle ? `Act ${actNumber}: ${trimmedTitle}` : `Act ${actNumber}`
}

function formatChapterHeading(chapterNumber: number, chapterTitle: string | null | undefined, language?: string | null) {
    const trimmedTitle = normalizeText(chapterTitle)
    if (isChineseLanguage(language)) {
        return trimmedTitle ? `第 ${chapterNumber} 章 ${trimmedTitle}` : `第 ${chapterNumber} 章`
    }
    return trimmedTitle ? `Chapter ${chapterNumber} ${trimmedTitle}` : `Chapter ${chapterNumber}`
}

function resolveCurrentPosition(chapters: NovelOutlineChapter[], currentChapterId: string | null | undefined) {
    const chapterId = normalizeText(currentChapterId)
    if (!chapterId) return null
    const chapterIndex = chapters.findIndex((chapter) => chapter.id === chapterId)
    if (chapterIndex < 0) return null
    return { chapterIndex, actNumber: chapters[chapterIndex].actNumber } satisfies NovelOutlinePosition
}

function shouldIncludeActStorySoFar(actNumber: number, currentPosition: NovelOutlinePosition | null) {
    if (!currentPosition) return true
    return actNumber < currentPosition.actNumber
}

function buildOutlineBlock(heading: string, summary?: string | null) {
    const normalizedHeading = normalizeText(heading)
    const normalizedSummary = normalizeText(summary)
    if (!normalizedHeading) return ''
    if (!normalizedSummary) return normalizedHeading
    return `${normalizedHeading}\n${normalizedSummary}`
}

export function buildNovelOutlineTexts(params: {
    acts?: NovelOutlineAct[] | null
    chapters?: NovelOutlineChapter[] | null
    /** Where the story so far ends: it holds the chapters before this one. */
    currentChapterId?: string | null
    language?: string | null
    // When an act (volume) has a non-empty summary, drop its chapter summaries from that act so
    // the volume summary stands in for them. Acts without a summary still list their chapters.
    // Defaults to on. Only collapses where the act summary is actually rendered, so the current
    // act in `storysofar` (whose summary is withheld) keeps its per-chapter progress.
    collapseChaptersWhenActSummary?: boolean
}): NovelOutlineTexts {
    const collapseChaptersWhenActSummary = params.collapseChaptersWhenActSummary ?? true
    const sortedChapters = [...(params.chapters ?? [])].sort((left, right) => {
        if (left.actNumber !== right.actNumber) return left.actNumber - right.actNumber
        if (left.order !== right.order) return left.order - right.order
        return left.id.localeCompare(right.id)
    })

    const actByNumber = new Map<number, NovelOutlineAct>()
    for (const act of params.acts ?? []) {
        if (!Number.isInteger(act.number) || act.number <= 0) continue
        actByNumber.set(act.number, act)
    }

    const currentPosition = resolveCurrentPosition(sortedChapters, params.currentChapterId)

    const actNumbers = [...new Set([...actByNumber.keys(), ...sortedChapters.map((chapter) => chapter.actNumber)])].sort((a, b) => a - b)
    const fullSections: string[] = []
    const storySoFarSections: string[] = []

    for (const actNumber of actNumbers) {
        const act = actByNumber.get(actNumber) ?? null
        const actSummary = normalizeText(act?.summary)
        const actHeading = formatActHeading(actNumber, act?.title, params.language)

        const actSummaryInStorySoFar = shouldIncludeActStorySoFar(actNumber, currentPosition) ? actSummary : ''

        const fullBlocks = [buildOutlineBlock(actHeading, actSummary)]
        const storySoFarBlocks = [buildOutlineBlock(actHeading, actSummaryInStorySoFar || null)]

        const collapseFullChapters = collapseChaptersWhenActSummary && actSummary.length > 0
        const collapseStorySoFarChapters = collapseChaptersWhenActSummary && actSummaryInStorySoFar.length > 0

        sortedChapters.forEach((chapter, chapterIndex) => {
            if (chapter.actNumber !== actNumber) return
            const chapterSummary = normalizeText(chapter.summary)
            if (!chapterSummary) return

            const chapterHeading = formatChapterHeading(chapterIndex + 1, chapter.title, params.language)
            if (!collapseFullChapters) {
                fullBlocks.push(buildOutlineBlock(chapterHeading, chapterSummary))
            }
            if (!collapseStorySoFarChapters && (!currentPosition || chapterIndex < currentPosition.chapterIndex)) {
                storySoFarBlocks.push(buildOutlineBlock(chapterHeading, chapterSummary))
            }
        })

        const fullSection = fullBlocks.filter(Boolean).join('\n\n').trim()
        if (fullSection !== actHeading) {
            fullSections.push(fullSection)
        }

        const storySoFarSection = storySoFarBlocks.filter(Boolean).join('\n\n').trim()
        if (storySoFarSection !== actHeading) {
            storySoFarSections.push(storySoFarSection)
        }
    }

    return {
        full: fullSections.join('\n\n').trim(),
        storysofar: storySoFarSections.join('\n\n').trim(),
    }
}
