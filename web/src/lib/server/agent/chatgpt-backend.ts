/**
 * ChatGPT subscription bypass (plan §5.5): usage and image generation through chatgpt.com/backend-api
 * with a ChatGPT connection's login. These are unofficial endpoints (as is Pi's own openai-codex
 * provider); every request detail lives in this module, so a backend change is fixed here only.
 */
import type { AgentRateLimits, AgentRateLimitWindow } from '@/lib/api'
import { getPrismaClient } from '@/lib/db'
import { getConnectionProviderId, getUserModelRuntime } from '@/lib/server/agent/connections'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

const BACKEND_URL = 'https://chatgpt.com/backend-api'
const USAGE_CACHE_MS = 60_000
/** Model that drives the hosted image tool; it only has to call the tool. */
const IMAGE_DRIVER_MODEL = 'gpt-5.6-sol'

export class ChatGptNotSignedInError extends Error {}

// ---------------------------------------------------------------------------
// Account

export type ChatGptClaims = { email: string | null; plan: string | null; accountId: string | null }

/** Email, plan and account id from a ChatGPT access token (a JWT). */
export function readChatGptClaims(accessToken: string): ChatGptClaims {
    let payload: Record<string, unknown> | null = null
    try {
        const part = accessToken.split('.')[1]
        payload = part ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown> : null
    } catch {
        payload = null
    }
    const profile = asRecord(payload?.['https://api.openai.com/profile'])
    const auth = asRecord(payload?.['https://api.openai.com/auth'])
    return {
        email: stringOrNull(profile?.email),
        plan: stringOrNull(auth?.chatgpt_plan_type),
        accountId: stringOrNull(auth?.chatgpt_account_id),
    }
}

/** A fresh access token for the connection (Pi refreshes and stores it) and its account id. */
async function getChatGptAccess(ownerId: string, connectionId: string) {
    const runtime = await getUserModelRuntime(ownerId)
    const result = await runtime.getAuth(getConnectionProviderId(connectionId))
    const token = result?.auth.apiKey
    if (!token) throw new ChatGptNotSignedInError('This ChatGPT connection is not signed in.')
    const { accountId } = readChatGptClaims(token)
    if (!accountId) throw new ChatGptNotSignedInError('The ChatGPT login has no account id. Sign in again.')
    return { token, accountId }
}

function backendHeaders(access: { token: string; accountId: string }) {
    return {
        Authorization: `Bearer ${access.token}`,
        'chatgpt-account-id': access.accountId,
        originator: 'pi',
    }
}

/**
 * The ChatGPT connection the bypass uses: the session's own connection when it is a signed-in
 * ChatGPT connection, else the earliest signed-in one (plan §5.4). null when there is none.
 */
export async function selectChatGptConnection(ownerId: string, preferredConnectionId?: string | null) {
    const connections = await prisma.agentConnection.findMany({
        where: { ownerId, providerType: 'chatgpt', authStatus: 'authenticated' },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true },
    })
    return connections.find((connection) => connection.id === preferredConnectionId) ?? connections[0] ?? null
}

// ---------------------------------------------------------------------------
// Usage (F36)

type UsageCacheEntry = { at: number; value: Promise<AgentRateLimits> }
const usageKey = Symbol.for('openNovelWriter.chatGptUsage')
const usageState = globalThis as typeof globalThis & { [usageKey]?: Map<string, UsageCacheEntry> }
const usageCache = usageState[usageKey] ??= new Map<string, UsageCacheEntry>()

/** Plan, 5-hour and weekly windows, and credits. The same connection reuses a result for a minute. */
export async function readChatGptUsage(ownerId: string, connectionId: string, options: { fresh?: boolean } = {}) {
    const cached = usageCache.get(connectionId)
    if (cached && !options.fresh && Date.now() - cached.at < USAGE_CACHE_MS) return cached.value
    const value = fetchChatGptUsage(ownerId, connectionId)
    usageCache.set(connectionId, { at: Date.now(), value })
    value.catch(() => {
        if (usageCache.get(connectionId)?.value === value) usageCache.delete(connectionId)
    })
    return value
}

export function forgetChatGptUsage(connectionId: string) {
    usageCache.delete(connectionId)
}

