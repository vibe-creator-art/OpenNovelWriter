/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const sharp = require('sharp')
const JSZip = require('jszip')
const { createLoader, createSessionWorkspace } = require('../../lib/server/agent/tools/test-harness.cjs')

const picture = (width, height, background = '#336699') => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()

async function naiSession(t, { key = 'test-key', respond } = {}) {
    const { context, cwd, artifacts } = createSessionWorkspace(t)
    // The tools remember jobs by session, and every test is a session of its own.
    context.sessionId = path.basename(cwd)
    const mocks = {
        '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: () => cwd },
        '@/plugins/novelai/key': { loadNaiKey: async () => key },
        '@earendil-works/pi-coding-agent': { resizeImage: async () => null },
    }
    const load = createLoader({ mocks, real: ['@/lib/server/image-models', ...['client', 'generate-request', 'images', 'models'].map((name) => `@/plugins/novelai/${name}`)] })
    // Loaded here rather than by name, so that they see the mocks too.
    for (const name of ['lib/server/agent/tools/context', 'lib/server/gpt-image', 'plugins/novelai/tools']) mocks[`@/${name}`] = load(`${name}.ts`)

    const branch = [{ type: 'message', id: 'm1', message: { role: 'user' } }, { type: 'message', id: 'a1', message: { role: 'assistant' } }]
    const tools = new Map()
    load('plugins/novelai/extension.ts').createNovelAiExtension(context)({ registerTool: (tool) => tools.set(tool.name, tool) })
    const piContext = { sessionManager: { getBranch: () => branch } }
    const call = async (name, args) => JSON.parse((await tools.get(name).execute('call', args, undefined, undefined, piContext)).content[0].text)
    const fail = (name, args) => call(name, args).then(() => { throw new Error(`${name} should have failed`) }, (error) => error.message)
    const png = await picture(832, 1216)
    const requests = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const form = init.body
        const request = form ? JSON.parse(await form.get('request').text()) : null
        requests.push({ path: url.replace('https://image.novelai.net', ''), request, parts: form ? [...form.keys()] : [], form })
        const answer = respond?.(requests.at(-1), requests.length)
        if (answer) return answer
        if (url.endsWith('/ai/encode-vibe')) return new Response(Buffer.from('encoded'))
        const zip = new JSZip()
        if (url.endsWith('/ai/remove-background')) zip.file('draft.png', await picture(8, 8))
        zip.file('image.png', png)
        return new Response(await zip.generateAsync({ type: 'uint8array' }), { status: 201 })
    })
    let next = 0
    const generate = (args, name = 'nai_generate_image') => [name, { directoryPath: `artifacts/images/${next += 1}`, ...(name === 'nai_generate_image' ? { prompt: '1girl' } : {}), ...args }]
    return {
        artifacts, requests, branch, tools,
        call: (...args) => call(...generate(...args)),
        fail: (...args) => fail(...generate(...args)),
        lookup: (args) => call('nai_lookup', args),
        newMessage: () => branch.push({ type: 'message', id: `m${branch.length}`, message: { role: 'user' } }),
    }
}

test('the tools wait to be loaded through tool_search', async (t) => {
    const { tools } = await naiSession(t)
    assert.deepEqual([...tools.keys()], ['nai_generate_image', 'nai_edit_image', 'nai_lookup'])
    for (const tool of tools.values()) {
        assert.equal(tool.exposure, 'deferred', tool.name)
        assert.match(tool.description, /关键词：NovelAI/, tool.name)
    }
})

