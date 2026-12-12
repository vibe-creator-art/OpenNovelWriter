/**
 * Agent usage per novel and day, for the novel's review page: every tool call a session finishes, and
 * every model request it sends with the tokens the provider reported. Days are the server's local
 * dates, the same as the writing days, so both line up on one chart.
 *
 * Each count is a single upsert that Prisma sends to SQLite as `INSERT … ON CONFLICT DO UPDATE SET
 * calls = calls + 1`, so the addition happens inside the database and parallel tool calls cannot
 * overwrite each other's counts.
 */
import type { Usage } from '@earendil-works/pi-ai'
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'

import { getPrismaClient } from '@/lib/db'
import { getLocalDateKey } from '@/lib/server/manuscript-word-count'

export type RequestTokens = {
    /** Input the provider did not read from its cache. */
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    outputTokens: number
}

/**
 * The tokens of one model request, or null when it reported no usage at all: a request that failed
 * before the model answered reports zeros, and is not counted as a request either.
 */
export function requestTokens(usage: Usage | null | undefined): RequestTokens | null {
    if (!usage) return null
    const tokens = {
        inputTokens: tokenCount(usage.input),
        cacheReadTokens: tokenCount(usage.cacheRead),
        cacheWriteTokens: tokenCount(usage.cacheWrite),
        outputTokens: tokenCount(usage.output),
    }
    // The same test as the context window's: a provider that reports only a total still answered.
    const reported = tokenCount(usage.totalTokens) || tokens.inputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens + tokens.outputTokens
    return reported > 0 ? tokens : null
}

/** Provider numbers go into integer columns; anything else would fail the whole write. */
function tokenCount(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0
}

function usageDb() {
    return getPrismaClient({ ensureModel: 'agentToolUsageDay' })
}

/** One more call of `toolName` in this novel today. Never throws: a lost count must not fail the tool call. */
export async function recordToolCall(novelId: string, toolName: string, isError: boolean) {
    try {
        const dateKey = getLocalDateKey()
        const errors = isError ? 1 : 0
        await usageDb().agentToolUsageDay.upsert({
            where: { novelId_dateKey_toolName: { novelId, dateKey, toolName } },
            create: { novelId, dateKey, toolName, calls: 1, errors },
            update: { calls: { increment: 1 }, errors: { increment: errors } },
            select: { id: true },
        })
    } catch (error) {
        console.error('Recording Agent tool usage failed:', error)
    }
}

/** One more request to `modelId` in this novel today, with its tokens. Never throws, like recordToolCall. */
export async function recordModelRequest(novelId: string, modelId: string, usage: Usage | null | undefined) {
    const tokens = requestTokens(usage)
    if (!tokens) return
    try {
        const dateKey = getLocalDateKey()
        await usageDb().agentModelUsageDay.upsert({
            where: { novelId_dateKey_modelId: { novelId, dateKey, modelId } },
            create: { novelId, dateKey, modelId, requests: 1, ...tokens },
            update: {
                requests: { increment: 1 },
                inputTokens: { increment: tokens.inputTokens },
                cacheReadTokens: { increment: tokens.cacheReadTokens },
                cacheWriteTokens: { increment: tokens.cacheWriteTokens },
                outputTokens: { increment: tokens.outputTokens },
            },
            select: { id: true },
        })
    } catch (error) {
        console.error('Recording Agent model usage failed:', error)
    }
}

/**
 * Counts what one session does for its novel. Pi awaits extension handlers before it goes on, so the
 * writes are started and left to finish on their own: counting never holds up a tool call or a turn.
 */
export function createUsageDaysExtension(novelId: string): ExtensionFactory {
    return (pi) => {
        // Every tool the session runs: Pi's own, ONW's, and extension tools alike.
        pi.on('tool_execution_end', (event) => {
            void recordToolCall(novelId, event.toolName, event.isError)
        })
        // The agent loop ends every request it sends with one assistant message, failed and stopped
        // ones included; `model` is the model the request asked for.
        pi.on('message_end', (event) => {
            const message = event.message
            if (message.role === 'assistant') void recordModelRequest(novelId, message.model, message.usage)
        })
        // A compaction summary is a request of its own that no assistant message stands for. ONW's
        // summarizer (compaction.ts) sends it to the session's current model.
        pi.on('session_compact', (event, ctx) => {
            if (ctx.model) void recordModelRequest(novelId, ctx.model.id, event.compactionEntry.usage)
        })
    }
}
