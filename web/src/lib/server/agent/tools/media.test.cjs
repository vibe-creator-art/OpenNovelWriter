/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader, createSessionWorkspace, createToolRunner } = require('./test-harness.cjs')

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function imageSession(t, modelId, signedIn = false) {
    const { context, cwd, artifacts } = createSessionWorkspace(t)
    const connection = { baseUrl: 'https://images.example/v1' }
    const db = {
        agentSession: { findFirst: async () => ({ connectionId: 'preferred' }) },
        modelPurpose: { findUnique: async () => ({ connection, modelId }) },
    }
    const mocks = {
        '@/lib/db': { getPrismaClient: () => db },
        '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: () => cwd },
        '@/lib/server/model-purposes': { resolveModelPurpose: async () => ({ ...connection, modelId, apiKey: 'test' }) },
        '@/lib/server/agent/chatgpt-backend': {
            selectChatGptConnection: async (_owner, preferred) => signedIn ? { id: preferred } : null,
            generateChatGptImage: async ({ connectionId }, request) => {
                assert.equal(connectionId, 'preferred')
                assert.equal(request.size, 'auto')
                assert.equal(request.quality, 'auto')
                return { bytes: Buffer.from(png, 'base64'), quality: 'medium', revisedPrompt: null }
            },
        },
        '@earendil-works/pi-coding-agent': { resizeImage: async () => null },
    }
    const load = createLoader({ mocks, real: ['@/lib/server/image-models'] })
    const images = mocks['@/lib/server/gpt-image'] = load('lib/server/gpt-image.ts')
    context.imageTools = await images.loadImageToolConfig(context.ownerId)
    const runner = createToolRunner(load, context, load('lib/server/agent/tools/media.ts').createMediaTools)
    const requests = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body) })
        if (url.endsWith(':generateContent')) {
            return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] })
        }
        if (url.endsWith('/multimodal-generation/generation')) {
            return Response.json({ output: { choices: [{ message: { content: [{ image: 'data:image/png;base64,' + png }] } }] } })
        }
        return Response.json({ data: [{ b64_json: png }] })
    })
    return {
        artifacts, requests,
        fields: runner.tool('generate_images').parameters.properties,
        generate: (args) => runner.call('generate_images', args),
    }
}

test('Agnes uses size tiers, ratio and base64 for generation and reference edits', async (t) => {
    const { fields, requests, generate, artifacts } = await imageSession(t, 'agnes-image-2.5-flash')
    assert.deepEqual(fields.size.enum, ['1K', '2K', '3K', '4K'])
    assert.ok(fields.ratio.enum.includes('3:4'))
    for (const key of ['mask', 'quality', 'outputFormat', 'moderation', 'inputFidelity']) assert.equal(fields[key], undefined)
    await assert.rejects(generate({ directoryPath: 'artifacts/bad', prompt: 'Moon', size: 'auto' }), /Invalid size/)
    const result = await generate({ directoryPath: 'artifacts/cover', id: 'moon', prompt: 'Moon', ratio: '3:4' })
    assert.equal(result.backend, 'api')
    assert.equal(requests[0].url, 'https://images.example/v1/images/generations')
    assert.deepEqual(requests[0].body, { model: 'agnes-image-2.5-flash', prompt: 'Moon', size: '1K', ratio: '3:4', return_base64: true })
    fs.writeFileSync(path.join(artifacts, 'job.json'), JSON.stringify({
        size: '2K', ratio: '16:9', items: [{ prompt: 'Blue', images: ['cover/moon.png'] }, { prompt: 'Red', ratio: '1:1' }],
    }))
    const batch = await generate({ directoryPath: 'artifacts/batch', jobPath: 'artifacts/job.json' })
    assert.equal(batch.imageCount, 2)
    assert.equal(requests[1].url, requests[0].url)
    assert.deepEqual(requests[1].body, {
        model: 'agnes-image-2.5-flash', prompt: 'Blue', size: '2K', ratio: '16:9',
        extra_body: { image: ['data:image/png;base64,' + png], response_format: 'b64_json' },
    })
    assert.equal(requests[2].body.ratio, '1:1')
})

test('ChatGPT stays first while an explicit API call uses the selected image model', async (t) => {
    const { fields, requests, generate } = await imageSession(t, 'agnes-image-2.5-flash', true)
    assert.ok(fields.quality && fields.ratio)
    assert.equal((await generate({ directoryPath: 'artifacts/first', prompt: 'Cat' })).backend, 'chatgpt')
    assert.equal(requests.length, 0)
    assert.equal((await generate({ directoryPath: 'artifacts/api', prompt: 'Cat', backend: 'api', ratio: '4:3' })).backend, 'api')
    assert.equal(requests[0].body.ratio, '4:3')
    assert.equal(requests[0].body.quality, undefined)
})

