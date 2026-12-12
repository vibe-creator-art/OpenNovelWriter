'use client'

import { useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { BookText, Bot, CalendarDays, CalendarRange, Flame, TrendingUp } from 'lucide-react'
import { actApi, novelReviewApi, type Act, type Chapter, type NovelReviewData } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useStoredTermEntries } from '@/components/editor/terms/use-stored-term-entries'
import { AgentTokenUsage } from '@/components/editor/review/agent-token-usage'
import { AgentToolUsage } from '@/components/editor/review/agent-tool-usage'
import { ChapterLengthChart } from '@/components/editor/review/chapter-length-chart'
import { DailyWordsCard } from '@/components/editor/review/daily-words-card'
import { ManuscriptCheck } from '@/components/editor/review/manuscript-check'
import { RelationshipGraphCard } from '@/components/editor/review/relationship-graph-card'
import {
    buildMentionMatrix,
    buildTimeline,
    recentWindow,
    shiftDateKey,
    writingStreaks,
} from '@/components/editor/review/review-data'
import { ReviewSection, Segmented, formatSigned, signedTone } from '@/components/editor/review/review-ui'
import { StatBars, StatSparkline, StatTile } from '@/components/editor/review/stat-strip'
import { TermHeatmapCard } from '@/components/editor/review/term-heatmap-card'
import { TermTable } from '@/components/editor/review/term-table'
import { WritingCalendar } from '@/components/editor/review/writing-calendar'

type AgentRange = 30 | 90 | 'all'

/** What the tiles at the top draw: the last days' changes and how the total moved over them. */
function recentSeries(days: NovelReviewData['days'], todayDateKey: string, totalWordCount: number) {
    const netByDay = new Map(days.map((day) => [day.dateKey, day.netWordCount] as const))
    const nets: number[] = []
    for (let offset = 29; offset >= 0; offset -= 1) nets.push(netByDay.get(shiftDateKey(todayDateKey, -offset)) ?? 0)
    // Walk back from today's total, so the line is right even for days without a record.
    const totals = new Array<number>(nets.length)
    let total = totalWordCount
    for (let index = nets.length - 1; index >= 0; index -= 1) {
        totals[index] = total
        total -= nets[index]
    }
    return { month: nets, week: nets.slice(-7), totals }
}

/** The novel's acts: those stored, with or without chapters, and those its chapters are in. */
export function countManuscriptActs(acts: Pick<Act, 'number'>[], chapters: Pick<Chapter, 'actNumber'>[]) {
    return new Set([...acts.map((act) => act.number), ...chapters.map((chapter) => chapter.actNumber)]).size
}

