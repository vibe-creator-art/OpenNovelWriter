import { formatSkillsForPrompt, type AgentSession } from '@earendil-works/pi-coding-agent'

import { estimateConversationTokens, estimateTextTokens } from '@/lib/server/agent/compaction'
import { isLoadable } from '@/lib/server/agent/tool-loader'
import type { AgentContextBreakdown } from '@/lib/server/agent-session'

type ContextEstimate = Omit<AgentContextBreakdown, 'compactionReserve'>

/** The parts sent with every request, before the conversation. */
const FIXED_PARTS = ['systemPrompt', 'rules', 'agent', 'skills', 'tools'] as const

/** Estimate each part of what the session sends the model, from the text it is built from. */
function estimateContextParts(session: AgentSession): ContextEstimate {
    // The built-in rules come first, then the author's Agent (session-factory.ts).
    const [rulesFile, ...agentFiles] = session.resourceLoader.getAgentsFiles().agentsFiles
    const rules = estimateTextTokens(rulesFile?.content ?? '')
    const agent = agentFiles.reduce((sum, file) => sum + estimateTextTokens(file.content), 0)
    // A skill the model may not start itself is left out of its list.
    const listedSkills = session.resourceLoader.getSkills().skills.filter((skill) => !skill.disableModelInvocation)
    const skills = estimateTextTokens(formatSkillsForPrompt(listedSkills))

    const estimate: ContextEstimate = {
        messages: estimateConversationTokens(session.messages),
        tools: 0,
        // The prompt holds the rules, the Agent and the skill list; the rest is ONW's opening.
        systemPrompt: Math.max(0, estimateTextTokens(session.systemPrompt) - rules - agent - skills),
        skills,
        rules,
        agent,
        deferredTools: 0,
        toolCount: 0,
        deferredToolCount: 0,
        skillCount: listedSkills.length,
    }
    const declared = new Set(session.getActiveToolNames())
    for (const tool of session.getAllTools()) {
        const tokens = estimateTextTokens(JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters }))
        if (declared.has(tool.name)) {
            estimate.tools += tokens
            estimate.toolCount += 1
        } else if (isLoadable(tool)) {
            estimate.deferredTools += tokens
            estimate.deferredToolCount += 1
        }
    }
    return estimate
}

/**
 * Fit the estimated parts to the context's real size. Estimates that come to more than it are
 * scaled down. What they leave unexplained (images, reasoning, the provider's own framing of
 * tools and messages) is conversation.
 */
export function fitContextBreakdown(estimate: ContextEstimate, usedTokens: number, compactionReserve: number): AgentContextBreakdown {
    const estimated = FIXED_PARTS.reduce((sum, part) => sum + estimate[part], estimate.messages)
    const scale = estimated > usedTokens ? usedTokens / estimated : 1
    const breakdown: AgentContextBreakdown = { ...estimate, compactionReserve }
    let fixed = 0
    for (const part of FIXED_PARTS) {
        breakdown[part] = Math.floor(estimate[part] * scale)
        fixed += breakdown[part]
    }
    breakdown.messages = usedTokens - fixed
    return breakdown
}

/**
 * The size of the session's context and what fills it. `reportedTokens` is the provider's count
 * after a reply. Right after compaction there is none until the model replies again, and the
 * estimate is the size as well.
 */
export function measureAgentContext(session: AgentSession, reportedTokens: number | null) {
    const estimate = estimateContextParts(session)
    const usedTokens = reportedTokens ?? FIXED_PARTS.reduce((sum, part) => sum + estimate[part], estimate.messages)
    const compaction = session.settingsManager.getCompactionSettings(session.model)
    return {
        usedTokens,
        breakdown: fitContextBreakdown(estimate, usedTokens, compaction.enabled ? compaction.reserveTokens : 0),
    }
}
