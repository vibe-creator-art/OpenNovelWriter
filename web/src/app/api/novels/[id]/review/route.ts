import { NextRequest, NextResponse } from 'next/server'
import type { NovelReviewData } from '@/lib/api'
import { getPrismaClient } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { calculateManuscriptWordCount, getLocalDateKey } from '@/lib/server/manuscript-word-count'

interface RouteParams {
    params: Promise<{ id: string }>
}

const prisma = getPrismaClient({ ensureModel: 'agentModelUsageDay' })

export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const user = await getCurrentUser(request)
        if (!user) return NextResponse.json({ detail: 'Not authenticated' }, { status: 401 })

        const { id: novelId } = await params
        const novel = await prisma.novel.findFirst({
            where: { id: novelId, ownerId: user.userId },
            select: {
                id: true,
                chapters: {
                    select: { id: true, content: true, wordCount: true },
                },
            },
        })
        if (!novel) return NextResponse.json({ detail: 'Novel not found' }, { status: 404 })

        // Establish a clean baseline for manuscripts created before daily tracking existed.
        // This recalculation never creates writing-day rows, so old work is not counted as today's writing.
        const chapterUpdates: Array<{ id: string; wordCount: number }> = []
        let totalWordCount = 0
        for (const chapter of novel.chapters) {
            const wordCount = calculateManuscriptWordCount(chapter.content)
            totalWordCount += wordCount
            if (wordCount !== chapter.wordCount) chapterUpdates.push({ id: chapter.id, wordCount })
        }

        if (chapterUpdates.length > 0) {
            await prisma.$transaction(
                chapterUpdates.map((item) => prisma.chapter.update({ where: { id: item.id }, data: { wordCount: item.wordCount } }))
            )
        }

        const days = await prisma.novelWritingDay.findMany({
            where: { novelId },
            orderBy: { dateKey: 'desc' },
            select: { dateKey: true, netWordCount: true, endingWordCount: true },
        })
        const todayDateKey = getLocalDateKey()
        const today = days.find((day) => day.dateKey === todayDateKey)

        const [toolDays, modelDays] = await Promise.all([
            prisma.agentToolUsageDay.findMany({
                where: { novelId },
                orderBy: [{ dateKey: 'asc' }, { toolName: 'asc' }],
                select: { dateKey: true, toolName: true, calls: true, errors: true },
            }),
            prisma.agentModelUsageDay.findMany({
                where: { novelId },
                orderBy: [{ dateKey: 'asc' }, { modelId: 'asc' }],
                select: {
                    dateKey: true,
                    modelId: true,
                    requests: true,
                    inputTokens: true,
                    cacheReadTokens: true,
                    cacheWriteTokens: true,
                    outputTokens: true,
                },
            }),
        ])

        return NextResponse.json({
            totalWordCount,
            todayWordCount: today?.netWordCount ?? 0,
            todayDateKey,
            days,
            agent: { toolDays, modelDays },
        } satisfies NovelReviewData)
    } catch (error) {
        console.error('Get novel review data error:', error)
        return NextResponse.json({ detail: 'Internal server error' }, { status: 500 })
    }
}