export function MiddlePanelReview({
    novelId,
    chapters,
    onNavigateToChapter,
}: {
    novelId: string
    chapters: Chapter[]
    onNavigateToChapter: (chapterId: string) => void
}) {
    const t = useTranslations('editor.reviewDashboard')
    const entries = useStoredTermEntries(novelId)
    const [reviewData, setReviewData] = useState<NovelReviewData | null>(null)
    const [acts, setActs] = useState<Act[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    // One term at a time is highlighted in the graph, the table and the heat map together.
    const [focusedTermId, setFocusedTermId] = useState<string | null>(null)
    const [agentRange, setAgentRange] = useState<AgentRange>(30)

    useEffect(() => {
        let canceled = false
        Promise.all([novelReviewApi.get(novelId), actApi.list(novelId)])
            .then(([data, storedActs]) => {
                if (canceled) return
                setReviewData(data)
                setActs(storedActs)
            })
            .catch((reason) => {
                if (!canceled) setError(reason instanceof Error ? reason.message : t('loadError'))
            })
            .finally(() => {
                if (!canceled) setLoading(false)
            })
        return () => { canceled = true }
    }, [novelId, t])

    const timeline = useMemo(() => buildTimeline(chapters), [chapters])
    const actCount = useMemo(() => countManuscriptActs(acts, chapters), [acts, chapters])
    const activeEntries = useMemo(() => entries.filter((entry) => !entry.archived && entry.title.trim()), [entries])
    const mentionMatrix = useMemo(() => buildMentionMatrix(activeEntries, timeline), [activeEntries, timeline])
    // Without relations there is no graph to give the room to; the row shrinks to the table's needs.
    const hasRelations = useMemo(() => {
        const ids = new Set(activeEntries.map((entry) => entry.id))
        return activeEntries.some((entry) => (entry.relations ?? []).some((relation) => ids.has(relation.otherId)))
    }, [activeEntries])
    const rankedEntries = useMemo(() => activeEntries.slice().sort((a, b) =>
        (mentionMatrix.totalByTermId.get(b.id) ?? 0) - (mentionMatrix.totalByTermId.get(a.id) ?? 0)
        || a.title.localeCompare(b.title)
    ), [activeEntries, mentionMatrix.totalByTermId])

    const summary = useMemo(() => {
        if (!reviewData) return null
        const { days, todayDateKey, totalWordCount, agent } = reviewData
        const monthStart = shiftDateKey(todayDateKey, -29)
        let agentCalls = 0
        let agentErrors = 0
        for (const day of agent.toolDays) {
            if (day.dateKey < monthStart) continue
            agentCalls += day.calls
            agentErrors += day.errors
        }
        return {
            week: recentWindow(days, todayDateKey, 7),
            month: recentWindow(days, todayDateKey, 30),
            streaks: writingStreaks(days, todayDateKey),
            series: recentSeries(days, todayDateKey, totalWordCount),
            agentCalls,
            agentErrors,
        }
    }, [reviewData])

    const agentWindow = useMemo(() => {
        if (!reviewData) return null
        const fromDateKey = agentRange === 'all' ? null : shiftDateKey(reviewData.todayDateKey, -(agentRange - 1))
        const inWindow = (dateKey: string) => fromDateKey === null || dateKey >= fromDateKey
        return {
            fromDateKey,
            toolDays: reviewData.agent.toolDays.filter((day) => inWindow(day.dateKey)),
            modelDays: reviewData.agent.modelDays.filter((day) => inWindow(day.dateKey)),
        }
    }, [agentRange, reviewData])

    if (loading) return <div className="flex min-h-[500px] items-center justify-center text-sm text-muted-foreground">{t('loading')}</div>
    if (error || !reviewData || !summary || !agentWindow) return <div className="flex min-h-[500px] items-center justify-center text-sm text-destructive">{error || t('loadError')}</div>

    // The room under the last cards lets them scroll clear of the pet in the corner.
    return (
        <div className="min-h-full bg-muted/20 px-5 pb-48 pt-6 sm:px-8">
            <div className="mx-auto max-w-[1880px] space-y-7">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
                    <StatTile
                        hero
                        icon={<BookText />}
                        label={t('totalWordCount')}
                        value={reviewData.totalWordCount}
                        detail={t('manuscriptSize', { acts: actCount, chapters: chapters.length })}
                        figure={<StatSparkline values={summary.series.totals} />}
                    />
                    <StatTile
                        icon={<CalendarDays />}
                        label={t('today')}
                        value={reviewData.todayWordCount}
                        format={formatSigned}
                        valueClassName={signedTone(reviewData.todayWordCount)}
                        detail={reviewData.todayDateKey}
                    />
                    <StatTile
                        icon={<CalendarRange />}
                        label={t('last7Days')}
                        value={summary.week.net}
                        format={formatSigned}
                        valueClassName={signedTone(summary.week.net)}
                        detail={t('activeDays', { count: summary.week.activeDays })}
                        figure={<StatBars values={summary.series.week} className="w-14" />}
                    />
                    <StatTile
                        icon={<TrendingUp />}
                        label={t('last30Days')}
                        value={summary.month.net}
                        format={formatSigned}
                        valueClassName={signedTone(summary.month.net)}
                        detail={t('activeDays', { count: summary.month.activeDays })}
                        figure={<StatBars values={summary.series.month} />}
                    />
                    <StatTile
                        icon={<Flame />}
                        label={t('streak')}
                        value={summary.streaks.current}
                        unit={t('dayUnit')}
                        detail={t('streakLongest', { count: summary.streaks.longest })}
                    />
                    <StatTile
                        icon={<Bot />}
                        label={t('agentCalls')}
                        value={summary.agentCalls}
                        detail={t('agentCallsDetail', { errors: summary.agentErrors })}
                    />
                </div>

                <ReviewSection title={t('sectionWriting')}>
                    <DailyWordsCard days={reviewData.days} todayDateKey={reviewData.todayDateKey} className="h-[340px] xl:col-span-7" />
                    <WritingCalendar days={reviewData.days} todayDateKey={reviewData.todayDateKey} className="h-[340px] xl:col-span-5" />
                </ReviewSection>

                <ReviewSection title={t('sectionManuscript')}>
                    <ChapterLengthChart chapters={chapters} onNavigateToChapter={onNavigateToChapter} className="h-[300px] xl:col-span-8" />
                    <ManuscriptCheck chapters={chapters} onNavigateToChapter={onNavigateToChapter} className="h-[300px] xl:col-span-4" />
                </ReviewSection>

                <ReviewSection title={t('sectionCast')}>
                    <RelationshipGraphCard
                        entries={activeEntries}
                        mentionTotals={mentionMatrix.totalByTermId}
                        novelId={novelId}
                        focusedTermId={focusedTermId}
                        onFocusTerm={setFocusedTermId}
                        className={cn(hasRelations ? 'h-[580px]' : 'h-[300px] 2xl:h-[380px]', 'xl:col-span-12 2xl:col-span-7')}
                    />
                    <TermTable
                        novelId={novelId}
                        entries={activeEntries}
                        timeline={timeline}
                        mentionMatrix={mentionMatrix}
                        focusedTermId={focusedTermId}
                        onFocusTerm={setFocusedTermId}
                        onNavigateToChapter={onNavigateToChapter}
                        className={cn('h-[460px] xl:col-span-12 2xl:col-span-5', hasRelations ? '2xl:h-[580px]' : '2xl:h-[380px]')}
                    />
                    <TermHeatmapCard
                        novelId={novelId}
                        entries={activeEntries}
                        rankedEntries={rankedEntries}
                        timeline={timeline}
                        mentionMatrix={mentionMatrix}
                        focusedTermId={focusedTermId}
                        onFocusTerm={setFocusedTermId}
                        onNavigateToChapter={onNavigateToChapter}
                        className="xl:col-span-12"
                    />
                </ReviewSection>

                <ReviewSection
                    title={t('sectionAgent')}
                    actions={(
                        <Segmented<AgentRange>
                            ariaLabel={t('agentRange')}
                            value={agentRange}
                            onChange={setAgentRange}
                            options={[
                                { value: 30, label: t('days', { count: 30 }) },
                                { value: 90, label: t('days', { count: 90 }) },
                                { value: 'all', label: t('all') },
                            ]}
                        />
                    )}
                >
                    <AgentToolUsage toolDays={agentWindow.toolDays} fromDateKey={agentWindow.fromDateKey} toDateKey={reviewData.todayDateKey} className="h-[380px] xl:col-span-5" />
                    <AgentTokenUsage modelDays={agentWindow.modelDays} fromDateKey={agentWindow.fromDateKey} toDateKey={reviewData.todayDateKey} className="h-[380px] xl:col-span-7" />
                </ReviewSection>
            </div>
        </div>
    )
}
