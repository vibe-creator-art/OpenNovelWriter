import type { AgentContextWindow } from '@/lib/api'

export function getLatestContextWindowFromMessages(
    messages: Array<{ contextWindow?: AgentContextWindow | null }>
): AgentContextWindow | null {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const contextWindow = messages[index]?.contextWindow
        if (contextWindow) return contextWindow
    }
    return null
}
