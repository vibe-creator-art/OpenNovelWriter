import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'

import JSZip from 'jszip'
import sharp from 'sharp'

import { fetchNaiAccount, NaiError, requestNaiImages } from './client'
import { buildNaiGenerateRequest, type NaiGenerateInput } from './generate-request'
import { closestNaiSize, fitBaseImage, imageSize, maskFromAreas, maskFromFile, prepareReference, readNaiParameters } from './images'
import { NAI_FREE_PIXELS } from './models'

const input: NaiGenerateInput = {
    model: 'nai-diffusion-5-full',
    prompt: '1girl, rain',
    negativePrompt: '',
    negativePreset: 'heavy',
    qualityTags: true,
    characters: [],
    width: 832,
    height: 1216,
    steps: 28,
    guidance: 7,
    guidanceRescale: 0,
    sampler: 'k_euler_ancestral',
    seed: 7,
    transparentBackground: false,
    base: null,
    references: [],
    vibes: [],
}

type Parameters = Record<string, unknown> & {
    v4_prompt: { caption: { base_caption: string; char_captions: Array<{ char_caption: string; centers: unknown }> }; use_coords: boolean }
    director_reference_images_cached: Array<{ cache_secret_key: string; data: string }>
    director_reference_descriptions: Array<{ caption: { base_caption: string } }>
}

function build(change: Partial<NaiGenerateInput>) {
    const { json, images } = buildNaiGenerateRequest({ ...input, ...change })
    return { json, images, parameters: json.parameters as Parameters }
}

const picture = (width: number, height: number, background = '#336699') =>
    sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()

test('a plain V5 request draws one image with the quality tags and the negative preset', () => {
    const { json, parameters, images } = build({})
    assert.equal(json.action, 'generate')
    assert.equal(json.model, 'nai-diffusion-5-full')
    assert.equal(json.input, '1girl, rain, very aesthetic, masterpiece, no text')
    assert.equal(parameters.v4_prompt.caption.base_caption, json.input)
    assert.equal(parameters.params_version, 4)
    assert.equal(parameters.n_samples, 1)
    assert.match(String(parameters.negative_prompt), /^nsfw, lowres, artistic error/)
    assert.equal(images.size, 0)
})

test('quality tags go before the words to draw, and nsfw leaves the negative prompt when asked for', () => {
    assert.equal(build({ prompt: 'cafe, sign. Text: OPEN\n\nCLOSED' }).json.input, 'cafe, sign, very aesthetic, masterpiece, no text. Text: OPEN\n\nCLOSED')
    assert.equal(build({ prompt: 'cafe', qualityTags: false, transparentBackground: true }).json.input, 'cafe, transparent background')
    const { parameters } = build({ prompt: 'nsfw, 1girl', negativePrompt: 'hat' })
    assert.match(String(parameters.negative_prompt), /^lowres,.*blank page, hat$/)
})

test('characters have their own prompts; V4.5 places them on its grid', () => {
    const characters = [
        { prompt: 'girl, red hair', negativePrompt: 'hat', position: { x: 0.28, y: 0.95 } },
        { prompt: 'boy', negativePrompt: '', position: null },
    ]
    const v5 = build({ characters }).parameters.v4_prompt
    assert.equal(v5.use_coords, true)
    assert.deepEqual(v5.caption.char_captions, [
        { char_caption: 'girl, red hair', centers: [{ x: 0.28, y: 0.95 }] },
        { char_caption: 'boy', centers: [{ x: 0.5, y: 0.5 }] },
    ])
    const v45 = build({ characters, model: 'nai-diffusion-4-5-full' }).parameters
    assert.equal(v45.params_version, 3)
    assert.deepEqual(v45.v4_prompt.caption.char_captions[0].centers, [{ x: 0.3, y: 0.9 }])
    assert.equal(build({ characters: [characters[1]] }).parameters.use_coords, false)
})

test('an image to start from and a mask are parts of their own', () => {
    const image = Buffer.from('image')
    const over = build({ base: { image, mask: null, strength: 0.6, noise: 0.1 } })
    assert.equal(over.json.action, 'img2img')
    assert.equal(over.parameters.image, 'image')
    assert.equal(over.parameters.strength, 0.6)
    assert.deepEqual([...over.images.keys()], ['image'])

    const mask = Buffer.from('mask')
    const repaint = build({ model: 'nai-diffusion-5-curated', base: { image, mask, strength: 0.5, noise: 0 } })
    assert.equal(repaint.json.action, 'infill')
    assert.equal(repaint.json.model, 'nai-diffusion-4-5-curated-inpainting')
    assert.equal(repaint.parameters.params_version, 3)
    assert.match(String(repaint.json.input), /rating:general$/)
    assert.equal(repaint.parameters.add_original_image, true)
    assert.deepEqual(repaint.parameters.img2img, { strength: 0.5, color_correct: true })
    assert.deepEqual([...repaint.images.keys()], ['image', 'mask'])
})