test('one image with the defaults is saved as a gallery', async (t) => {
    const session = await naiSession(t)
    const result = await session.call({ title: '雨夜', characters: [{ prompt: 'girl, red hair' }] })
    assert.equal(result.backend, 'api')
    assert.equal(result.model, 'nai-diffusion-5-full')
    assert.equal(result.suggestedLink, '[雨夜](image:images/1/manifest.json)')
    const [{ path: url, request, parts }] = session.requests
    assert.equal(url, '/ai/generate-image')
    assert.deepEqual(parts, ['request'])
    const { width, height, steps, seed } = request.parameters
    assert.deepEqual([width, height, steps, seed], [832, 1216, 28, result.seed])
    const manifest = JSON.parse(fs.readFileSync(path.join(session.artifacts, 'images/1/manifest.json'), 'utf8'))
    assert.equal(manifest.model, 'nai-diffusion-5-full')
    assert.equal(manifest.items[0].prompt, '1girl\n| girl, red hair')
    assert.ok(!JSON.stringify(manifest).includes('test-key') && !JSON.stringify(result).includes('test-key'))
})

test('each author message gets one image', async (t) => {
    const session = await naiSession(t)
    await session.call({})
    // The model answering, or a run that goes on after a retry, is no new message.
    session.branch.push({ type: 'message', id: 'a2', message: { role: 'assistant' } }, { type: 'custom_message', id: 'c1' })
    assert.match(await session.fail({ prompt: 'another' }), /once per message.*banned/s)
    assert.equal(session.requests.length, 1)
    // The finished image may still be processed, once for each kind of edit.
    const image = { path: 'artifacts/images/1/image.png' }
    await session.call({ ...image, operation: 'remove_background' }, 'nai_edit_image')
    await session.call({ ...image, operation: 'upscale' }, 'nai_edit_image')
    assert.match(await session.fail({ ...image, operation: 'upscale' }, 'nai_edit_image'), /once per message/)
    session.newMessage()
    await session.call({ prompt: 'another' })
    assert.equal(session.requests.length, 4)
})

test('a request NovelAI refused may be sent again; one that broke off may not', async (t) => {
    const session = await naiSession(t, {
        respond(_request, count) {
            if (count === 1) return Response.json({ message: 'Concurrent generation is locked' }, { status: 429 })
            if (count === 2) throw new TypeError('fetch failed')
        },
    })
    assert.match(await session.fail({}), /busy.*Concurrent generation is locked/)
    assert.match(await session.fail({}), /Could not reach NovelAI/)
    assert.match(await session.fail({}), /once per message/)
    assert.equal(session.requests.length, 2)
    assert.ok(!fs.existsSync(path.join(session.artifacts, 'images/1')), 'nothing is saved')
})

test('mistakes are told before anything is sent', async (t) => {
    const session = await naiSession(t)
    fs.writeFileSync(path.join(session.artifacts, 'a.png'), await picture(832, 1216))
    const base = { path: 'artifacts/a.png' }
    const area = { x: 0.1, y: 0.1, width: 0.3, height: 0.3 }
    const cases = [
        [{ size: '800x600' }, /multiples of 64/],
        [{ size: '4096x4096' }, /at most/],
        [{ model: 'nai-diffusion-5-full-medium', steps: 20 }, /takes no steps/],
        [{ model: 'nai-diffusion-5-full-medium', references: [base] }, /takes no references/],
        [{ model: 'nai-diffusion-4-5-full', references: [{ ...base, type: 'outfit' }] }, /need a V5 model/],
        [{ model: 'nai-diffusion-4-5-full', characters: Array(7).fill({ prompt: 'girl' }) }, /at most 6/],
        [{ model: 'nai-diffusion-4-5-curated', negativePreset: 'furry' }, /no negativePreset/],
        [{ references: [{ ...base, fidelity: 0.5 }] }, /no fidelity/],
        [{ vibes: [base] }, /no Vibe Transfer/],
        [{ base: { ...base, areas: [area] }, references: [base] }, /cannot repaint with references/],
        [{ base: { ...base, areas: [area] }, size: '1216x832' }, /keep the shape/],
        [{ base: { ...base, areas: [{ ...area, width: 0 }] } }, /rectangle inside the image/],
        [{ base: { path: '../outside.png' } }, /does not exist|must be inside/],
    ]
    for (const [args, message] of cases) assert.match(await session.fail(args), message, JSON.stringify(args))
    assert.match(await session.fail({ ...base, operation: 'emotion' }, 'nai_edit_image'), /emotion goes with/)
    assert.match(await session.fail({ ...base, operation: 'sketch', prompt: 'x' }, 'nai_edit_image'), /takes no prompt/)
    assert.equal(session.requests.length, 0)
    // None of them used up the message's image.
    await session.call({})
})

