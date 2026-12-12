export type AgentErrorCode =
    | 'busy'              // this session is already running (another tab/device)
    | 'rate_limited'      // provider 429 / rate limit, worth retrying shortly
    | 'quota'             // credits or plan usage exhausted; retrying will not help
    | 'auth'              // key missing/invalid/expired, signed out, 401/403 from the provider
    | 'model_unavailable' // model or connection missing, deleted, not allowed, not found
    | 'context_overflow'  // prompt longer than the model's context window
    | 'overloaded'        // provider 5xx / 529 / overloaded / timeouts on their side
    | 'stream_interrupted' // the provider's reply stopped partway (its stream ended early), worth retrying
    | 'network'           // the browser could not reach ONW, or ONW could not reach the provider
    | 'unknown'

/**
 * An HTTP status where provider errors carry it: `401 {...}` (provider SDKs), `401: {...}` and
 * `<provider> API error (401): ...` (Pi's formatProviderError), `"code":401` (Google's JSON body),
 * `(HTTP 401)` (ONW's ChatGPT calls). A number inside the body does not count.
 */
function httpStatus(codes: string) {
    return new RegExp(`^(?:[\\w -]+ API error \\((?:${codes})\\):|(?:${codes})(?:\\s|:|$))|"code"\\s*:\\s*(?:${codes})(?![0-9])|\\(HTTP (?:${codes})\\)`, 'i')
}

/** A status code anywhere in the text, not part of a longer word or number (Pi's retry check). */
function anyStatus(codes: string) {
    return new RegExp(`(?:^|[^a-z0-9])(?:${codes})(?![a-z0-9])`, 'i')
}

/** ONW's generic route failures, which say nothing about the cause. */
const GENERIC = /^(?:internal server error|unknown error|request failed)$/i

/** 409s that mean the run is already over, not that one is going. */
const NOT_RUNNING = /not running|no active agent turn/i

const BUSY = [
    /already running/i, // ONW messages and compact routes
    /wait for the current reply to finish/i, // ONW session route, model change during a run
    /stop the running conversations/i, // ONW connection settings
    /agent is already processing/i, // Pi, a prompt while a run streams
]

// Pi's context overflow check (pi-ai utils/overflow.js): OVERFLOW_PATTERNS, minus NON_OVERFLOW_PATTERNS.
const CONTEXT_OVERFLOW = [
    /prompt (?:is )?too long/i,
    /prompt exceeds max length/i,
    /(?:^|[^a-z0-9_])request_too_large(?![a-z0-9_])/i,
    /decoded body exceeds \d+ bytes/i,
    /input is too long for requested model/i,
    /exceeds the context window/i,
    /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i,
    /context window exceeded/i,
    /input token count.*exceeds the maximum/i,
    /maximum prompt length is \d+/i,
    /reduce the length of the messages/i,
    /maximum context length is \d+ tokens/i,
    /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i,
    /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i,
    /exceeds the limit of \d+/i,
    /exceeds the available context size/i,
    /greater than the context length/i,
    /context window exceeds limit/i,
    /exceeded model token limit/i,
    /too large for model with \d+ maximum context length/i,
    /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i,
    /model_context_window_exceeded/i,
    /prompt too long; exceeded (?:max )?context length/i,
    /range of input length should be/i,
    /context[_ ]length[_ ]exceeded/i,
    /too many tokens/i,
    /token limit exceeded/i,
    /^(?:[\w -]+ API error \(413\):|413(?:\s|:|$))/i,
]
const NOT_CONTEXT_OVERFLOW = [/^(?:Throttling error|Service unavailable):/i, /rate limit/i, /too many requests/i]

const QUOTA = [
    // Pi's NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN (pi-ai utils/retry.js).
    /GoUsageLimitError|FreeUsageLimitError|Monthly usage limit reached|available balance/i,
    /insufficient_quota|out of budget|quota exceeded|billing/i,
    /subscription_sharing_usage_limit_exceeded|subscription_sharing_workplace_individual_usage_limit_exceeded/i,
    /"code"\s*:\s*"?1308(?![0-9])/i,
    // Pi's ChatGPT message for a usage limit (openai-codex-responses parseErrorResponse) and its codes.
    /usage limit|usage_limit_reached|usage_not_included/i,
    /exceeded your current quota|credit balance|insufficient.?balance/i,
    httpStatus('402'),
]

const MODEL_UNAVAILABLE = [
    /^choose a model\b/i, // ONW, a session or default without a model
    /connection was deleted|this connection no longer exists|^connection not found/i, // ONW
    /^model ".+" is (?:not available|hidden)/i, // ONW connections.ts, connection-admin.ts
    /^no models? (?:selected|available)/i, // Pi auth-guidance
    /model_not_found|not_found_error/i, // OpenAI error code, Anthropic error type
    /model\b.{0,80}\bdoes not exist|model not exist|does not have access to model/i,
    /is not found for api version|model is not supported/i,
    httpStatus('404'),
]