test('references name what to take from each picture', () => {
    const image = Buffer.from('a')
    const references = [
        { image, type: 'character' as const, strength: 2, fidelity: 1, keepOutfit: true },
        { image, type: 'character_style' as const, strength: 1, fidelity: 1, keepOutfit: false },
        { image, type: 'outfit' as const, strength: 1, fidelity: 1, keepOutfit: null },
    ]
    const { parameters, images } = build({ references })
    assert.deepEqual(parameters.director_reference_descriptions.map((entry) => entry.caption.base_caption), ['character_mainoutfit', 'character&style_anyoutfit', 'costume'])
    assert.deepEqual(parameters.director_reference_images_cached.map((entry) => entry.data), ['director_ref_0', 'director_ref_1', 'director_ref_2'])
    assert.deepEqual(parameters.director_reference_secondary_strength_values, [0, 0, 0])
    assert.equal(images.size, 3)
    const v45 = build({ model: 'nai-diffusion-4-5-full', references: [{ image, type: 'character', strength: 1, fidelity: 0.3, keepOutfit: null }] })
    assert.deepEqual(v45.parameters.director_reference_secondary_strength_values, [0.7])
})

test('the size for a starting image stays free and keeps its shape', () => {
    assert.deepEqual(closestNaiSize({ width: 512, height: 768 }), { width: 512, height: 768 })
    assert.deepEqual(closestNaiSize({ width: 1664, height: 2432 }), { width: 832, height: 1216 })
    assert.deepEqual(closestNaiSize({ width: 3000, height: 3000 }), { width: 1024, height: 1024 })
    for (const [width, height] of [[1920, 1080], [800, 2000], [1000, 1500], [333, 777]]) {
        const size = closestNaiSize({ width, height })
        assert.ok(size.width * size.height <= NAI_FREE_PIXELS && size.width * size.height > NAI_FREE_PIXELS * 0.8, JSON.stringify(size))
        assert.ok(size.width % 64 === 0 && size.height % 64 === 0)
        assert.ok(Math.abs(Math.log(size.width / size.height / (width / height))) < 0.08, `${width}x${height} became ${JSON.stringify(size)}`)
    }
})

test('masks are black and white on the 8 pixel grid', async () => {
    const size = { width: 128, height: 64 }
    const pixel = async (mask: Buffer, x: number, y: number) => {
        const { data, info } = await sharp(mask).raw().toBuffer({ resolveWithObject: true })
        assert.deepEqual([info.width, info.height, info.channels], [128, 64, 4])
        return [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]
    }
    const drawn = await maskFromAreas([{ x: 0.51, y: 0, width: 0.2, height: 0.5 }], size)
    assert.deepEqual(await pixel(drawn, 64, 0), [255, 255, 255, 255])
    assert.deepEqual(await pixel(drawn, 63, 0), [0, 0, 0, 255])
    assert.deepEqual(await pixel(drawn, 64, 32), [0, 0, 0, 255])
    const half = await sharp({ create: { width: 256, height: 128, channels: 3, background: 'black' } })
        .composite([{ input: await picture(128, 128, 'white'), left: 0, top: 0 }]).png().toBuffer()
    const read = await maskFromFile(half, size)
    assert.deepEqual(await pixel(read, 10, 30), [255, 255, 255, 255])
    assert.deepEqual(await pixel(read, 100, 30), [0, 0, 0, 255])
    await assert.rejects(maskFromFile(await picture(10, 10, 'black'), size), /no white area/)
})

test('pictures take the shape each model wants', async () => {
    const wide = await picture(900, 500)
    assert.deepEqual(await imageSize(await fitBaseImage(wide, { width: 832, height: 1216 }, 'cover')), { width: 832, height: 1216 })
    assert.deepEqual(await imageSize(await prepareReference(wide, { width: 900, height: 500 }, 'v4.5')), { width: 1536, height: 1024 })
    const v5 = await imageSize(await prepareReference(wide, { width: 900, height: 500 }, 'v5'))
    assert.ok(v5.width * v5.height <= NAI_FREE_PIXELS && Math.abs(v5.width / v5.height - 1.8) < 0.1, JSON.stringify(v5))
})