async function fetchChatGptUsage(ownerId: string, connectionId: string): Promise<AgentRateLimits> {
    const access = await getChatGptAccess(ownerId, connectionId)
    const response = await fetch(`${BACKEND_URL}/wham/usage`, {
        headers: { ...backendHeaders(access), Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) throw new Error(`ChatGPT usage request failed (HTTP ${response.status}).`)
    return parseChatGptUsage(await response.json())
}

export function parseChatGptUsage(value: unknown): AgentRateLimits {
    const body = asRecord(value) ?? {}
    const rateLimit = asRecord(body.rate_limit)
    const credits = asRecord(body.credits)
    return {
        planType: stringOrNull(body.plan_type),
        primary: parseWindow(rateLimit?.primary_window),
        secondary: parseWindow(rateLimit?.secondary_window),
        credits: credits
            ? {
                balance: stringOrNull(credits.balance),
                hasCredits: credits.has_credits === true,
                unlimited: credits.unlimited === true,
            }
            : null,
    }
}

function parseWindow(value: unknown): AgentRateLimitWindow | null {
    const window = asRecord(value)
    const usedPercent = numberOrNull(window?.used_percent)
    if (!window || usedPercent === null) return null
    const seconds = numberOrNull(window.limit_window_seconds)
    return {
        usedPercent,
        resetsAt: numberOrNull(window.reset_at),
        windowDurationMins: seconds === null ? null : Math.round(seconds / 60),
    }
}

// ---------------------------------------------------------------------------
// Images (F48)

export type ChatGptImageRequest = {
    prompt: string
    /** Input images as data URLs or https URLs; any image makes it an edit. */
    images: string[]
    mask: string | null
    size: string
    quality: string
    background: string | null
    outputFormat: 'png' | 'jpeg' | 'webp'
    outputCompression: number | null
    moderation: string | null
    inputFidelity: string | null
}

export type ChatGptImageResult = {
    bytes: Buffer
    revisedPrompt: string | null
    /** What the backend reports it used; size and quality are only requests (V4). */
    size: string | null
    quality: string | null
    action: string | null
}

/**
 * One image through the hosted image_generation tool on codex/responses. Size and quality are sent
 * as requests; the backend picks its own (V4), so the result reports what it used. Takes 25–50 s.
 */
export async function generateChatGptImage(
    input: { ownerId: string; connectionId: string; signal?: AbortSignal },
    request: ChatGptImageRequest,
): Promise<ChatGptImageResult> {
    const access = await getChatGptAccess(input.ownerId, input.connectionId)
    const tool: Record<string, unknown> = {
        type: 'image_generation',
        output_format: request.outputFormat,
        ...(request.size !== 'auto' ? { size: request.size } : {}),
        ...(request.quality !== 'auto' ? { quality: request.quality } : {}),
        ...(request.background ? { background: request.background } : {}),
        ...(request.outputCompression !== null ? { output_compression: request.outputCompression } : {}),
        ...(request.moderation ? { moderation: request.moderation } : {}),
        ...(request.inputFidelity && request.images.length > 0 ? { input_fidelity: request.inputFidelity } : {}),
        ...(request.mask ? { input_image_mask: { image_url: request.mask } } : {}),
    }
    const body = {
        model: IMAGE_DRIVER_MODEL,
        instructions: 'You are an illustrator. Call the image_generation tool exactly once with the user\'s request. Pass the user\'s text to the tool as the prompt word for word, without rewriting, shortening or adding to it.',
        input: [{
            type: 'message',
            role: 'user',
            content: [
                { type: 'input_text', text: request.prompt },
                ...request.images.map((url) => ({ type: 'input_image', image_url: url })),
            ],
        }],
        tools: [tool],
        tool_choice: { type: 'image_generation' },
        parallel_tool_calls: false,
        reasoning: { effort: 'low' },
        store: false,
        stream: true,
    }
    const response = await fetch(`${BACKEND_URL}/codex/responses`, {
        method: 'POST',
        headers: {
            ...backendHeaders(access),
            'OpenAI-Beta': 'responses=experimental',
            accept: 'text/event-stream',
            'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: input.signal,
    })
    if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 500)
        throw new Error(`ChatGPT image request failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`)
    }
    const events = parseSseEvents(await response.text())
    const item = events
        .filter((event) => event.type === 'response.output_item.done' && asRecord(event.item)?.type === 'image_generation_call')
        .map((event) => asRecord(event.item))
        .at(-1)
    const result = stringOrNull(item?.result)
    if (!item || !result) {
        const failure = events.find((event) => event.type === 'response.failed' || event.type === 'error')
        const message = stringOrNull(asRecord(asRecord(failure?.response)?.error)?.message) ?? stringOrNull(asRecord(failure?.error)?.message)
        throw new Error(`ChatGPT returned no image${message ? `: ${message}` : '.'}`)
    }
    return {
        bytes: Buffer.from(result, 'base64'),
        revisedPrompt: stringOrNull(item.revised_prompt),
        size: stringOrNull(item.size),
        quality: stringOrNull(item.quality),
        action: stringOrNull(item.action),
    }
}

function parseSseEvents(text: string): Array<Record<string, unknown>> {
    const events: Array<Record<string, unknown>> = []
    for (const line of text.split('\n')) {
        if (!line.startsWith('data: ')) continue
        try {
            const event = asRecord(JSON.parse(line.slice(6)))
            if (event) events.push(event)
        } catch {
            // keep-alive or a partial line
        }
    }
    return events
}

// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function stringOrNull(value: unknown) {
    return typeof value === 'string' && value ? value : null
}

function numberOrNull(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}
