import type { ExtensionContext, ExtensionFactory, ToolDefinition } from '@earendil-works/pi-coding-agent'

import { defineOnwTool, type OnwToolContext } from '@/lib/server/agent/tools/context'
import { createNaiTools, type NaiToolSpec } from '@/plugins/novelai/tools'

/** The NovelAI tools of one Agent session. They are found through tool_search, like most of ONW's. */
export function createNovelAiExtension(context: OnwToolContext): ExtensionFactory {
    return (pi) => {
        for (const spec of createNaiTools(context)) pi.registerTool(defineNaiTool(context, spec))
    }
}

/** An ONW tool that also learns which message of the author it works for. */
export function defineNaiTool(context: OnwToolContext, { run, ...spec }: NaiToolSpec): ToolDefinition {
    const define = (session?: ExtensionContext['sessionManager']) => defineOnwTool(context, {
        ...spec,
        run: (args, { signal }) => run(args, { signal, authorMessageId: session && latestAuthorMessage(session) }),
    })
    return {
        ...define(),
        execute: (id, params, signal, onUpdate, ctx) => define(ctx.sessionManager).execute(id, params, signal, onUpdate, ctx),
    }
}

/** The id stays the same through a retry of the message. */
function latestAuthorMessage(session: ExtensionContext['sessionManager']) {
    return session.getBranch().findLast((entry) => entry.type === 'message' && entry.message.role === 'user')?.id
}
