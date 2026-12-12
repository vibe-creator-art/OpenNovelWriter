export const MIN_AGENT_SESSION_RETENTION_LIMIT = 10
export const DEFAULT_AGENT_SESSION_RETENTION_LIMIT = 10

export function parseAgentSessionRetentionLimit(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null
    return value >= MIN_AGENT_SESSION_RETENTION_LIMIT ? value : null
}
