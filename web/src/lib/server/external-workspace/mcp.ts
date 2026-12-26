import { validateToolArguments, type Tool, type ToolCall } from '@earendil-works/pi-ai'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'

import { getPrismaClient } from '@/lib/db'
import { annotateOnwTool, describeOnwTool, runOnwTool, type OnwToolScope, type OnwToolSpec, type ToolArgs } from '@/lib/server/agent/tools/context'
import { recordToolCall } from '@/lib/server/agent/usage-days'

import { isLocalRequest } from './local-request'
import { createExternalToolSpecs } from './tools'
import { createTurns } from './turns'
import { countExternalWrite, refreshWorkspace, refreshWorkspaceIndex } from './workspace'

/** What a client tells its model about the whole server. ChatGPT decides by the first 512 characters. */
const INSTRUCTIONS = [
    'Tools for one novel in OpenNovelWriter: the novel this workspace folder belongs to.',
    'Read the novel\'s files under novel/ directly. They are read-only, so make every change through these tools.',
    'A change to a chapter\'s prose waits for the author to accept or undo it; every other change takes effect at once.',
    'In the tool descriptions, the session root is this folder, and the session\'s artifacts/ directory is artifacts/ in it.',
    'A description may name a tool that is not offered here, such as run_llm or compose_chapter_continuation: leave that step out and pass the text itself.',
    // Claude Code's tool search finds nothing for a Chinese query, not even one that stands in a description.
    'If you have to search for a tool first, search by its name or in English, not in Chinese.',
].join(' ')

/** Tools that change a novel run one at a time, as they do in a session; a client may send several at once. */
const inTurn = createTurns()

/**
 * One MCP request of an agent outside ONW (Claude Code, ChatGPT, Grok Build, Antigravity) that works in a novel's external
 * workspace. Nothing is kept between requests: the token says which novel each one is about.
 */
export async function handleExternalMcpRequest(request: Request): Promise<Response> {
    if (!isLocalRequest(request.headers)) return refuse(403, 'OpenNovelWriter takes MCP requests only from the machine it runs on.')
    const context = await findWorkspaceContext(request.headers.get('authorization'))
    if (!context) return refuse(401, 'This token belongs to no external workspace of OpenNovelWriter. Create or update the workspace in OpenNovelWriter.')

    const server = createServer(context, request.signal)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
        await server.connect(transport)
        return await transport.handleRequest(request)
    } finally {
        await server.close()
    }
}

function refuse(status: number, message: string) {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }, { status })
}

async function findWorkspaceContext(authorization: string | null): Promise<OnwToolScope | null> {
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return null
    const workspace = await getPrismaClient({ ensureModel: 'externalWorkspace' }).externalWorkspace.findFirst({
        where: { token, novel: { owner: { isActive: true } } },
        select: { path: true, novel: { select: { id: true, ownerId: true } } },
    })
    return workspace && { ownerId: workspace.novel.ownerId, novelId: workspace.novel.id, sessionId: null, cwd: workspace.path }
}

function createServer(context: OnwToolScope, signal: AbortSignal) {
    const specs = new Map(createExternalToolSpecs(context).map((spec) => [spec.name, spec]))
    const server = new Server({ name: 'opennovelwriter', version: '1.0.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS })
    // Not waited for: this mends what was spoiled in the folder, and the client has read the rules and skills by now.
    server.oninitialized = () => void refreshWorkspace(context.novelId)

    server.setRequestHandler(ListToolsRequestSchema, () => ({
        tools: [...specs.values()].map((spec) => ({
            name: spec.name,
            description: describeOnwTool(spec),
            inputSchema: spec.parameters,
            annotations: annotateOnwTool(spec),
            // Claude Code has its model search for MCP tools; these few it should have from the start, as ONW's own Agent does.
            ...(spec.direct ? { _meta: { 'anthropic/alwaysLoad': true } } : {}),
        })),
    }))

    server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
        const spec = specs.get(params.name)
        if (!spec) return failure(`OpenNovelWriter offers no tool named ${params.name} here.`)
        let result: CallToolResult
        try {
            result = await callTool(context, spec, params.arguments ?? {}, signal)
        } catch (error) {
            result = failure(error instanceof Error ? error.message : String(error))
        }
        void recordToolCall(context.novelId, spec.name, result.isError === true)
        return result
    })
    return server
}

function failure(message: string): CallToolResult {
    return { content: [{ type: 'text', text: message }], isError: true }
}

async function callTool(context: OnwToolScope, spec: OnwToolSpec, given: ToolArgs, signal: AbortSignal): Promise<CallToolResult> {
    // Pi checks a call this way before it runs one of its own, and it forgives the same small slips ("2" for 2).
    const tool: Tool = { name: spec.name, description: spec.description, parameters: spec.parameters as unknown as Tool['parameters'] }
    const args = validateToolArguments(tool, { type: 'toolCall', id: spec.name, name: spec.name, arguments: given as ToolCall['arguments'] }) as ToolArgs
    if (spec.readOnly) return { content: (await runOnwTool(context, spec, args, signal)).content }
    return inTurn(context.novelId, async () => {
        try {
            const { content } = await runOnwTool(context, spec, args, signal)
            // The model may read index.md as soon as it has the answer.
            await refreshWorkspaceIndex(context.novelId)
            return { content }
        } finally {
            // Also after a failure: a part may have been written.
            await countExternalWrite(context.novelId)
        }
    })
}
