/**
 * Web search and page reading through the community extension pi-web-access (plan §5.6.1, F50).
 * Its settings file is written at startup (web-search-config.ts).
 */
import type { ExtensionAPI, ExtensionFactory } from '@earendil-works/pi-coding-agent'

import { ensureAgentEnvironment } from '@/lib/server/agent/environment'

/**
 * pi-web-access describes its tools in English only. ONW's deferred tools end their descriptions
 * with Chinese keywords (tools/context.ts); these do the same, so tool_search finds them when the
 * model describes the need in Chinese.
 */
const WEB_TOOL_KEYWORDS: Record<string, string> = {
    web_search: '联网搜索、网络搜索、上网查资料、搜索网页',
    fetch_content: '读取网页、打开链接、抓取网页、网页正文',
    get_search_content: '搜索结果全文、读取搜索结果',
    source_check: '核对来源、事实核查、查证',
}

/**
 * pi-web-access for one session, its tools carrying the keywords above. When it finishes fetching
 * pages in the background it asks for a new turn. During a run the note joins that run; while the
 * session is idle it waits for the user's next message instead, so no run starts that the user did
 * not ask for.
 *
 * The module is imported here, after ensureAgentEnvironment(), never at the top of a file: as soon
 * as it is evaluated it fixes the path of its settings file from PI_CODING_AGENT_DIR. Next loads
 * every route when the server starts, before that variable is set, so with a static import the
 * extension would read ~/.pi/agent/web-search.json, find nothing, and run on its defaults: its
 * tools declared up front instead of through tool_search, and the limits in web-search-config.ts off.
 */
export async function createWebAccessExtension(isStreaming: () => boolean): Promise<ExtensionFactory> {
    await ensureAgentEnvironment()
    const { default: webAccess } = await import('pi-web-access/dist/index.js')
    return (pi) => webAccess(new Proxy(pi, {
        get(target, key, receiver) {
            if (key === 'sendMessage') {
                const sendMessage: ExtensionAPI['sendMessage'] = (message, options) => target.sendMessage(
                    message,
                    options?.triggerTurn && !isStreaming() ? { ...options, triggerTurn: false, deliverAs: 'nextTurn' } : options,
                )
                return sendMessage
            }
            if (key === 'registerTool') {
                const registerTool: ExtensionAPI['registerTool'] = (tool) => target.registerTool(
                    WEB_TOOL_KEYWORDS[tool.name] && typeof tool.description === 'string'
                        ? { ...tool, description: `${tool.description}\n\n关键词：${WEB_TOOL_KEYWORDS[tool.name]}` }
                        : tool,
                )
                return registerTool
            }
            const value = Reflect.get(target, key, receiver)
            return typeof value === 'function' ? value.bind(target) : value
        },
    }))
}