test('pi-image-gen sends Gemini controls to the selected connection and returns an ONW gallery', async (t) => {
    const { fields, requests, generate, artifacts } = await imageSession(t, 'gemini-3-pro-image')
    assert.ok(fields.aspectRatio && fields.imageSize)
    for (const key of ['quality', 'size', 'image', 'outputDir', 'filename', 'resize']) assert.equal(fields[key], undefined)
    const result = await generate({ directoryPath: 'artifacts/sky', prompt: 'Sky', id: 'blue', aspectRatio: '16:9', imageSize: '2K' })
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, 'https://images.example/v1/models/gemini-3-pro-image:generateContent')
    assert.equal(requests[0].headers.get('x-goog-api-key'), 'test')
    assert.deepEqual(requests[0].body.generationConfig.imageConfig, { aspectRatio: '16:9', imageSize: '2K' })
    assert.equal(result.items[0].ref, 'image:sky/manifest.json#blue')
    assert.equal(fs.readFileSync(path.join(artifacts, 'sky/blue.png')).toString('base64'), png)
    assert.deepEqual(fs.readdirSync(artifacts), ['sky'])
})

test('Qwen advertises its own size and seed controls without GPT fields', async (t) => {
    const { fields, requests, generate } = await imageSession(t, 'qwen-image-3.0')
    assert.match(fields.size.description, /2048\*2048/)
    assert.ok(fields.seed && fields.negativePrompt)
    assert.equal(fields.quality, undefined)
    await generate({ directoryPath: 'artifacts/qwen', prompt: 'Sky', size: '1024*1024', seed: 40, negativePrompt: 'rain' })
    assert.equal(requests[0].body.parameters.size, '1024*1024')
    assert.equal(requests[0].body.parameters.seed, 40)
    assert.equal(requests[0].body.parameters.negative_prompt, 'rain')
})

test('GPT Image API retains file references and sends model-specific controls', async (t) => {
    const { fields, requests, generate } = await imageSession(t, 'openai/gpt-image-2.6-sunburst')
    assert.ok(fields.complexity)
    await generate({ directoryPath: 'artifacts/gpt', prompt: 'Sky', images: [{ fileId: 'file-1' }], complexity: 'high' })
    assert.equal(requests[0].url, 'https://images.example/v1/images/edits')
    assert.equal(requests[0].body.complexity, 'high')
    assert.deepEqual(requests[0].body.images, [{ file_id: 'file-1' }])
})

test('a GPT Image id the catalog does not know keeps every GPT Image control', async (t) => {
    const { fields, requests, generate } = await imageSession(t, 'gpt-image-2.5')
    assert.deepEqual(fields.quality.enum, ['auto', 'low', 'medium', 'high', 'xhigh', 'max'])
    await generate({ directoryPath: 'artifacts/max', prompt: 'Sky', quality: 'max', background: 'transparent' })
    assert.equal(requests[0].url, 'https://images.example/v1/images/generations')
    assert.equal(requests[0].body.quality, 'max')
    assert.equal(requests[0].body.background, 'transparent')
})

test('a batch asking for what the model cannot do stops before anything is generated', async (t) => {
    const { requests, generate, artifacts } = await imageSession(t, 'gemini-3-pro-image')
    const job = (options) => fs.writeFileSync(path.join(artifacts, 'job.json'), JSON.stringify({ ...options, items: [{ prompt: 'Idle' }, { prompt: 'Run' }] }))
    job({ size: '1536x1024', outputFormat: 'png', background: 'transparent' })
    await assert.rejects(generate({ directoryPath: 'artifacts/pet', jobPath: 'artifacts/job.json' }), /gemini-3-pro-image does not support size, background, outputFormat\. It takes: .*aspectRatio/)
    assert.equal(requests.length, 0)
    // What every model does anyway is no reason to refuse.
    job({ n: 1, quality: 'auto', aspectRatio: '3:2' })
    assert.equal((await generate({ directoryPath: 'artifacts/rows', jobPath: 'artifacts/job.json' })).imageCount, 2)
})

test('an error of the image service is reported in its own words', async (t) => {
    const { generate, artifacts } = await imageSession(t, 'gemini-3-pro-image')
    t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { message: 'Quota used up' } }, { status: 400 }))
    await assert.rejects(generate({ directoryPath: 'artifacts/refused', prompt: 'Sky' }), /Image provider returned HTTP 400: .*Quota used up/)
    assert.deepEqual(fs.readdirSync(artifacts), [])
})
