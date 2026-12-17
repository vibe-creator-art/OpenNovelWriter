import type { AgentToolName } from '@/lib/agent-work-events'

/** How the conversation shows a NovelAI tool call: in place of the tool's name, under the icon and name for images. */
export function describeNaiTool(name: string, detail: string): { tool: AgentToolName | null; detail: string } {
    return {
        tool: name === 'nai_lookup' ? null : 'generate_images',
        detail: ['NovelAI', detail].filter(Boolean).join(' · '),
    }
}
