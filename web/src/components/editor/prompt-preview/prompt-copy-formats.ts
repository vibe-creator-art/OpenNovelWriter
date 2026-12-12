// The formats the rendered messages can be copied in.

export type PromptCopyFormat = 'json' | 'yaml' | 'markdown' | 'xml'

export const PROMPT_COPY_FORMATS: { format: PromptCopyFormat; label: string }[] = [
    { format: 'json', label: 'JSON' },
    { format: 'yaml', label: 'YAML' },
    { format: 'markdown', label: 'Markdown' },
    { format: 'xml', label: 'XML' },
]

type CopiedMessage = { role: string; content: string }

function formatFence(text: string) {
    const matches = text.match(/`+/g) ?? []
    const longest = matches.reduce((max, run) => Math.max(max, run.length), 0)
    return '`'.repeat(Math.max(3, longest + 1))
}

function xmlCdataEscape(text: string) {
    return text.replaceAll(']]>', ']]]]><![CDATA[>')
}

function yamlBlockScalar(text: string) {
    if (!text) return "''"
    const normalized = text.replace(/\r\n/g, '\n')
    const indented = normalized
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n')
    return `|-\n${indented}`
}

export function formatPromptMessages(messages: readonly CopiedMessage[], format: PromptCopyFormat) {
    const history = messages.map((message) => ({ role: message.role, content: message.content }))

    if (format === 'json') {
        return JSON.stringify(history, null, 2)
    }

    if (format === 'yaml') {
        if (history.length === 0) return '[]'
        return history
            .map((message) => `- role: ${String(message.role)}\n  content: ${yamlBlockScalar(message.content)}`)
            .join('\n')
    }

    if (format === 'xml') {
        const items = history
            .map((message) => `  <message role="${String(message.role)}"><![CDATA[${xmlCdataEscape(message.content)}]]></message>`)
            .join('\n')
        return `<messages>\n${items}\n</messages>`
    }

    return history
        .map((message) => {
            const fence = formatFence(message.content)
            return `## ${message.role}\n\n${fence}text\n${message.content}\n${fence}`
        })
        .join('\n\n')
}
