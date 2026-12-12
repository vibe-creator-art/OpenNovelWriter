import type { AgentRateLimits } from '@/lib/api'

type AgentRateLimitSummaryKey = 'quotaWindow' | 'creditsUnlimited' | 'creditsBalance'

type AgentRateLimitTranslator = (
    key: AgentRateLimitSummaryKey,
    values?: Record<string, string | number>
) => string

function formatAgentQuotaWindowLabel(minutes: number) {
    if (minutes % (24 * 60) === 0) {
        return `${minutes / (24 * 60)}d`
    }
    if (minutes % 60 === 0) {
        return `${minutes / 60}h`
    }
    return `${minutes}m`
}

/** ChatGPT reports credits as a decimal string with many places; show at most two. */
function formatAgentCredits(balance: string) {
    const value = Number(balance)
    return Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : balance
}

function isZeroAgentBalance(balance: string) {
    return Number(balance) === 0
}

export function hasMeaningfulAgentRateLimits(rateLimits: AgentRateLimits | null) {
    if (!rateLimits) return false
    if (rateLimits.primary?.windowDurationMins) return true
    if (rateLimits.secondary?.windowDurationMins) return true
    if (rateLimits.credits?.unlimited) return true
    if (rateLimits.credits?.balance && !isZeroAgentBalance(rateLimits.credits.balance)) return true
    return false
}

export function getAgentRateLimitSummary(
    rateLimits: AgentRateLimits | null,
    t: AgentRateLimitTranslator
) {
    if (!rateLimits) return []

    const lines: string[] = []

    for (const windowValue of [rateLimits.primary, rateLimits.secondary]) {
        if (!windowValue?.windowDurationMins) continue
        lines.push(
            t('quotaWindow', {
                window: formatAgentQuotaWindowLabel(windowValue.windowDurationMins),
                remaining: 100 - windowValue.usedPercent,
            })
        )
    }

    if (rateLimits.credits?.unlimited) {
        lines.push(t('creditsUnlimited'))
    } else if (rateLimits.credits?.balance && !isZeroAgentBalance(rateLimits.credits.balance)) {
        lines.push(t('creditsBalance', { balance: formatAgentCredits(rateLimits.credits.balance) }))
    }

    return lines
}