test('parameters are read from the text of a PNG and from its transparency', async () => {
    const settings = {
        prompt: 'a cat', uc: 'dog', steps: 28, width: 64, height: 128, scale: 7, seed: 5, sampler: 'k_euler',
        v4_prompt: { caption: { char_captions: [{ char_caption: 'girl', centers: [{ x: 0.5, y: 0.5 }] }] } },
        reference_image_multiple: ['x'.repeat(50_000)],
    }
    const metadata = { Source: 'NovelAI Diffusion V5 657484A5', Description: 'a cat', Comment: JSON.stringify(settings) }
    const hidden = gzipSync(JSON.stringify(metadata))
    const bits = Buffer.concat([Buffer.from('stealth_pngcomp'), Buffer.alloc(4), hidden])
    bits.writeUInt32BE(hidden.length * 8, 15)
    const [width, height] = [64, 128]
    const pixels = Buffer.alloc(width * height * 4, 255)
    for (let bit = 0; bit < bits.length * 8; bit += 1) {
        const at = ((bit % height) * width + Math.floor(bit / height)) * 4 + 3
        pixels[at] = 254 | ((bits[bit >> 3] >> (7 - (bit & 7))) & 1)
    }
    const read = await readNaiParameters(await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer())
    assert.equal(read?.prompt, 'a cat')
    assert.equal(read?.negativePrompt, 'dog')
    assert.equal(read?.size, '64x128')
    assert.deepEqual(read?.characters, [{ prompt: 'girl', centers: [{ x: 0.5, y: 0.5 }] }])
    assert.ok(JSON.stringify(read).length < 1000)
    assert.equal(await readNaiParameters(await picture(8, 8)), null)
})

function answer(t: TestContext, respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => respond(url, init))
}

test('pictures go out as parts of a form and come back from a ZIP', async (t) => {
    const png = await picture(4, 4)
    const zip = new JSZip()
    zip.file('image_0.png', png)
    zip.file('notes.txt', 'not an image')
    const packed = new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
    let sent: FormData | undefined
    answer(t, (url, init) => {
        assert.equal(url, 'https://image.novelai.net/ai/generate-image')
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-key')
        sent = init.body as FormData
        return new Response(packed, { status: 201 })
    })
    const images = await requestNaiImages({ apiKey: 'test-key' }, '/ai/generate-image', { json: { input: 'x', parameters: { image: 'image' } }, images: new Map([['image', png]]) })
    assert.deepEqual(images.map((image) => image.name), ['image_0.png'])
    assert.ok(images[0].bytes.equals(png))
    assert.deepEqual([...sent!.keys()], ['image', 'request'])
    const request = sent!.get('request') as File
    assert.equal(request.type, 'application/json')
    assert.deepEqual(JSON.parse(await request.text()), { input: 'x', parameters: { image: 'image' } })
    assert.ok(Buffer.from(await (sent!.get('image') as File).arrayBuffer()).equals(png))
})

test('the free trial is told apart from other refusals', async (t) => {
    answer(t, () => Response.json({ statusCode: 403, message: 'Captcha is required for trial generation' }, { status: 403 }))
    await assert.rejects(requestNaiImages({ apiKey: 'k' }, '/ai/generate-image', { json: {}, images: new Map() }), /works only on novelai\.net\. .*needs a subscription/)
})

test('an error from NovelAI is told in words, and nothing is sent twice', async (t) => {
    let calls = 0
    answer(t, () => {
        calls += 1
        return Response.json({ statusCode: 402, message: 'Not enough Anlas. Required: 20' }, { status: 402 })
    })
    await assert.rejects(requestNaiImages({ apiKey: 'k' }, '/ai/upscale', { json: {}, images: new Map() }), (error: unknown) => {
        assert.ok(error instanceof NaiError)
        assert.equal(error.status, 402)
        assert.match(error.message, /Required: 20/)
        return true
    })
    assert.equal(calls, 1)
})

test('the account says the plan and the Anlas left', async (t) => {
    answer(t, () => Response.json({ tier: 3, active: true, expiresAt: 1_800_000_000, trainingStepsLeft: { fixedTrainingStepsLeft: 9000, purchasedTrainingSteps: 500 }, usage: { percent: 80 } }))
    assert.deepEqual(await fetchNaiAccount({ apiKey: 'k' }), { plan: 'Opus', active: true, expiresAt: '2027-01-15T08:00:00.000Z', anlas: 9500, opusUsageLeft: 80 })
})
