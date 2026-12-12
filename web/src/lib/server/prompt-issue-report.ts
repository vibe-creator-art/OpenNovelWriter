import type { PromptTemplateIssue } from '@/lib/prompt-template-types'

/**
 * One line for the Agent: the prompt, where in it (the message as indexed in the prompt's `messages`, or the
 * component), the line, the type and the detail.
 */
export function describePromptIssueForAgent(promptName: string, issue: PromptTemplateIssue) {
    const place = [
        issue.component !== undefined
            ? `component "${issue.component}"`
            : issue.messageIndex !== undefined ? `messages[${issue.messageIndex}]` : '',
        issue.line !== undefined ? `line ${issue.line}` : '',
    ].filter(Boolean)
    const detail = issue.detail.replace(/\s*\n\s*/g, ' ')
    return `Prompt "${promptName}"${place.length > 0 ? `, ${place.join(', ')}` : ''}: ${issue.type}: ${detail}`
}
