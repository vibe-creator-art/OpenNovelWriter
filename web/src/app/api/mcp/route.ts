import { handleExternalMcpRequest } from '@/lib/server/external-workspace/mcp'

export const dynamic = 'force-dynamic'

/** The MCP endpoint for agents outside ONW. Answers are plain JSON, so there is no event stream to GET. */
export async function POST(request: Request) {
    return handleExternalMcpRequest(request)
}
