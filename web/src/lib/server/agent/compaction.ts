import type { Api, Message, Model, ModelThinkingLevel } from '@earendil-works/pi-ai'
import { convertToLlm, type ExtensionFactory, type ModelRuntime } from '@earendil-works/pi-coding-agent'

/**
 * Novel-specific compaction (plan §5.4.1). Handles `session_before_compact`, so manual and automatic
 * compaction both use it. Differences from Pi's default summarizer:
 * - the summary prompt asks for plot facts, setting changes, manuscript edits and author preferences,
 *   not only task progress;
 * - tool results (chapters read with `read`) are not cut at 2,000 characters; the conversation is
 *   trimmed to the model's context budget instead.
 */
export function createNovelCompactionExtension(runtime: ModelRuntime): ExtensionFactory {
    return (pi) => {
        pi.on('session_before_compact', async (event, ctx) => {
            const model = ctx.model
            if (!model) return undefined
            const { preparation } = event
            const maxTokens = Math.min(model.maxTokens || 16_384, 32_000)
            const budget = Math.max(8_000, model.contextWindow - maxTokens - 8_000)
            const messages = convertToLlm([...preparation.messagesToSummarize, ...preparation.turnPrefixMessages])
            const conversation = fitConversation(messages, budget)
            const prompt = buildSummaryPrompt({
                conversation,
                previousSummary: preparation.previousSummary,
                splitTurn: preparation.isSplitTurn && preparation.turnPrefixMessages.length > 0,
                customInstructions: event.customInstructions,
            })
            const response = await runtime.completeSimple(
                model as Model<Api>,
                { systemPrompt: SUMMARY_SYSTEM_PROMPT, messages: [{ role: 'user', content: prompt, timestamp: Date.now() }] },
                {
                    maxTokens,
                    signal: event.signal,
                    sessionId: ctx.sessionManager.getSessionId(),
                    ...(reasoningFor(ctx.thinkingLevel) ? { reasoning: reasoningFor(ctx.thinkingLevel) } : {}),
                },
            )
            if (response.stopReason === 'aborted') throw new Error('Compaction cancelled')
            if (response.stopReason === 'error') throw new Error(response.errorMessage || 'Summarization failed')
            if (response.stopReason === 'length') throw new Error('Summarization hit the output limit')
            const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('').trim()
            if (!text) throw new Error('Summarization returned no text')
            const modified = new Set([...preparation.fileOps.edited, ...preparation.fileOps.written])
            const readFiles = [...preparation.fileOps.read].filter((file) => !modified.has(file)).sort()
            const modifiedFiles = [...modified].sort()
            return {
                compaction: {
                    summary: `${text}${formatFileOperations(readFiles, modifiedFiles)}`,
                    firstKeptEntryId: preparation.firstKeptEntryId,
                    tokensBefore: preparation.tokensBefore,
                    usage: response.usage,
                    details: { readFiles, modifiedFiles },
                },
            }
        })
    }
}

function reasoningFor(level: ModelThinkingLevel | undefined) {
    return level && level !== 'off' ? level : undefined
}

const SUMMARY_SYSTEM_PROMPT = '你是对话摘要助手。阅读用户与 AI 助手之间的对话，按指定格式输出结构化摘要。不要继续对话，不要回答对话里的问题，只输出摘要。'

const NOVEL_REQUIREMENT = '这是小说创作会话。摘要必须保留：已读到的剧情事实与细节（人物、地点、事件、伏笔、对白要点），设定的修改（改前改后），对正文做过的修改和续写内容的要点，以及作者表达过的偏好。不要只记录任务进度。'

const SUMMARY_FORMAT = `严格使用以下格式：

## 目标
[用户想完成什么；可以有多项]

## 作者的要求与偏好
- [用户提出的约束、偏好、文风要求；没有就写「（无）」]

## 已读到的剧情与设定
- [读过的章节、词条里的剧情事实和细节：人物、地点、事件、伏笔、对白要点。注明出处（章名、文件路径或 ID）]

## 已做的修改
- [对正文、设定、大纲等做过的修改：改了哪里，改前和改后的要点；续写内容的要点]

## 进度
### 已完成
- [x] [已完成的任务]

### 进行中
- [ ] [当前的工作]

### 受阻
- [阻碍进展的问题；没有就写「（无）」]

## 关键决定
- **[决定]**：[简短理由]

## 下一步
1. [接下来按顺序要做的事]

## 其他必要上下文
- [继续工作需要的数据、ID、引用；没有就写「（无）」]

保留准确的 ID、文件路径、人名、地名和原文用词。`

