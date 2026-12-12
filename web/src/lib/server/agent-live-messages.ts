import type { AgentSessionMessage } from '@/lib/server/agent-session'

const stateKey = Symbol.for('openNovelWriter.agentLiveMessages')
const state = globalThis as typeof globalThis & { [stateKey]?: Map<string, AgentSessionMessage[]> }
const messagesBySession = state[stateKey] ??= new Map<string, AgentSessionMessage[]>()

export function registerLiveAgentMessages(sessionId: string, messages: AgentSessionMessage[]) {
    messagesBySession.set(sessionId, messages)
    return () => {
        if (messagesBySession.get(sessionId) === messages) messagesBySession.delete(sessionId)
    }
}

export function getLiveAgentMessages(sessionId: string) {
    return messagesBySession.get(sessionId)
}
