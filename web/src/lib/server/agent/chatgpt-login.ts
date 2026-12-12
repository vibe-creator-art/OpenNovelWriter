/**
 * ChatGPT sign-in for a connection (plan §5.4, V2), through Pi's openai-codex OAuth flow.
 * A login can take up to 15 minutes (device code), so it runs as a job the settings page polls.
 * - device code: the page shows the code and the verification link;
 * - browser: the page opens the authorization link. Pi waits for the redirect on port 1455 of the
 *   ONW host; when ONW runs elsewhere (a VPS), the user pastes the redirected URL back instead.
 */
import { randomUUID } from 'node:crypto'

import type { AuthInteraction, AuthPrompt, Credential } from '@earendil-works/pi-ai'

import type { ChatGptLoginMethod, ChatGptLoginStatus } from '@/lib/agent-models'
import { getPrismaClient } from '@/lib/db'
import { forgetChatGptUsage, readChatGptClaims } from '@/lib/server/agent/chatgpt-backend'
import { getConnectionProviderId, getUserModelRuntime } from '@/lib/server/agent/connections'

const prisma = getPrismaClient({ ensureModel: 'agentConnection' })

type LoginJob = ChatGptLoginStatus & {
    ownerId: string
    connectionId: string
    controller: AbortController
    submitCode: ((code: string) => void) | null
}

/** Finished jobs stay readable this long, so the page sees how its last login ended. */
const FINISHED_JOB_TTL_MS = 10 * 60 * 1000

const jobsKey = Symbol.for('openNovelWriter.chatGptLogins')
const jobsState = globalThis as typeof globalThis & { [jobsKey]?: Map<string, LoginJob> }
const jobs = jobsState[jobsKey] ??= new Map<string, LoginJob>()

function snapshot(job: LoginJob): ChatGptLoginStatus {
    return {
        id: job.id,
        method: job.method,
        state: job.state,
        deviceCode: job.deviceCode,
        authUrl: job.authUrl,
        acceptsCode: job.acceptsCode,
        error: job.error,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
    }
}

function isRunning(job: LoginJob) {
    return job.state === 'starting' || job.state === 'waiting'
}

/** The connection's current or last login, if any. */
export function getChatGptLogin(connectionId: string): ChatGptLoginStatus | null {
    const job = jobs.get(connectionId)
    if (!job) return null
    if (!isRunning(job) && job.finishedAt && Date.now() - job.finishedAt > FINISHED_JOB_TTL_MS) {
        jobs.delete(connectionId)
        return null
    }
    return snapshot(job)
}

/** Start signing the connection in; a login already running for it is cancelled first. */
export async function startChatGptLogin(input: { ownerId: string; connectionId: string; method: ChatGptLoginMethod }) {
    cancelChatGptLogin(input.connectionId)
    const runtime = await getUserModelRuntime(input.ownerId)
    const job: LoginJob = {
        id: randomUUID(),
        ownerId: input.ownerId,
        connectionId: input.connectionId,
        method: input.method,
        state: 'starting',
        deviceCode: null,
        authUrl: null,
        acceptsCode: false,
        error: null,
        startedAt: Date.now(),
        finishedAt: null,
        controller: new AbortController(),
        submitCode: null,
    }
    jobs.set(input.connectionId, job)

    const interaction: AuthInteraction = {
        signal: job.controller.signal,
        prompt: (prompt) => answerPrompt(job, prompt),
        notify: (event) => {
            if (event.type === 'device_code') {
                job.deviceCode = {
                    userCode: event.userCode,
                    verificationUri: event.verificationUri,
                    expiresAt: event.expiresInSeconds ? Date.now() + event.expiresInSeconds * 1000 : null,
                }
                job.state = 'waiting'
            } else if (event.type === 'auth_url') {
                job.authUrl = event.url
                job.state = 'waiting'
            }
        },
    }

    void runtime.login(getConnectionProviderId(input.connectionId), 'oauth', interaction)
        .then((credential) => finishSignedIn(job, credential))
        .catch((error: unknown) => finishFailed(job, error))
    return snapshot(job)
}

function answerPrompt(job: LoginJob, prompt: AuthPrompt): Promise<string> {
    if (prompt.type === 'select') {
        const option = prompt.options.find((item) => item.id === job.method)
        if (!option) return Promise.reject(new Error(`Pi does not offer the ${job.method} login method.`))
        return Promise.resolve(option.id)
    }
    if (prompt.type === 'manual_code') {
        return new Promise<string>((resolve, reject) => {
            job.acceptsCode = true
            job.submitCode = (code) => {
                job.acceptsCode = false
                job.submitCode = null
                resolve(code)
            }
            const abort = () => {
                job.acceptsCode = false
                job.submitCode = null
                reject(new Error('Login cancelled.'))
            }
            // Pi aborts the prompt when the browser redirect arrives first.
            prompt.signal?.addEventListener('abort', abort, { once: true })
            job.controller.signal.addEventListener('abort', abort, { once: true })
        })
    }
    return Promise.reject(new Error(`Unsupported login prompt: ${prompt.type}`))
}

async function finishSignedIn(job: LoginJob, credential: Credential) {
    const claims = credential.type === 'oauth' ? readChatGptClaims(credential.access) : { email: null, plan: null }
    forgetChatGptUsage(job.connectionId)
    await prisma.agentConnection.update({
        where: { id: job.connectionId },
        data: { authStatus: 'authenticated', accountEmail: claims.email, accountPlan: claims.plan, lastAuthError: null },
    }).catch(() => undefined)
    job.state = 'succeeded'
    job.finishedAt = Date.now()
    job.acceptsCode = false
}

async function finishFailed(job: LoginJob, error: unknown) {
    job.finishedAt = Date.now()
    job.acceptsCode = false
    if (job.controller.signal.aborted) {
        job.state = 'cancelled'
        return
    }
    job.state = 'failed'
    job.error = error instanceof Error ? error.message : String(error)
    // A failed attempt leaves an earlier login in place; only the error is recorded.
    await prisma.agentConnection.update({
        where: { id: job.connectionId },
        data: { lastAuthError: job.error },
    }).catch(() => undefined)
}

/** Hand the pasted redirect URL (or authorization code) to a browser login waiting for it. */
export function submitChatGptLoginCode(connectionId: string, code: string) {
    const job = jobs.get(connectionId)
    if (!job?.submitCode) return false
    job.submitCode(code.trim())
    return true
}

export function cancelChatGptLogin(connectionId: string) {
    const job = jobs.get(connectionId)
    if (!job || !isRunning(job)) return
    job.controller.abort()
}

/** Sign the connection out: drop its Pi credential. */
export async function signOutChatGpt(ownerId: string, connectionId: string) {
    cancelChatGptLogin(connectionId)
    jobs.delete(connectionId)
    const runtime = await getUserModelRuntime(ownerId)
    await runtime.logout(getConnectionProviderId(connectionId))
    forgetChatGptUsage(connectionId)
    await prisma.agentConnection.update({
        where: { id: connectionId },
        data: { authStatus: 'unauthenticated', accountEmail: null, accountPlan: null, lastAuthError: null },
    })
}

/** Forget a deleted connection's login job and credential. */
export async function forgetChatGptLogin(ownerId: string, connectionId: string) {
    cancelChatGptLogin(connectionId)
    jobs.delete(connectionId)
    forgetChatGptUsage(connectionId)
    const runtime = await getUserModelRuntime(ownerId)
    await runtime.logout(getConnectionProviderId(connectionId)).catch(() => undefined)
}