test('repainting sends the image with a mask of the same size', async (t) => {
    const session = await naiSession(t)
    fs.writeFileSync(path.join(session.artifacts, 'a.png'), await picture(1664, 2432))
    await session.call({ base: { path: 'artifacts/a.png', areas: [{ x: 0.4, y: 0.1, width: 0.2, height: 0.2 }] } })
    const [{ request, parts, form }] = session.requests
    assert.equal(request.action, 'infill')
    assert.equal(request.model, 'nai-diffusion-5-full-inpainting')
    assert.equal(request.parameters.inpaintImg2ImgStrength, 1)
    assert.deepEqual(parts, ['image', 'mask', 'request'])
    for (const part of ['image', 'mask']) {
        const { width, height } = await sharp(Buffer.from(await form.get(part).arrayBuffer())).metadata()
        assert.deepEqual([width, height], [832, 1216], part)
    }
})

test('a vibe is encoded once and used again', async (t) => {
    const session = await naiSession(t)
    fs.writeFileSync(path.join(session.artifacts, 'mood.png'), await picture(64, 64, '#123456'))
    const args = { model: 'nai-diffusion-4-5-full', vibes: [{ path: 'artifacts/mood.png' }] }
    await session.call(args)
    session.newMessage()
    await session.call(args)
    assert.deepEqual(session.requests.map((request) => request.path), ['/ai/encode-vibe', '/ai/generate-image', '/ai/generate-image'])
    assert.deepEqual(session.requests[2].parts, ['ref_multiple_0', 'request'])
    assert.deepEqual(session.requests[2].request.parameters.reference_strength_multiple, [0.6])
})

test('edits send what each operation needs, and the cut-out comes first', async (t) => {
    const session = await naiSession(t)
    fs.writeFileSync(path.join(session.artifacts, 'a.jpg'), await sharp(await picture(640, 640)).jpeg().toBuffer())
    const image = { path: 'artifacts/a.jpg' }
    const cut = await session.call({ ...image, operation: 'remove_background' }, 'nai_edit_image')
    assert.deepEqual(cut.items.map((item) => item.size), ['832x1216', '8x8'])
    await session.call({ ...image, operation: 'emotion', emotion: 'happy', prompt: 'fang', weaken: 2 }, 'nai_edit_image')
    const [, { path: url, request, form }] = session.requests
    assert.equal(url, '/ai/augment-image')
    assert.deepEqual(request, { req_type: 'emotion', width: 640, height: 640, prompt: 'happy;;fang', defry: 2, image: 'image' })
    assert.equal((await sharp(Buffer.from(await form.get('image').arrayBuffer())).metadata()).format, 'png')
})

test('lookups draw nothing, and without a key the author is sent to the settings', async (t) => {
    const session = await naiSession(t, { respond: () => Response.json({ tags: [{ tag: 'silver hair', count: 10000, confidence: 0 }] }) })
    assert.deepEqual(await session.lookup({ what: 'tags', query: 'silver ha' }), { tags: [{ tag: 'silver hair', count: 10000 }] })
    assert.equal(session.requests[0].path, '/ai/generate-image/suggest-tags?model=nai-diffusion-5-full&prompt=silver+ha&lang=en')
    const keyless = await naiSession(t, { key: null })
    assert.match(await keyless.fail({}), /No NovelAI key is saved.*模型用途/)
})
