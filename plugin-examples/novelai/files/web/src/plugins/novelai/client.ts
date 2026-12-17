import JSZip from 'jszip'

import type { NaiRequestBody } from './generate-request'

/**
 * A small client for NovelAI's image service (https://image.novelai.net/docs). It never sends a
 * request a second time by itself: NovelAI wants a person behind every generation, and one that
 * failed may still have been charged.
 */
const NAI_HOST = 'https://image.novelai.net'
const GENERATION_TIMEOUT_MS = 300_000
const LOOKUP_TIMEOUT_MS = 30_000

/** NovelAI answered with an error, so it made no image. */
export class NaiError extends Error {
    constructor(message: string, readonly status: number) {
        super(message)
    }
}

type NaiCall = { apiKey: string; signal?: AbortSignal }

export type NaiImage = { name: string; bytes: Buffer }

/** Send one picture job and return the pictures of its ZIP answer, in order. */
export async function requestNaiImages(call: NaiCall, path: string, body: NaiRequestBody): Promise<NaiImage[]> {
    const bytes = await naiFetch(call, path, { method: 'POST', body: formData(body) }, GENERATION_TIMEOUT_MS)
    if (isImage(bytes)) return [{ name: 'image', bytes }]
    const zip = await JSZip.loadAsync(bytes).catch(() => null)
    const files = await Promise.all(Object.values(zip?.files ?? {}).map(async (file) => ({ name: file.name, bytes: await file.async('nodebuffer') })))
    const images = files.filter((file) => isImage(file.bytes))
    if (images.length === 0) throw new Error('NovelAI answered without an image.')
    return images
}

/** Vibe Transfer needs a picture in the form this returns. Each encoding costs 2 Anlas. */
export async function encodeNaiVibe(call: NaiCall, input: { image: Buffer; model: string; informationExtracted: number }): Promise<Buffer> {
    const body = {
        json: { image: 'image', model: input.model, information_extracted: input.informationExtracted },
        images: new Map([['image', input.image]]),
    }
    return naiFetch(call, '/ai/encode-vibe', { method: 'POST', body: formData(body) }, GENERATION_TIMEOUT_MS)
}

export async function suggestNaiTags(call: NaiCall, input: { model: string; prompt: string; language: 'en' | 'jp' }) {
    const query = new URLSearchParams({ model: input.model, prompt: input.prompt, lang: input.language })
    const bytes = await naiFetch(call, `/ai/generate-image/suggest-tags?${query}`, {}, LOOKUP_TIMEOUT_MS)
    const { tags = [] } = JSON.parse(bytes.toString('utf8')) as { tags?: Array<{ tag: string; count: number }> }
    return tags.map(({ tag, count }) => ({ tag, count }))
}

const TIERS = ['free', 'Tablet', 'Scroll', 'Opus'] as const

export type NaiAccount = {
    plan: (typeof TIERS)[number]
    active: boolean
    expiresAt: string | null
    anlas: number
    /** How much of the Opus allowance for V5 is left, in percent; null without one. */
    opusUsageLeft: number | null
}

/** The plan and balance behind a key. Makes no image, so it also serves to check a key. */
export async function fetchNaiAccount(call: NaiCall): Promise<NaiAccount> {
    const bytes = await naiFetch(call, '/user/subscription', {}, LOOKUP_TIMEOUT_MS)
    const data = JSON.parse(bytes.toString('utf8')) as {
        tier?: number
        active?: boolean
        expiresAt?: number
        trainingStepsLeft?: { fixedTrainingStepsLeft?: number; purchasedTrainingSteps?: number }
        usage?: { percent?: number }
    }
    const steps = data.trainingStepsLeft
    return {
        plan: TIERS[data.tier ?? 0] ?? 'free',
        active: data.active === true,
        expiresAt: data.expiresAt ? new Date(data.expiresAt * 1000).toISOString() : null,
        // NovelAI's API still calls Anlas by their first use, training steps.
        anlas: (steps?.fixedTrainingStepsLeft ?? 0) + (steps?.purchasedTrainingSteps ?? 0),
        opusUsageLeft: typeof data.usage?.percent === 'number' ? data.usage.percent : null,
    }
}

function formData({ json, images }: NaiRequestBody) {
    const form = new FormData()
    for (const [name, bytes] of images) form.append(name, new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'blob')
    form.append('request', new Blob([JSON.stringify(json)], { type: 'application/json' }), 'blob')
    return form
}

/** The answer's body, or an error that says in plain words what went wrong. */
async function naiFetch({ apiKey, signal }: NaiCall, path: string, init: RequestInit, timeoutMs: number): Promise<Buffer> {
    const timeout = AbortSignal.timeout(timeoutMs)
    let response: Response
    let bytes: Buffer
    try {
        response = await fetch(NAI_HOST + path, {
            ...init,
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
        bytes = Buffer.from(await response.arrayBuffer())
    } catch (error) {
        if (signal?.aborted) throw error
        if (timeout.aborted) throw new Error(`NovelAI did not answer within ${timeoutMs / 1000} seconds.`)
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : ''
        throw new Error(`Could not reach NovelAI${cause ? `: ${cause}` : '.'}`)
    }
    if (!response.ok) throw naiError(response.status, bytes.toString('utf8'))
    return bytes
}

function naiError(status: number, body: string) {
    let detail = body.slice(0, 500)
    try {
        const { message } = JSON.parse(body) as { message?: unknown }
        if (typeof message === 'string') detail = message
    } catch {
        // Not JSON: the start of the answer has to do.
    }
    const said = detail ? ` NovelAI says: ${detail}` : ''
    // Trial images need the human check of novelai.net, so they cannot be drawn from here.
    if (status === 403 && /captcha/i.test(detail)) {
        return new NaiError(`NovelAI's free trial works only on novelai.net. Drawing from OpenNovelWriter needs a subscription.${said}`, status)
    }
    switch (status) {
        case 401: return new NaiError(`NovelAI does not accept the saved key.${said}`, status)
        case 402: return new NaiError(`The NovelAI account has too few Anlas, or no subscription, for this.${said}`, status)
        case 429: return new NaiError(`NovelAI is still busy with another image of this account, or got too many requests.${said}`, status)
        default: return new NaiError(`NovelAI answered with HTTP ${status}.${said}`, status)
    }
}

function isImage(bytes: Buffer) {
    return bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        || bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
        || (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
}