function buildSummaryPrompt(input: {
    conversation: string
    previousSummary?: string
    splitTurn: boolean
    customInstructions?: string
}) {
    const parts = [`<conversation>\n${input.conversation}\n</conversation>`]
    if (input.previousSummary) {
        parts.push(`<previous-summary>\n${input.previousSummary}\n</previous-summary>`)
        parts.push([
            '上面 <conversation> 里是新的对话内容，需要并入 <previous-summary> 中已有的摘要。规则：',
            '- 保留已有摘要里的全部信息；',
            '- 加入新读到的剧情细节、新的修改、进度和决定；',
            '- 已完成的事项从「进行中」移到「已完成」，并按当前状态更新「下一步」；',
            '- 不再相关的内容可以删除。',
        ].join('\n'))
    } else {
        parts.push('上面 <conversation> 里是需要摘要的对话。写一份结构化的上下文检查点摘要，另一个模型会据此继续工作。')
    }
    if (input.splitTurn) {
        parts.push('对话的最后一段是一个仍在进行的回合的开头，这个回合后面的内容会原样保留。在「进行中」里写清这个回合在做什么。')
    }
    parts.push(NOVEL_REQUIREMENT, SUMMARY_FORMAT)
    if (input.customInstructions?.trim()) parts.push(`额外关注：${input.customInstructions.trim()}`)
    return parts.join('\n\n')
}

/** Per-result character limits tried in order until the conversation fits the token budget. */
const TOOL_RESULT_LIMITS = [60_000, 20_000, 8_000, 2_000]

function fitConversation(messages: Message[], budget: number) {
    let text = ''
    for (const limit of TOOL_RESULT_LIMITS) {
        text = serializeConversation(messages, limit)
        if (estimateTextTokens(text) <= budget) return text
    }
    // Still too long: keep the most recent part.
    let start = text.length - budget
    while (start < text.length && estimateTextTokens(text.slice(start)) > budget) start += Math.ceil(budget / 4)
    return `[前面的对话过长，已省略]\n\n${text.slice(start)}`
}

/** Pi's errors for a manual compaction that has nothing to summarize. */
const NOTHING_TO_COMPACT = new Set(['Nothing to compact (session too small)', 'Already compacted'])

/** Accepts both the thrown message and the `Compaction failed: …` form in compaction_end. */
export function isNothingToCompact(errorMessage: string | undefined) {
    return errorMessage !== undefined && NOTHING_TO_COMPACT.has(errorMessage.replace(/^Compaction failed: /, ''))
}

/** Estimated tokens of the conversation the model holds, without the system prompt and the tools. */
export function estimateConversationTokens(messages: Parameters<typeof convertToLlm>[0]) {
    return estimateTextTokens(serializeConversation(convertToLlm(messages), Infinity))
}

/** Conservative token estimate: CJK characters count as one token each, other text as four characters per token. */
export function estimateTextTokens(text: string) {
    const cjk = text.match(/[　-鿿가-힯豈-﫿＀-￯]/gu)?.length ?? 0
    return cjk + Math.ceil((text.length - cjk) / 4)
}

function serializeConversation(messages: Message[], toolResultLimit: number) {
    const parts: string[] = []
    for (const message of messages) {
        if (message.role === 'user') {
            const text = textOf(message.content)
            if (text) parts.push(`[User]: ${text}`)
        } else if (message.role === 'assistant') {
            const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
            const calls = message.content.flatMap((block) => (block.type === 'toolCall'
                ? [`${block.name}(${Object.entries(block.arguments ?? {}).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(', ')})`]
                : []))
            if (text) parts.push(`[Assistant]: ${text}`)
            if (calls.length > 0) parts.push(`[Assistant tool calls]: ${calls.join('; ')}`)
        } else if (message.role === 'toolResult') {
            const text = textOf(message.content)
            if (text) parts.push(`[Tool result]: ${truncate(text, toolResultLimit)}`)
        }
    }
    return parts.join('\n\n')
}

function textOf(content: Message['content']) {
    if (typeof content === 'string') return content
    return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
}

function truncate(text: string, limit: number) {
    return text.length <= limit ? text : `${text.slice(0, limit)}\n\n[... 其余 ${text.length - limit} 个字符已截断]`
}

function formatFileOperations(readFiles: string[], modifiedFiles: string[]) {
    const sections: string[] = []
    if (readFiles.length > 0) sections.push(`<read-files>\n${readFiles.join('\n')}\n</read-files>`)
    if (modifiedFiles.length > 0) sections.push(`<modified-files>\n${modifiedFiles.join('\n')}\n</modified-files>`)
    return sections.length > 0 ? `\n\n${sections.join('\n\n')}` : ''
}

