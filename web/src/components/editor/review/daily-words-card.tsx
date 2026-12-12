'use client'

import { useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { ChartSpline, Table2, TrendingUp } from 'lucide-react'
import type { NovelWritingDay } from '@/lib/api'
import { DailyWordChart } from '@/components/editor/daily-word-chart'
import { REVIEW_REMOVED, dateKeyToUtc } from '@/components/editor/review/chart-utils'
import { shiftDateKey } from '@/components/editor/review/review-data'
import { REVIEW_ACCENT, ReviewCard, ReviewEmpty, Segmented, formatSigned } from '@/components/editor/review/review-ui'
import { cn } from '@/lib/utils'

type DailyView = 'chart' | 'table'
type DailyRange = 30 | 90 | 'all'

const VIEW_STORAGE_KEY = 'review_daily_view'
/** "All" never spans less than a week, so a short history does not turn into a few giant bars. */
const MIN_ALL_DAYS = 7

function readStoredView(): DailyView {
    if (typeof window === 'undefined') return 'chart'
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'table' ? 'table' : 'chart'
}

export function DailyWordsCard({
    days,
    todayDateKey,
    className,
}: {
    days: NovelWritingDay[]
    todayDateKey: string
    className?: string
}) {
    const t = useTranslations('editor.reviewDashboard')
    const [view, setView] = useState<DailyView>(readStoredView)
    const [range, setRange] = useState<DailyRange>(30)

    // The range is calendar time ending today, not a count of records.
    const fromKey = useMemo(() => {
        if (range !== 'all') return shiftDateKey(todayDateKey, -(range - 1))
        const earliest = days.reduce((min, day) => (day.dateKey < min ? day.dateKey : min), todayDateKey)
        const weekAgo = shiftDateKey(todayDateKey, -(MIN_ALL_DAYS - 1))
        return earliest < weekAgo ? earliest : weekAgo
    }, [days, range, todayDateKey])

    const chooseView = (next: DailyView) => {
        setView(next)
        window.localStorage.setItem(VIEW_STORAGE_KEY, next)
    }

    const summaryLabel = range === 'all' ? t('daily.sinceStart') : t('daily.lastDays', { count: range })

    return (
        <ReviewCard
            icon={<TrendingUp />}
            title={t('dailyTitle')}
            hint={t('daily.hint')}
            className={className}
            bodyClassName="flex flex-col"
            actions={days.length > 0 ? (
                <>
                    <Segmented<DailyView>
                        value={view}
                        onChange={chooseView}
                        ariaLabel={t('daily.viewLabel')}
                        options={[
                            { value: 'chart', label: <ChartSpline />, title: t('chartView') },
                            { value: 'table', label: <Table2 />, title: t('tableView') },
                        ]}
                    />
                    <Segmented<DailyRange>
                        value={range}
                        onChange={setRange}
                        ariaLabel={t('daily.rangeLabel')}
                        options={[
                            { value: 30, label: t('days', { count: 30 }) },
                            { value: 90, label: t('days', { count: 90 }) },
                            { value: 'all', label: t('all') },
                        ]}
                    />
                </>
            ) : null}
        >
            {days.length === 0 ? (
                <ReviewEmpty className="flex-1">{t('dailyEmpty')}</ReviewEmpty>
            ) : view === 'chart' ? (
                <DailyWordChart days={days} fromKey={fromKey} toKey={todayDateKey} summaryLabel={summaryLabel} className="min-h-[180px] flex-1" />
            ) : (
                <DailyTable days={days} fromKey={fromKey} toKey={todayDateKey} />
            )}
        </ReviewCard>
    )
}

/** Recorded days in the window, newest first, each with a small bar for its size next to the figure. */
function DailyTable({ days, fromKey, toKey }: { days: NovelWritingDay[]; fromKey: string; toKey: string }) {
    const t = useTranslations('editor.reviewDashboard')
    const locale = useLocale()
    const weekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }), [locale])
    const rows = useMemo(
        () => days
            .filter((day) => day.dateKey >= fromKey && day.dateKey <= toKey)
            .sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0)),
        [days, fromKey, toKey]
    )
    const maxAbs = Math.max(1, ...rows.map((day) => Math.abs(day.netWordCount)))

    return (
        <div className="onw-editor-scrollbar min-h-[160px] flex-1 overflow-y-auto rounded-xl border">
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)] gap-3 border-b bg-card px-3.5 py-2 text-[11px] font-medium text-muted-foreground">
                <span>{t('date')}</span>
                <span className="text-right">{t('dailyChange')}</span>
                <span className="text-right">{t('endingTotal')}</span>
            </div>
            {rows.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">{t('daily.noneInRange')}</div>
            ) : rows.map((day) => (
                <div
                    key={day.dateKey}
                    className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-b border-border/60 px-3.5 py-[7px] text-[13px] last:border-b-0 hover:bg-muted/50"
                >
                    <span className="truncate tabular-nums">
                        {day.dateKey}
                        <span className="ml-1.5 text-[11px] text-muted-foreground">{weekday.format(dateKeyToUtc(day.dateKey))}</span>
                    </span>
                    <span className="flex items-center justify-end gap-2">
                        <span className="flex h-1.5 w-10 shrink-0 justify-end" aria-hidden="true">
                            {day.netWordCount !== 0 ? (
                                <span
                                    className="h-full rounded-full"
                                    style={{
                                        width: `${Math.max(8, (Math.abs(day.netWordCount) / maxAbs) * 100)}%`,
                                        backgroundColor: day.netWordCount > 0 ? REVIEW_ACCENT : REVIEW_REMOVED,
                                    }}
                                />
                            ) : null}
                        </span>
                        <span className={cn('font-medium tabular-nums', day.netWordCount === 0 && 'text-muted-foreground')}>
                            {formatSigned(day.netWordCount)}
                        </span>
                    </span>
                    <span className="text-right tabular-nums text-foreground/80">{day.endingWordCount.toLocaleString()}</span>
                </div>
            ))}
        </div>
    )
}
