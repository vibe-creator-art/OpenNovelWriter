/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

/** A PNG header the size check can read (the service decides the real size, V4). */
function png(width, height, alpha = false) {
    const bytes = Buffer.alloc(33)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes, 0)
    bytes.writeUInt32BE(13, 8)
    bytes.write('IHDR', 12, 'ascii')
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    bytes[24] = 8
    bytes[25] = alpha ? 6 : 2
    return bytes
}

const state = { signedIn: [], sessionConnectionId: null, apiConfigured: false, purposeError: null, calls: [] }

const images = createLoader({
    mocks: {
        '@/lib/db': {
            getPrismaClient: () => ({ agentSession: { findFirst: async () => ({ connectionId: state.sessionConnectionId }) } }),
        },
        '@/lib/server/agent/chatgpt-backend': {
            selectChatGptConnection: async (_owner, preferred) =>
                state.signedIn.find((connection) => connection.id === preferred) ?? state.signedIn[0] ?? null,
            generateChatGptImage: async (input, request) => {
                state.calls.push({ connectionId: input.connectionId, request })
                return { bytes: png(1536, 1024), revisedPrompt: 'revised', size: '1536x1024', quality: 'high', action: 'generate' }
            },
        },
        '@/lib/server/model-purposes': {
            resolveModelPurpose: async (_db, _owner, purpose) => {
                assert.equal(purpose, 'image')
                if (state.purposeError) throw new Error(state.purposeError)
                if (!state.apiConfigured) return null
                return { apiKey: 'k', baseUrl: 'http://127.0.0.1:1', modelId: 'gpt-image-2.5', format: 'openai' }
            },
        },
    },
    real: ['@/lib/server/agent-session-workspace', '@/lib/server/image-models'],
})('lib/server/gpt-image.ts')

function reset() {
    state.signedIn = []
    state.sessionConnectionId = null
    state.apiConfigured = false
    state.purposeError = null
    state.calls = []
}

test('auto prefers the ChatGPT subscription, the session\'s own connection first; nothing falls back silently', async () => {
    reset()
    const resolve = (backend) => images.resolveImageBackend({ ownerId: 'o', sessionId: 's', backend })

    await assert.rejects(resolve('auto'), /No image service is available.*Settings > Connections.*Settings > Model usage/)
    state.apiConfigured = true
    const api = await resolve('auto')
    assert.equal(api.kind, 'api')
    assert.equal(api.model, 'gpt-image-2.5', 'the image model comes from the image purpose')
    await assert.rejects(resolve('chatgpt'), /No ChatGPT connection is signed in\. Sign in under Settings > Connections/)

    state.signedIn = [{ id: 'first', name: 'A' }, { id: 'second', name: 'B' }]
    state.sessionConnectionId = 'second'
    const backend = await resolve('auto')
    assert.equal(backend.kind, 'chatgpt')
    assert.equal((await resolve('api')).kind, 'api', 'the user can ask for the API')

    state.apiConfigured = false
    await assert.rejects(resolve('api'), /No image model is configured\. Choose an image model under Settings > Model usage/)

    state.signedIn = []
    state.purposeError = 'Connection "Relay" can no longer be used for image generation.'
    await assert.rejects(resolve('auto'), /can no longer be used for image generation/, 'a broken image model is reported, not hidden')
})

test('the ChatGPT backend makes one request per image and reports the real size', async () => {
    reset()
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-chatgpt-image-'))
    const previous = process.env.OPENNOVELWRITER_DATA_DIR
    process.env.OPENNOVELWRITER_DATA_DIR = dataDir
    try {
        const artifactsRoot = path.join(dataDir, 'agent', 'sessions', 'o', 's', 'artifacts')
        await fs.mkdir(path.join(artifactsRoot, 'inputs'), { recursive: true })
        await fs.writeFile(path.join(artifactsRoot, 'inputs', 'hero.png'), png(512, 512))
        await fs.writeFile(path.join(artifactsRoot, 'inputs', 'mask.png'), png(512, 512, true))

        const backend = images.createChatGptImageBackend('o', 'conn-1')
        const { result, outputs } = await images.generateImageArtifacts({
            ownerId: 'o',
            sessionId: 's',
            directoryPath: path.join(artifactsRoot, 'images', 'hero'),
            batch: images.normalizeImageDirect({ id: 'hero', prompt: 'A wide portrait', size: '1024x1024', n: 2, images: ['inputs/hero.png'] }),
        }, backend)

        assert.equal(state.calls.length, 2)
        assert.equal(state.calls[0].connectionId, 'conn-1')
        assert.equal(state.calls[0].request.size, '1024x1024', 'the requested size is still sent')
        assert.match(String(state.calls[0].request.images[0]), /^data:image\/png;base64,/)
        assert.equal(result.backend, 'chatgpt')
        assert.deepEqual(result.items.map((item) => [item.id, item.size, item.quality]), [['hero-v1', '1536x1024', 'high'], ['hero-v2', '1536x1024', 'high']])
        assert.equal(outputs.length, 2)
        assert.equal(outputs[0].mimeType, 'image/png')
        assert.ok(result.notes.some((note) => /do not regenerate because of size/.test(note)))
        assert.ok(!result.notes.some((note) => /mask/.test(note)))
        const manifest = JSON.parse(await fs.readFile(path.join(artifactsRoot, 'images', 'hero', 'manifest.json'), 'utf8'))
        assert.equal(manifest.backend, 'chatgpt')
        assert.equal(manifest.items[0].requestedSize, '1024x1024')
        assert.equal(manifest.items[0].size, '1536x1024')
        assert.equal(manifest.items[0].revisedPrompt, 'revised')

        const masked = await images.generateImageArtifacts({
            ownerId: 'o',
            sessionId: 's',
            directoryPath: path.join(artifactsRoot, 'images', 'masked'),
            batch: images.normalizeImageDirect({ prompt: 'Change the sky', images: ['inputs/hero.png'], mask: 'inputs/mask.png' }),
        }, backend)
        assert.match(String(state.calls[2].request.mask), /^data:image\/png;base64,/)
        assert.ok(masked.result.notes.some((note) => /does not follow masks strictly/.test(note)))

        await assert.rejects(images.generateImageArtifacts({
            ownerId: 'o',
            sessionId: 's',
            directoryPath: path.join(artifactsRoot, 'images', 'file-id'),
            batch: images.normalizeImageDirect({ prompt: 'Edit', images: [{ fileId: 'file-1' }] }),
        }, backend), /File IDs only work with the image API/)
    } finally {
        if (previous === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = previous
        await fs.rm(dataDir, { recursive: true, force: true })
    }
})