const AUTH = [
    /^not authenticated\b/i, // ONW routes and the client without a token
    /not signed in|sign in again|^sign in or add an api key\b/i, // ONW ChatGPT and connection settings
    /^no api key (?:found )?for\b|^authentication failed for\b/i, // Pi: no key, OAuth credentials expired
    /authentication_error|permission_error/i, // Anthropic error types
    /invalid.?(?:x-)?api.?key|incorrect api key|api key not valid|invalid credential|unauthori[sz]ed/i,
    /"status"\s*:\s*"(?:UNAUTHENTICATED|PERMISSION_DENIED)"/i, // Google
    httpStatus('401|403'),
]

// Pi's RETRYABLE_PROVIDER_ERROR_PATTERN (pi-ai utils/retry.js), split by what the author can do about it.
const RATE_LIMITED = [
    /rate.?limit|too many requests|^throttling error:|rate increased too quickly/i,
    /resource.?exhausted/i,
    anyStatus('429'),
]

const OVERLOADED = [
    /overloaded|server_busy|servers are currently busy|currently experiencing high demand|model is at capacity|admission ceiling/i,
    /service.?(?:is.?)?(?:temporarily.?)?unavailable|provider.?(?:is.?)?temporarily.?unavailable/i,
    /server.?error|internal.?error|provider.?returned.?(?:an.?)?error|"type"\s*:\s*"api_error"/i,
    /upstream.?request.?failed|unable to forward upstream|exceeded request buffer limit while retrying upstream/i,
    /provider finish_reason: error|provider stopped with: (?:error|malformed_response)/i,
    /returned an empty response|stopped before completing the response|reported a failure while generating the response/i,
    /you can retry your request|try your request again|please retry your request|repeat the request later/i,
    /subscription_sharing_usage_unavailable|subscription_sharing_user_unavailable/i,
    /timed? out|timeout/i,
    anyStatus('500|502|503|504|520|524|525|529'),
]

// Browsers' fetch failures (Chrome, Safari, Firefox), as p-retry and the AWS SDK list them.
const BROWSER_FETCH_FAILURE = /failed to fetch|load failed|network request failed|networkerror when attempting to fetch|internet connection appears to be offline|network connection was lost/i

const NETWORK = [
    BROWSER_FETCH_FAILURE,
    /network.?error|connection.?error|connection.?refused|connection.?lost|connection.?closed|connection reset by peer/i,
    /other side closed|fetch failed|socket hang up|socket connection was closed|request to \S+ failed, reason:/i,
    /getaddrinfo|(?:^|[^a-z0-9_])(?:ECONNRESET|ECONNABORTED|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN)(?![a-z0-9_])/i,
    /upstream.?connect|reset before headers|(?:^|[^a-z])terminated(?![a-z])|websocket.?(?:closed|error|connection.?limit.?reached)/i,
    /http2 request did not get a response|connection to the provider was reset/i,
]

// The provider began a reply and its stream ended before the reply did. The rest of Pi's
// network patterns: the link to ONW was fine, so "check your network" would mislead.
const STREAM_INTERRUPTED = [
    /ended without|stream ended before|upstream_stream_read_error|stream was interrupted/i,
    /http\/?2 stream failed|upstream.?sse.?stream.?failed|stream disconnected before completion|cut short after the reply had begun/i,
    /ended the response before it was complete|pending stream has been canceled/i,
]

const matches = (patterns: RegExp[], text: string) => patterns.some((pattern) => pattern.test(text))

function classifyText(text: string): AgentErrorCode {
    if (!text || GENERIC.test(text)) return 'unknown'
    if (matches(BUSY, text)) return 'busy'
    if (matches(CONTEXT_OVERFLOW, text) && !matches(NOT_CONTEXT_OVERFLOW, text)) return 'context_overflow'
    if (matches(QUOTA, text)) return 'quota'
    if (matches(MODEL_UNAVAILABLE, text)) return 'model_unavailable'
    if (matches(AUTH, text)) return 'auth'
    if (matches(RATE_LIMITED, text)) return 'rate_limited'
    if (matches(OVERLOADED, text)) return 'overloaded'
    if (matches(STREAM_INTERRUPTED, text)) return 'stream_interrupted'
    if (matches(NETWORK, text)) return 'network'
    return 'unknown'
}

/**
 * What kind of failure an Agent error is, for the panel to explain it. `detail` is the text at hand:
 * an ONW route's `detail` (with its HTTP `status`), a session's `lastError` (the provider error as Pi
 * reports it), or the browser's fetch error. `status` is ONW's own response status, never the provider's.
 */
export function classifyAgentError(detail: string | null | undefined, status?: number): AgentErrorCode {
    const text = detail?.trim() ?? ''
    const byText = classifyText(text)
    // ONW's sign-in expired.
    if (status === 401) return 'auth'
    // The run routes refuse a second run with 409; other 409s say the run is over or a login is missing.
    if (status === 409) {
        if (byText === 'auth') return 'auth'
        return NOT_RUNNING.test(text) ? 'unknown' : 'busy'
    }
    // A gateway in front of ONW answered for it, with a page instead of ONW's JSON.
    if (byText === 'unknown' && status !== undefined && status >= 502 && status <= 504) return 'network'
    return byText
}

/**
 * True when the browser itself could not reach ONW (offline, server restarting). Such a notice stops
 * being true as soon as a request gets through again; a provider's failure does not.
 */
export function isBrowserFetchFailure(detail: string | null | undefined) {
    return BROWSER_FETCH_FAILURE.test(detail ?? '')
}
