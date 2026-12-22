// How far the Story State ledger reaches into the book. The Agent reads it in index.md, at the top of the files of
// novel/story-state/ and in the first line of query_story_state; all of them count and say it from here.

export type StoryStateCoverage = {
    /** Chapters that have a summary, and how many of those have a source that still counts. */
    withSummary: number
    recorded: number
    /** Book-wide number of the last recorded chapter, and of the last chapter that has prose. */
    latestRecorded: number | null
    latestWritten: number | null
}

/** `chapters` in book order. `recorded`: a ledger source read from the chapter's summary still counts. */
export function storyStateCoverage(
    chapters: Array<{ number: number; wordCount: number; hasSummary: boolean; recorded: boolean }>,
): StoryStateCoverage {
    const withSummary = chapters.filter((chapter) => chapter.hasSummary)
    const recorded = withSummary.filter((chapter) => chapter.recorded)
    return {
        withSummary: withSummary.length,
        recorded: recorded.length,
        latestRecorded: recorded.at(-1)?.number ?? null,
        latestWritten: chapters.filter((chapter) => chapter.wordCount > 0).at(-1)?.number ?? null,
    }
}

const formatCount = (value: number) => value.toLocaleString('en-US')

/** One or two sentences. They name the chapter from which on the ledger says nothing, when the prose goes on after it. */
export function describeStoryStateCoverage(coverage: StoryStateCoverage, language: 'zh' | 'en') {
    const { withSummary, recorded, latestRecorded, latestWritten } = coverage
    const behind = latestRecorded !== null && latestWritten !== null && latestWritten > latestRecorded
    if (language === 'zh') {
        if (withSummary === 0) return '还没有哪一章有摘要。'
        if (recorded === 0) return `${formatCount(withSummary)} 章有摘要，都还没有记入。`
        const share = recorded === withSummary ? '都已记入' : `其中 ${formatCount(recorded)} 章已记入`
        const rest = behind ? `；正文已到第 ${latestWritten} 章，第 ${latestRecorded} 章之后的变化不在里面` : ''
        return `${formatCount(withSummary)} 章有摘要，${share}，最靠后的是第 ${latestRecorded} 章${rest}。`
    }
    if (withSummary === 0) return 'No chapter has a summary yet.'
    const summaries = `${formatCount(withSummary)} ${withSummary === 1 ? 'chapter has' : 'chapters have'} a summary`
    if (recorded === 0) return `${summaries}; none is recorded yet.`
    const share = recorded === withSummary
        ? withSummary === 1 ? 'it is recorded' : 'all are recorded'
        : `${formatCount(recorded)} of them ${recorded === 1 ? 'is' : 'are'} recorded`
    const rest = behind ? ` The prose has reached chapter ${latestWritten}; what changed after chapter ${latestRecorded} is not in the ledger.` : ''
    return `${summaries}; ${share}, the latest being chapter ${latestRecorded}.${rest}`
}
