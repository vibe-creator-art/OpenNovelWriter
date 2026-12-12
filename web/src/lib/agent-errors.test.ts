import assert from 'node:assert/strict'
import { test } from 'node:test'

import { classifyAgentError, isBrowserFetchFailure, type AgentErrorCode } from './agent-errors'

type Case = [detail: string | null | undefined, status: number | undefined, expected: AgentErrorCode]

// Each string is one ONW, Pi or the browser produces, or a provider body in the shape Pi's adapters
// format it (`<status> <json>` from the SDKs, `<status>: <json>` from formatProviderError).
const cases: Case[] = [
    // busy
    ['Agent session is already running.', 409, 'busy'], // messages and compact routes
    ['Agent session is already running.', undefined, 'busy'],
    ['Wait for the current reply to finish before changing the model.', 409, 'busy'], // session route
    ['Stop the running conversations that use this connection first.', 409, 'busy'], // connection-admin.ts
    ['Agent is already processing. Specify streamingBehavior (\'steer\' or \'followUp\') to queue the message.', undefined, 'busy'], // Pi

    // rate_limited
    ['429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}', undefined, 'rate_limited'],
    ['429: {"message":"Rate limit reached for gpt-4o in organization org-x on requests per min (RPM): Limit 500, Used 500, Requested 1.","type":"requests","param":null,"code":"rate_limit_exceeded"}', undefined, 'rate_limited'],
    ['got status: RESOURCE_EXHAUSTED. {"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}', undefined, 'rate_limited'],
    ['Throttling error: Too many tokens, please wait before trying again.', undefined, 'rate_limited'], // Pi's Bedrock wording, not an overflow
    ['conn-abc123 API error (429): Too Many Requests', undefined, 'rate_limited'],

    // quota
    ['You have hit your ChatGPT usage limit (plus plan). Try again in ~42 min.', undefined, 'quota'], // Pi, ChatGPT
    ['429: {"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","param":null,"code":"insufficient_quota"}', undefined, 'quota'],
    ['400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}', undefined, 'quota'],
    ['400 {"type":"error","error":{"type":"billing_error","message":"Billing issue"}}', undefined, 'quota'],
    ['402: {"message":"Insufficient Balance","type":"unknown_error","param":null,"code":"invalid_request_error"}', undefined, 'quota'],
    ['429: {"type":"GoUsageLimitError","message":"Monthly usage limit reached"}', undefined, 'quota'],

    // auth
    ['401 {"type":"error","error":{"type":"authentication_error","message":"Invalid credential"}}', undefined, 'auth'], // local Pi session log
    ['401: {"type":"authentication_error","message":"Invalid credential"}', undefined, 'auth'], // local Pi session log
    ['401: {"message":"Incorrect API key provided: sk-abc***xyz.","type":"invalid_request_error","param":null,"code":"invalid_api_key"}', undefined, 'auth'],
    ['{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}', undefined, 'auth'],
    ['403 {"type":"error","error":{"type":"permission_error","message":"Your API key does not have permission to use the specified resource."}}', undefined, 'auth'],
    ['No API key found for conn-abc123.\n\nUse /login to log into a provider via OAuth or API key. See:\n  docs/providers.md\n  docs/models.md', undefined, 'auth'], // Pi
    ['Authentication failed for "conn-abc123". Credentials may have expired or network is unavailable. Run \'/login conn-abc123\' to re-authenticate.', undefined, 'auth'], // Pi
    ['No API key for provider: conn-abc123', undefined, 'auth'], // pi-ai
    ['This ChatGPT connection is not signed in.', 409, 'auth'], // chatgpt-backend.ts via http.ts
    ['The ChatGPT login has no account id. Sign in again.', undefined, 'auth'],
    ['Sign in or add an API key to "OpenAI" first.', 400, 'auth'], // connection-admin.ts
    ['Not authenticated', 401, 'auth'], // ONW routes
    ['Not authenticated - no token available', 401, 'auth'], // client api.ts

    // model_unavailable
    ['Choose a model for this session first.', undefined, 'model_unavailable'], // connections.ts
    ['This session\'s connection was deleted. Choose another model.', undefined, 'model_unavailable'],
    ['Model "gpt-5.5" is not available on connection "Work".', undefined, 'model_unavailable'],
    ['Model "GPT-5.5" is hidden. Show it in Settings > Connections first.', 400, 'model_unavailable'], // connection-admin.ts
    ['This connection no longer exists.', 400, 'model_unavailable'],
    ['No model selected.\n\nUse /login to log into a provider via OAuth or API key.', undefined, 'model_unavailable'], // Pi
    ['404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}', undefined, 'model_unavailable'],
    ['404: {"message":"The model `gpt-x` does not exist or you do not have access to it.","type":"invalid_request_error","param":null,"code":"model_not_found"}', undefined, 'model_unavailable'],

    // context_overflow: Pi's own examples (pi-ai utils/overflow.js)
    ['prompt is too long: 213462 tokens > 200000 maximum', undefined, 'context_overflow'],
    ['400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 213462 tokens > 200000 maximum"}}', undefined, 'context_overflow'],
    ['413 {"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}', undefined, 'context_overflow'],
    ['Your input exceeds the context window of this model', undefined, 'context_overflow'],
    ['Requested token count exceeds the model\'s maximum context length of 131072 tokens', undefined, 'context_overflow'],
    ['The input token count (1196265) exceeds the maximum number of tokens allowed (1048575)', undefined, 'context_overflow'],
    ['This endpoint\'s maximum context length is 65536 tokens. However, you requested about 70000 tokens', undefined, 'context_overflow'],

    // overloaded
    ['529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', undefined, 'overloaded'],
    ['500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', undefined, 'overloaded'],
    ['{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}', undefined, 'overloaded'],
    ['Request timed out.', undefined, 'overloaded'], // openai and Anthropic SDKs
    ['Codex SSE response headers timed out after 30000ms', undefined, 'overloaded'], // pi-ai
    ['Provider returned error', undefined, 'overloaded'],
    ['503 upstream connect error or disconnect/reset before headers', undefined, 'overloaded'],

    // network
    ['Failed to fetch', undefined, 'network'], // Chrome
    ['Load failed', undefined, 'network'], // Safari
    ['NetworkError when attempting to fetch resource.', undefined, 'network'], // Firefox
    ['The Internet connection appears to be offline.', undefined, 'network'],
    ['Connection error.', undefined, 'network'], // openai and Anthropic SDKs
    ['Connection error.: getaddrinfo ENOTFOUND api.openai.com', undefined, 'network'], // Pi's withCauseDetail
    ['fetch failed: connect ECONNREFUSED 127.0.0.1:11434', undefined, 'network'],
    ['terminated: other side closed', undefined, 'network'],
    ['Unknown error', 502, 'network'], // a proxy page instead of ONW's JSON

    // stream_interrupted: the reply had begun, so the link to ONW was not the problem
    ['Stream ended without finish_reason', undefined, 'stream_interrupted'], // OpenAI-compatible providers
    ['Anthropic stream ended before message_stop', undefined, 'stream_interrupted'], // pi-ai
    ['stream disconnected before completion: error decoding response body', undefined, 'stream_interrupted'], // Codex
    ['upstream_stream_read_error', undefined, 'stream_interrupted'],
    ['503 Service Unavailable: Stream ended without finish_reason', undefined, 'overloaded'], // the provider's own failure says more

    // unknown
    [null, undefined, 'unknown'],
    ['', 500, 'unknown'],
    ['Internal server error', 500, 'unknown'], // ONW's own failure, not the provider's
    ['Agent session not found', 404, 'unknown'],
    ['This session has nothing to compact yet.', 400, 'unknown'],
    ['Agent session is not running.', 409, 'unknown'], // steer route
    ['No active agent turn is available.', 409, 'unknown'],
    ['The run was stopped.', undefined, 'unknown'],
    ['Attach up to 10 unique PDF, TXT, MD, DOC, DOCX, or JSON file names.', 400, 'unknown'],
]

test('Agent errors are sorted by what the author can do about them', () => {
    for (const [detail, status, expected] of cases) {
        assert.equal(classifyAgentError(detail, status), expected, `${JSON.stringify(detail)} (${status ?? 'no status'})`)
    }
})

test('only the browser\'s own fetch failures count as a lost connection to ONW', () => {
    for (const detail of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'The Internet connection appears to be offline.']) {
        assert.equal(isBrowserFetchFailure(detail), true, detail)
    }
    for (const detail of ['Connection error.', 'fetch failed: connect ECONNREFUSED 127.0.0.1:443', 'Could not reach the provider: connect ETIMEDOUT', '', null, undefined]) {
        assert.equal(isBrowserFetchFailure(detail), false, String(detail))
    }
})
