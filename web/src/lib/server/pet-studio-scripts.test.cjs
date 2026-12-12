const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { pathToFileURL } = require('node:url')

const sharp = require('sharp')

const scripts = path.join(__dirname, 'agent-core', 'skills', 'onw-pet-studio', 'scripts')
const petScript = path.join(scripts, 'pet.mjs')
const load = (name) => import(pathToFileURL(path.join(scripts, 'lib', name)).href)

const STATE_FRAMES = {
    idle: 6,
    'running-right': 8,
    'running-left': 8,
    waving: 4,
    jumping: 5,
    failed: 8,
    waiting: 6,
    running: 6,
    review: 6,
}
const LOOK_LABELS = ['000', '022.5', '045', '067.5', '090', '112.5', '135', '157.5', '180', '202.5', '225', '247.5', '270', '292.5', '315', '337.5']
const BODY = [240, 170, 60]
const OUTLINE = [50, 35, 25]
const EYE = [20, 20, 30]

function workspace(t) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-pet-studio-')))
    fs.mkdirSync(path.join(root, 'artifacts'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    return { root, artifacts: path.join(root, 'artifacts') }
}

const blank = (width, height) => ({ width, height, data: new Uint8Array(width * height * 4) })
const mix = (a, b, amount) => [0, 1, 2].map((index) => Math.round(a[index] + (b[index] - a[index]) * amount))

/** Anti-aliased ellipse with an optional dark outline, composited over transparent pixels. */
function drawEllipse(image, cx, cy, rx, ry, body, outline = OUTLINE, outlineWidth = 3) {
    for (let y = Math.max(0, Math.floor(cy - ry - 2)); y <= Math.min(image.height - 1, Math.ceil(cy + ry + 2)); y += 1) {
        for (let x = Math.max(0, Math.floor(cx - rx - 2)); x <= Math.min(image.width - 1, Math.ceil(cx + rx + 2)); x += 1) {
            const dx = (x + 0.5 - cx) / rx
            const dy = (y + 0.5 - cy) / ry
            const distance = (Math.sqrt(dx * dx + dy * dy) - 1) * Math.min(rx, ry)
            const coverage = Math.max(0, Math.min(1, 0.5 - distance))
            if (coverage === 0) continue
            const color = outline ? mix(outline, body, Math.max(0, Math.min(1, -distance - (outlineWidth - 0.5)))) : body
            const index = (y * image.width + x) * 4
            const below = image.data[index + 3] / 255
            const alpha = coverage + below * (1 - coverage)
            if (Math.round(alpha * 255) === 0) continue
            const rgb = [0, 1, 2].map((channel) => Math.round((color[channel] * coverage + image.data[index + channel] * below * (1 - coverage)) / alpha))
            image.data.set([...rgb, Math.round(alpha * 255)], index)
        }
    }
}

/** One pose: a body, an eye offset by (gx, gy) of the body radii, and a detached ear. */
function drawPose(image, cx, baseline, { scale = 1, gx = 0.4, gy = -0.25 } = {}) {
    const rx = 58 * scale
    const ry = 82 * scale
    const cy = baseline - ry
    drawEllipse(image, cx, cy, rx, ry, BODY)
    drawEllipse(image, cx + rx * gx, cy + ry * gy, 8 * scale, 10 * scale, EYE, null)
    drawEllipse(image, cx - rx * 0.35, cy - ry - 16 * scale, 11 * scale, 13 * scale, BODY, OUTLINE, 2)
}

/** Eye offsets that point the pose clockwise from up, starting at direction index `offset`. */
const lookGaze = (offset) => (index) => {
    const angle = ((offset + index) * 22.5 * Math.PI) / 180
    return [Math.sin(angle) * 0.5, -Math.cos(angle) * 0.5]
}

/** A generated-looking transparent strip: `count` poses in `frames` equal slots. */
function makeStrip({ frames, count = frames, width = 1536, height = 1024, scale = 1.3, phase = 0, gaze = null }) {
    const image = blank(width, height)
    const slot = width / frames
    for (let index = 0; index < count; index += 1) {
        const [gx, gy] = gaze ? gaze(index) : [0.4, -0.25]
        drawPose(image, (index + 0.5) * slot + Math.sin(index + phase) * 6, height * 0.8 + Math.cos(index * 1.7 + phase) * 6, {
            scale: scale * (1 + 0.08 * Math.sin(index * 0.9 + phase)),
            gx,
            gy,
        })
    }
    return image
}

function cardinalStrip() {
    const image = blank(1536, 1024)
    ;[0, 4, 8, 12].forEach((direction, index) => {
        const [gx, gy] = lookGaze(direction)(0)
        drawPose(image, (index + 0.5) * 384, 820, { scale: 1.5, gx, gy })
    })
    return image
}

/** A faint alpha haze over the whole strip: it passes the native-alpha check but crowds every slot edge. */
function hazy(image) {
    for (let index = 3; index < image.data.length; index += 4) if (image.data[index] === 0) image.data[index] = 8
    image.data[(100 * image.width + 100) * 4 + 3] = 0
    return image
}

/** A pet atlas drawn cell by cell: `rows` 9 or 11 at `scale`, every used cell holding a pose. */
function makeAtlas({ scale = 1, rows = 9 }) {
    const cellWidth = 192 * scale
    const cellHeight = 208 * scale
    const image = blank(8 * cellWidth, rows * cellHeight)
    const frames = [...Object.values(STATE_FRAMES), 8, 8]
    for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < 8; column += 1) {
            const used = column < frames[row] || (rows === 11 && row === 0 && column === 6)
            if (!used) continue
            const [gx, gy] = row >= 9 ? lookGaze((row - 9) * 8)(column) : [0.4, -0.25]
            drawPose(image, column * cellWidth + cellWidth / 2, row * cellHeight + 190 * scale, { scale: 0.9 * scale, gx, gy })
        }
    }
    return image
}

async function writeRgba(image, file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).png().toFile(file)
}

/** The same picture on an opaque white background, written without an alpha channel. */
async function writeRgb(image, file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).flatten({ background: '#ffffff' }).png().toFile(file)
}

async function readRgba(file) {
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return { width: info.width, height: info.height, data }
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

async function cli(...args) {
    const { main } = await load('cli.mjs')
    return main(args)
}

/** Run a command that must succeed and return its output. */
async function ok(...args) {
    const { output, exitCode } = await cli(...args)
    assert.equal(exitCode, 0, `${args[0]}: ${JSON.stringify(output)}`)
    assert.equal(output.ok, true)
    return output
}

/** Write `image` where the `next` step of a command says generate_images puts item `id`. */
async function generate(root, next, id, image) {
    const job = readJson(path.join(root, next.jobPath))
    assert.ok(job.items.some((item) => item.id === id), `${id} is not in ${next.jobPath}`)
    await writeRgba(image, path.join(root, next.directoryPath, `${id}.png`))
    return job
}

/** prepare + base + nine generated rows in a 2x run. Returns its paths and the rows job. */
async function newRun(t) {
    const { root, artifacts } = workspace(t)
    process.chdir(root)
    const run = path.join(artifacts, 'pets', 'sprout')
    await writeRgba(makeStrip({ frames: 1, width: 1024, height: 1024, scale: 2.4 }), path.join(artifacts, 'attached-image.png'))
    const prepared = await ok('prepare', '--run', run, '--id', 'sprout', '--name', 'Sprout', '--description', 'A small sprout.',
        '--notes', 'a round orange sprout.', '--reference', 'artifacts/attached-image.png')
    await generate(root, prepared.next, 'base', makeStrip({ frames: 1, width: 1024, height: 1024, scale: 2.4 }))
    fs.writeFileSync(path.join(run, 'base', 'manifest.json'), JSON.stringify({ title: 'base', items: [{ id: 'base', label: 'base', file: 'base.png' }] }))
    const based = await ok('base', '--run', run, '--image', 'image:pets/sprout/base/manifest.json#base')
    let phase = 0
    for (const [state, frames] of Object.entries(STATE_FRAMES)) {
        phase += 1
        await generate(root, based.next, state, makeStrip({ frames, phase, scale: frames === 4 ? 1.6 : 1.3 }))
    }
    return { root, artifacts, run, rowsJob: readJson(path.join(run, 'jobs', 'rows.json')) }
}

test('prepare writes run.json, the layout guides and a transparent base job', async (t) => {
    const { root, artifacts } = workspace(t)
    process.chdir(root)
    await writeRgb(makeStrip({ frames: 1, width: 256, height: 256, scale: 1 }), path.join(artifacts, 'attached-image.png'))
    const run = path.join(artifacts, 'pets', 'sprout')
    const output = await ok('prepare', '--run', run, '--id', 'sprout', '--name', '小芽', '--description', '一棵小芽。',
        '--notes', 'a round orange sprout.', '--reference', 'artifacts/attached-image.png', '--style', 'sticker')
    assert.deepEqual(output, {
        ok: true,
        run: 'artifacts/pets/sprout',
        mode: 'new',
        scale: 2,
        next: { tool: 'generate_images', directoryPath: 'artifacts/pets/sprout/base', jobPath: 'artifacts/pets/sprout/jobs/base.json' },
    })
    const pet = readJson(path.join(run, 'run.json'))
    assert.equal(pet.notes, 'a round orange sprout')
    assert.equal(pet.style, 'sticker')
    assert.equal(pet.scale, 2)
    assert.equal(pet.mirrorLeft, null)
    assert.deepEqual(pet.references, ['references/reference-01.png'])
    assert.deepEqual(fs.readdirSync(path.join(run, 'references', 'layout-guides')).sort(), [
        ...Object.keys(STATE_FRAMES), 'look-cardinals', 'look-row-10', 'look-row-9',
    ].map((name) => `${name}.png`).sort())

    const job = readJson(path.join(run, 'jobs', 'base.json'))
    assert.equal(job.size, '1024x1024')
    assert.equal(job.outputFormat, 'png')
    assert.equal(job.background, 'transparent')
    assert.deepEqual(job.items[0].images, [{ path: 'pets/sprout/references/reference-01.png', role: 'pet reference' }])
    const { basePetPrompt } = await load('prompts.mjs')
    assert.equal(job.items[0].prompt, basePetPrompt(pet))
    assert.match(job.items[0].prompt, /transparent background with real alpha transparency/)
    assert.doesNotMatch(job.items[0].prompt, /Codex|chroma|#[0-9A-F]{6}/i)

    const again = await cli('prepare', '--run', run, '--id', 'sprout', '--name', 'x', '--description', 'x', '--notes', 'x')
    assert.match(again.output.error, /new or empty directory/)
    const badId = await cli('prepare', '--run', path.join(artifacts, 'other'), '--id', 'Sprout!', '--name', 'x', '--description', 'x', '--notes', 'x')
    assert.match(badId.output.error, /--id must be/)
    const noNotes = await cli('prepare', '--run', path.join(artifacts, 'other'), '--id', 'other', '--name', 'x', '--description', 'x')
    assert.match(noNotes.output.error, /--notes must not be empty/)
    assert.equal(fs.existsSync(path.join(artifacts, 'other')), false)
})

test('the native-alpha check follows upstream and stops base before any paid row job', async (t) => {
    const { loadNativeAlpha } = await load('alpha.mjs')
    const { artifacts } = workspace(t)
    const file = (name) => path.join(artifacts, name)

    const pose = makeStrip({ frames: 1, width: 256, height: 256, scale: 1 })
    await writeRgba(pose, file('good.png'))
    assert.ok((await loadNativeAlpha(file('good.png'), 'good.png')).image)
    await writeRgb(pose, file('flat.png'))
    assert.match((await loadNativeAlpha(file('flat.png'), 'flat.png')).error, /^flat\.png has no encoded alpha channel; keep the original and ask the author/)
    const opaque = blank(64, 64).data.fill(255)
    await writeRgba({ width: 64, height: 64, data: opaque }, file('opaque.png'))
    assert.match((await loadNativeAlpha(file('opaque.png'), 'opaque.png')).error, /no fully transparent background pixels/)
    await writeRgba(blank(64, 64), file('empty.png'))
    assert.match((await loadNativeAlpha(file('empty.png'), 'empty.png')).error, /is fully transparent/)
    const cornered = (alpha) => {
        const image = makeStrip({ frames: 1, width: 256, height: 256, scale: 1 })
        image.data[3] = alpha
        return image
    }
    await writeRgba(cornered(16), file('corner-16.png'))
    await writeRgba(cornered(17), file('corner-17.png'))
    assert.ok((await loadNativeAlpha(file('corner-16.png'), 'x')).image)
    assert.match((await loadNativeAlpha(file('corner-17.png'), 'x')).error, /transparent at all four corners/)

    const { root } = workspace(t)
    process.chdir(root)
    const run = path.join(root, 'artifacts', 'pets', 'flat')
    await ok('prepare', '--run', run, '--id', 'flat', '--name', 'Flat', '--description', 'x', '--notes', 'a pet')
    await writeRgb(pose, path.join(run, 'base', 'base.png'))
    const based = await cli('base', '--run', run, '--image', path.join(run, 'base', 'base.png'))
    assert.equal(based.exitCode, 1)
    assert.equal(based.output.valid, false)
    assert.deepEqual(based.output.nativeAlphaFailures.map((failure) => failure.image), ['artifacts/pets/flat/base/base.png'])
    assert.equal(fs.existsSync(path.join(run, 'references', 'canonical-base.png')), false)
    assert.equal(fs.existsSync(path.join(run, 'jobs', 'rows.json')), false)
})

test('an atlas is written as lossless WebP that keeps every pixel, transparent ones colourless', async (t) => {
    const { readImage, writeLosslessWebp } = await load('raster.mjs')
    const { artifacts } = workspace(t)
    // Many colours, so libwebp predicts pixels instead of using a palette. Without `exact` its
    // predictor gives the transparent pixels around the disc colour from their neighbours.
    const [width, height] = [384, 416]
    const data = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const distance = Math.hypot(x - width / 2, y - height / 2)
            const alpha = distance < 130 ? 255 : Math.max(0, Math.round((255 * (150 - distance)) / 20))
            if (alpha) data.set([(x * 7) % 256, (y * 3) % 256, (x + y) % 256, alpha], (y * width + x) * 4)
        }
    }
    const file = path.join(artifacts, 'atlas.webp')
    await writeLosslessWebp({ width, height, data }, file)
    assert.equal((await sharp(file).metadata()).format, 'webp')
    assert.equal(Buffer.compare((await readImage(file)).data, Buffer.from(data)), 0)
})

test('cardinal anchors: a clean strip passes, a hazy one fails at every slot edge', async () => {
    const { extractCardinalAnchors } = await load('anchors.mjs')
    const { petGeometry } = await load('constants.mjs')
    const { alphaBBox } = await load('raster.mjs')

    const clean = await extractCardinalAnchors(cardinalStrip(), petGeometry(2))
    assert.deepEqual(clean.map((anchor) => anchor.direction), ['000', '090', '180', '270'])
    assert.deepEqual(clean.map((anchor) => anchor.errors), [[], [], [], []])
    assert.deepEqual(clean.map((anchor) => anchor.sourceBox), [[0, 0, 384, 1024], [384, 0, 768, 1024], [768, 0, 1152, 1024], [1152, 0, 1536, 1024]])
    for (const { cell } of clean) {
        assert.deepEqual([cell.width, cell.height], [384, 416])
        const [, top, , bottom] = alphaBBox(cell)
        assert.ok(bottom - top >= 390, 'a 2x anchor fills the padded cell height')
    }

    const haze = await extractCardinalAnchors(hazy(cardinalStrip()), petGeometry(1))
    assert.deepEqual(haze.map((anchor) => anchor.errors.length), [1, 1, 1, 1])
    for (const anchor of haze) assert.match(anchor.errors[0], new RegExp(`^${anchor.direction} has \\d+ non-transparent pixels near its source slot edge$`))

    const sparse = blank(1536, 1024)
    drawPose(sparse, 192, 820, { scale: 1.5 })
    const empty = await extractCardinalAnchors(sparse, petGeometry(1))
    assert.deepEqual(empty.map((anchor) => anchor.errors.length), [0, 1, 1, 1])
    assert.match(empty[1].errors[0], /^090 is empty or too sparse \(0 pixels\)$/)
})

test('look-row registration matches upstream assemble_extended_atlas', async () => {
    const register = await load('register.mjs')
    const { petGeometry } = await load('constants.mjs')
    const { alphaBBox, fillRect } = await load('raster.mjs')
    const geometry = petGeometry(1)
    const rect = (width, height, boxes) => {
        const image = blank(width, height)
        for (const [x0, y0, x1, y1, color = [255, 255, 255]] of boxes) fillRect(image, x0, y0, x1, y1, color)
        return image
    }
    const neutral = rect(192, 208, [[40, 18, 151, 197]])
    const base = rect(1536, 1872, [[40, 18, 151, 197]])
    const strip = (height) => rect(2176, 724, Array.from({ length: 8 }, (_, index) => [index * 272 + 64, 650 - height, index * 272 + 204, 649, [20 + index, 40, 80]]))

    // test_final_assembly_preserves_registered_row_9_geometry
    const fitted = await register.fitNeutralToCell(neutral, geometry)
    const row9 = register.extractRowStripCells(strip(500))
    const scale = register.normalizationScale(row9, register.cellGeometry(fitted), geometry)
    assert.equal(scale, 0.36)
    const registered = register.registeredRowImage((await register.normalizeCells(row9, fitted, scale, geometry)).cells, geometry)
    assert.deepEqual([registered.width, registered.height], [1536, 208])
    const registeredCells = register.registeredRowCells(registered, geometry)
    assert.ok(registeredCells.every((cell) => alphaBBox(cell)))
    const row10 = (await register.normalizeCells(register.extractRowStripCells(strip(520)), fitted, scale, geometry)).cells
    assert.deepEqual(register.normalizedCellEdgeErrors(row10, 8, geometry), [])
    const atlas = register.assembleExtendedAtlas(base, [...registeredCells, ...row10], fitted, geometry)
    assert.deepEqual([atlas.width, atlas.height], [1536, 2288])
    const rowBytes = atlas.data.subarray(9 * 208 * 1536 * 4, 10 * 208 * 1536 * 4)
    assert.ok(Buffer.from(rowBytes).equals(Buffer.from(registered.data)))

    // test_look_rows_register_poses_before_one_shared_resize
    const lefts = [220, 410, 650, 890, 1130, 1370, 1610, 1850]
    const shared = rect(2176, 724, lefts.flatMap((left, index) => {
        const height = 520 - index * 20
        const top = 724 - height - 42
        const lines = []
        for (let y = top + 4; y < top + height - 4; y += 4) lines.push([left + 4, y, left + 159, y, [240, 240, 240]])
        return [[left, top, left + 163, top + height - 1, [20 + index, 40, 80]], ...lines]
    }))
    const cells = register.extractRowStripCells(shared)
    assert.equal(cells.length, 8)
    const { cells: normalized } = await register.normalizeCells(cells, neutral, undefined, geometry)
    assert.deepEqual(register.normalizedCellEdgeErrors(normalized, 0, geometry), [])
    const heights = normalized.map((cell) => alphaBBox(cell)[3] - alphaBBox(cell)[1])
    assert.equal(heights[0], 180)
    heights.forEach((height, index) => assert.ok(Math.abs(height / heights[0] - (520 - index * 20) / 520) <= 0.01))

    // test_post_registration_edge_failure_requires_resynthesis
    const [edgeError] = register.normalizedCellEdgeErrors([rect(192, 208, [[0, 20, 80, 180]])], 0, geometry)
    assert.match(edgeError, /^look direction 000 has \d+ non-transparent pixels near its final cell edge after deterministic registration/)

    // test_look_rows_do_not_upscale_small_source_poses (1x), and the 2x allowance
    const small = await register.normalizeCells([rect(192, 208, [[60, 80, 131, 179]])], neutral, undefined, geometry)
    assert.equal(alphaBBox(small.cells[0])[3] - alphaBBox(small.cells[0])[1], 100)
    const neutral2x = rect(384, 416, [[80, 36, 303, 395]])
    const small2x = await register.normalizeCells([rect(192, 208, [[60, 80, 131, 179]])], neutral2x, undefined, petGeometry(2))
    assert.equal(small2x.scale, 2)
    assert.equal(alphaBBox(small2x.cells[0])[3] - alphaBBox(small2x.cells[0])[1], 200)

    // test_shared_scale_keeps_asymmetric_pose_inside_final_edges
    const asymmetric = await register.normalizeCells([rect(300, 300, [[0, 20, 299, 50], [0, 20, 50, 279]])], neutral, undefined, geometry)
    assert.deepEqual(register.normalizedCellEdgeErrors(asymmetric.cells, 0, geometry), [])
    assert.ok(alphaBBox(asymmetric.cells[0]))

    // Without eight separated pose groups the row must be generated again.
    assert.equal(register.extractRowStripCells(rect(2176, 724, [[100, 100, 2000, 600]])), null)
})

test('blind verdicts follow upstream gates; continuity outliers only ask for review', async () => {
    const { validateBlindVerdicts, blindVerdictShapeErrors, PythonRandom } = await load('blind.mjs')
    const key = (gate) => ({
        pairs: [{
            pair: 'pair-1',
            axis: 'horizontal',
            ...(gate ? { gate } : {}),
            A: { expected_direction: 'screen-right', source_direction: '022.5' },
            B: { expected_direction: 'screen-left', source_direction: '337.5' },
        }],
    })
    const verdict = (A, B) => ({ pairs: [{ pair: 'pair-1', A, B, reason: 'test' }] })

    const reviewAmbiguous = validateBlindVerdicts(key('review'), verdict('ambiguous', 'screen-left'))
    assert.equal(reviewAmbiguous.ok, true)
    assert.equal(reviewAmbiguous.reviewRequired, true)
    assert.deepEqual(reviewAmbiguous.unconfirmed, [])
    const hardAmbiguous = validateBlindVerdicts(key('hard'), verdict('ambiguous', 'screen-left'))
    assert.equal(hardAmbiguous.ok, false)
    assert.deepEqual(hardAmbiguous.errors, [])
    assert.deepEqual(hardAmbiguous.unconfirmed, ['pair-1 A horizontal axis is ambiguous'])
    const hardWrong = validateBlindVerdicts(key('hard'), verdict('screen-left', 'screen-left'))
    assert.equal(hardWrong.ok, false)
    assert.deepEqual(hardWrong.errors, [
        'pair-1 A classified screen-left; expected screen-right',
        'pair-1 A and B were classified as the same horizontal direction',
    ])
    const reviewWrong = validateBlindVerdicts(key('review'), verdict('screen-left', 'screen-right'))
    assert.equal(reviewWrong.ok, true)
    assert.equal(reviewWrong.warnings.length, 2)
    const missingGate = validateBlindVerdicts(key(null), verdict('screen-left', 'screen-right'))
    assert.equal(missingGate.ok, false)
    assert.equal(missingGate.pairs[0].gate, 'hard')
    assert.deepEqual(validateBlindVerdicts(key('hard'), verdict("it's", null)).errors.slice(0, 2), [
        'pair-1 A has invalid classification: "it\'s"',
        'pair-1 B has invalid classification: None',
    ])
    assert.deepEqual(blindVerdictShapeErrors(key('hard'), { pairs: [{ pair: 'pair-2', A: 'up', B: 'left' }] }), [
        'missing blind verdict for pair-1',
        'unexpected blind verdict pairs: pair-2',
    ])
    assert.deepEqual(blindVerdictShapeErrors(key('hard'), verdict('up', 'screen-left')), ['pair-1 A must be screen-left, screen-right or ambiguous'])
    assert.deepEqual(blindVerdictShapeErrors(key('hard'), verdict('ambiguous', 'screen-left')), [])

    // Python's random.Random, which shuffles A and B from the atlas hash.
    const random = new PythonRandom(0x0123456789abcdefn)
    assert.deepEqual([0, 1, 2, 3].map(() => random.getrandbits(32)), [3851240871, 1496727489, 1688815724, 1191980605])
    assert.deepEqual(new PythonRandom(0x0123456789abcdefn).shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), [9, 0, 3, 2, 1, 7, 8, 4, 6, 5])
    assert.deepEqual([0, 1].map(((r) => () => r.getrandbits(32))(new PythonRandom(0n))), [3626764237, 1654615998])

    // test_continuity_outlier_requests_review_without_failing
    const { measureDirectionContinuity } = await load('direction-qa.mjs')
    const { petGeometry } = await load('constants.mjs')
    const { fillRect } = await load('raster.mjs')
    const atlas = blank(1536, 2288)
    for (let index = 0; index < 16; index += 1) {
        const size = index === 4 ? 120 : 50
        const left = (index % 8) * 192 + 20
        const top = (9 + Math.floor(index / 8)) * 208 + 20
        fillRect(atlas, left, top, left + size, top + size, [0, 0, 0])
    }
    const continuity = measureDirectionContinuity(atlas, petGeometry(1))
    assert.equal(continuity.ok, true)
    assert.equal(continuity.reviewRequired, true)
    assert.ok(continuity.warnings.some((warning) => /^067\.5->090 diff is a local outlier/.test(warning)))
})

test('a new 2x pet runs from prepare to a checked v2 package', async (t) => {
    const { root, run, rowsJob } = await newRun(t)
    const at = (...parts) => path.join(run, ...parts)

    // The rows job: nine transparent strips, each with the reference, its guide and the canonical base.
    assert.equal(rowsJob.size, '1536x1024')
    assert.equal(rowsJob.background, 'transparent')
    assert.deepEqual(rowsJob.items.map((item) => item.id), Object.keys(STATE_FRAMES))
    assert.deepEqual(rowsJob.items[0].images.map((image) => image.role), [
        'pet reference',
        'layout guide for 6 frame slots; use for spacing only, do not copy guide lines',
        'canonical identity reference',
    ])
    assert.match((await cli('base', '--run', run, '--image', at('base', 'base.png'))).output.error, /rows were already generated/)

    // mirror-left needs a decision note and keeps frame order.
    assert.match((await cli('mirror-left', '--run', run)).output.error, /mirror-left needs --note/)
    const mirrored = await ok('mirror-left', '--run', run, '--note', 'the pet is symmetric')
    assert.equal(mirrored.strip, 'artifacts/pets/sprout/retry-1/running-left.png')
    const rightStrip = await readRgba(at('rows', 'running-right.png'))
    const leftStrip = await readRgba(at('retry-1', 'running-left.png'))
    const pixel = (image, x, y) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)]
    assert.deepEqual(pixel(leftStrip, 191 - 40, 700), pixel(rightStrip, 40, 700))

    const built = await ok('build', '--run', run)
    assert.equal(built.valid, true)
    assert.equal(built.states['running-left'].source, 'artifacts/pets/sprout/retry-1/running-left.png')
    assert.equal(built.states['running-left'].mirroredFrom, 'artifacts/pets/sprout/rows/running-right.png')
    assert.match(built.suggestedLink, /^\[Sprout preview\]\(image:pets\/sprout\/qa\/preview\.json\)$/)
    const base = await sharp(at('final', 'spritesheet.webp')).metadata()
    assert.deepEqual([base.width, base.height, base.hasAlpha], [3072, 3744, true])
    assert.deepEqual(await sharp(at('frames', 'idle', '00.png')).metadata().then((meta) => [meta.width, meta.height]), [384, 416])

    // A retried running-right makes the mirrored strip stale.
    const retried = await ok('retry', '--run', run, '--state', 'running-right', '--note', 'longer strides', '--short')
    const retryJob = await generate(root, retried.next, 'running-right', makeStrip({ frames: 8, phase: 9 }))
    assert.match(retryJob.items[0].prompt, /^Create pet row `running-right` for `sprout`/)
    assert.match(retryJob.items[0].prompt, /- longer strides\n/)
    const stale = await cli('build', '--run', run)
    assert.equal(stale.exitCode, 1)
    assert.match(stale.output.states['running-left'].errors[0], /mirrored from an older running-right strip/)
    assert.equal(fs.existsSync(at('final', 'spritesheet.webp')), false)
    await ok('mirror-left', '--run', run, '--note', 'still symmetric')
    assert.equal((await ok('build', '--run', run)).valid, true)

    // The look stage starts from the agreed look mechanics.
    assert.match((await cli('look', '--run', run)).output.error, /write qa\/look-mechanics\.md/)
    fs.writeFileSync(at('qa', 'look-mechanics.md'), 'The eye slides across the body; the body and ear stay planted.\n')
    assert.match((await cli('look', '--run', run, '--row', '9')).output.error, /cardinal anchors are not ready/)

    // A hazy cardinal strip fails at the slot edges and is generated again.
    const look1 = await ok('look', '--run', run)
    const cardinalJob = await generate(root, look1.next, 'look-cardinals', hazy(cardinalStrip()))
    assert.equal(cardinalJob.background, 'transparent')
    assert.match(cardinalJob.items[0].prompt, /Contents of `qa\/look-mechanics\.md`:\n\nThe eye slides across the body/)
    assert.deepEqual(cardinalJob.items[0].images.map((image) => image.role).slice(1), [
        'layout guide for four cardinal slots; use for spacing only, do not copy guide lines',
        'canonical identity reference',
        'approved standard-row identity, scale, and baseline reference',
    ])
    const hazyAnchors = await cli('anchors', '--run', run)
    assert.equal(hazyAnchors.exitCode, 1)
    assert.equal(hazyAnchors.output.errors.length, 4)
    assert.equal(fs.existsSync(at('look', 'anchors-approved.png')), false)
    const look2 = await ok('look', '--run', run)
    const crowded = cardinalStrip()
    drawPose(crowded, 384, 820, { scale: 1.5 })
    await generate(root, look2.next, 'look-cardinals', crowded)
    const crowdedAnchors = await cli('anchors', '--run', run)
    assert.deepEqual(crowdedAnchors.output.anchors.map((anchor) => anchor.ok), [false, false, true, true])

    // Repair only the failing directions; the anchors that passed go along as references.
    const repair = await ok('look', '--run', run, '--direction', '090,000')
    const repairJob = readJson(path.join(root, repair.next.jobPath))
    assert.equal(repairJob.size, '1024x1024')
    assert.deepEqual(repairJob.items.map((item) => item.id), ['look-cardinal-000', 'look-cardinal-090'])
    assert.deepEqual(repairJob.items[0].images.slice(-2).map((image) => image.role), ['approved cardinal anchor 180 down', 'approved cardinal anchor 270 screen-left'])
    await generate(root, repair.next, 'look-cardinal-000', makeStrip({ frames: 1, width: 1024, height: 1024, scale: 2, gaze: lookGaze(0) }))
    assert.match((await cli('look', '--run', run, '--direction', '090')).output.error, /run anchors on the newest cardinal images/)
    assert.match((await cli('look', '--run', run, '--direction', '045')).output.error, /unknown --direction: 045/)
    const partly = await cli('anchors', '--run', run)
    assert.deepEqual(partly.output.anchors.map((anchor) => [anchor.source, anchor.ok]), [
        ['look-3/look-cardinal-000.png', true],
        ['look-2/look-cardinals.png', false],
        ['look-2/look-cardinals.png', true],
        ['look-2/look-cardinals.png', true],
    ])
    const repair2 = await ok('look', '--run', run, '--direction', '090')
    await generate(root, repair2.next, 'look-cardinal-090', makeStrip({ frames: 1, width: 1024, height: 1024, scale: 2, gaze: lookGaze(4) }))
    const anchors = await ok('anchors', '--run', run)
    assert.equal(anchors.valid, true)
    assert.deepEqual(anchors.anchors.map((anchor) => anchor.source), ['look-3/look-cardinal-000.png', 'look-4/look-cardinal-090.png', 'look-2/look-cardinals.png', 'look-2/look-cardinals.png'])
    assert.equal(anchors.suggestedLink, '[Sprout cardinal anchors](image:pets/sprout/qa/anchors.json)')

    // Row 9, registered against idle frame 00.
    const row9 = await ok('look', '--run', run, '--row', '9')
    const row9Job = await generate(root, row9.next, 'look-row-9', makeStrip({ frames: 8, gaze: lookGaze(0) }))
    assert.equal(row9Job.items[0].images.at(-1).path, 'pets/sprout/look/anchors-approved.png')
    assert.match((await cli('look', '--run', run, '--row', '10')).output.error, /row 9 is not registered yet/)
    const registered = await ok('register', '--run', run)
    assert.ok(registered.scale > 1 && registered.scale <= 2)
    assert.equal(registered.suggestedLink, '[Sprout row 9](image:pets/sprout/qa/look-row-9.json)')
    assert.deepEqual(await sharp(at('qa', 'look-row-9-registered.png')).metadata().then((meta) => [meta.width, meta.height]), [3072, 416])

    // Row 10 reuses row 9's transform; the atlas, its checks and the blind pair sheet follow.
    const row10 = await ok('look', '--run', run, '--row', '10')
    const row10Job = await generate(root, row10.next, 'look-row-10', makeStrip({ frames: 8, phase: 2, gaze: lookGaze(8) }))
    assert.deepEqual(row10Job.items[0].images.at(-1), { path: 'pets/sprout/look-5/look-row-9.png', role: 'completed first half of the clockwise look loop for row 10 continuity' })
    const assembled = await ok('assemble', '--run', run)
    assert.equal(assembled.valid, true)
    assert.equal(assembled.blindSheet, 'artifacts/pets/sprout/qa/direction-blind-pairs.png')
    assert.equal(fs.existsSync(at('qa', 'look-directions.png')), false, 'labelled sheets wait for the blind verdicts')
    const extended = await sharp(at('final', 'spritesheet-extended.webp')).metadata()
    assert.deepEqual([extended.width, extended.height], [3072, 4576])
    const layout = readJson(at('final', 'spritesheet-extended.json'))
    assert.deepEqual(layout.spritesheetLayout, { columns: 8, rows: 11, cellWidth: 384, cellHeight: 416, lookDirectionCount: 16, neutralLookFrame: { rowIndex: 0, columnIndex: 6 } })
    const answerKey = readJson(at('qa', 'direction-blind-answer-key.json'))
    assert.equal(answerKey.schema_version, 3)
    assert.deepEqual(answerKey.pairs.filter((pair) => pair.gate === 'hard').map((pair) => pair.pair), ['horizontal-4', 'vertical-1'])

    // Blind verdicts: shape problems first, then the check against the key, then they are fixed.
    assert.match((await cli('blind', '--run', run)).output.error, /write the blind verdicts/)
    const verdicts = (pairs) => fs.writeFileSync(at('qa', 'direction-blind-verdicts.json'), JSON.stringify({ pairs }))
    const right = (pair) => ({ pair: pair.pair, A: pair.A.expected_direction, B: pair.B.expected_direction, reason: 'eye position' })
    verdicts(answerKey.pairs.slice(1).map(right))
    const incomplete = await cli('blind', '--run', run)
    assert.deepEqual(incomplete.output.errors, ['missing blind verdict for horizontal-1'])
    assert.equal(fs.existsSync(at('qa', 'look-directions.png')), false)
    verdicts(answerKey.pairs.map(right))
    const blind = await ok('blind', '--run', run)
    assert.equal(blind.valid, true)
    assert.equal(blind.suggestedLink, '[Sprout look directions](image:pets/sprout/qa/look-review.json)')
    for (const file of ['look-directions.png', 'contact-sheet-extended.png', 'look-loop.webp']) assert.ok(fs.existsSync(at('qa', file)))
    verdicts(answerKey.pairs.map((pair) => ({ ...right(pair), reason: 'changed my mind' })))
    assert.match((await cli('blind', '--run', run)).output.error, /cannot be revised once the labels are seen/)
    verdicts(answerKey.pairs.map(right))

    // Package after the labelled semantic review.
    const semantics = (entries) => fs.writeFileSync(at('qa', 'direction-semantics.json'), JSON.stringify({ directions: entries }))
    const entry = (direction, verdict = 'pass') => ({
        direction,
        verdict,
        expected: 'the labelled direction',
        observed: 'the eye points there',
        reason: 'eye position',
        horizontal: 'eye left or right of centre',
        vertical: 'eye above or below centre',
    })
    const missing = await cli('package', '--run', run)
    assert.deepEqual(missing.output.errors, ['write the labelled semantic review to qa/direction-semantics.json'])
    semantics([{ direction: '000', verdict: 'pass', reason: 'up' }, { direction: '022.5', verdict: 'pass', expected: 'up-right', observed: 'up-right', reason: 'x' }])
    const thin = (await cli('package', '--run', run)).output.errors
    assert.deepEqual(thin.slice(0, 2), ['000 needs "expected", "observed"', '022.5 needs "horizontal", "vertical"'])
    assert.equal(thin.length, 2 + 14)
    semantics([...LOOK_LABELS.slice(0, 15).map((label) => entry(label)), entry('337.5', 'fail')])
    assert.deepEqual((await cli('package', '--run', run)).output.errors, ['337.5 failed the semantic review; generate row 10 again'])
    semantics(LOOK_LABELS.map((label) => entry(label)))
    fs.writeFileSync(at('qa', 'blind-review-resolution.json'), JSON.stringify({ resolutions: [{ decision: 'accept', severity: 'major', failed_checks: ['x'], evidence: 'y', reviewed_by: 'parent' }] }))
    assert.match((await cli('package', '--run', run)).output.errors[0], /only a minor issue can be accepted/)
    fs.rmSync(at('qa', 'blind-review-resolution.json'))
    const packaged = await ok('package', '--run', run)
    assert.equal(packaged.valid, true)
    assert.equal(packaged.package, 'artifacts/pets/sprout/package')
    assert.equal(packaged.size, '3072x4576')
    assert.deepEqual(readJson(at('package', 'pet.json')), {
        id: 'sprout',
        displayName: 'Sprout',
        description: 'A small sprout.',
        spriteVersionNumber: 2,
        spritesheetPath: 'spritesheet.webp',
    })
    const checked = await ok('check', '--package', at('package'))
    assert.deepEqual([checked.valid, checked.spriteVersionNumber, checked.scale, checked.errors], [true, 2, 2, []])
    const packageAtlas = await readRgba(at('package', 'spritesheet.webp'))
    assert.deepEqual([0, 3071, 4576 * 3072 - 3072, 4576 * 3072 - 1].map((index) => packageAtlas.data[index * 4 + 3]), [0, 0, 0, 0])

    // A newer row 9 makes everything after the registration stale.
    const newer = await ok('look', '--run', run, '--row', '9')
    await generate(root, newer.next, 'look-row-9', makeStrip({ frames: 8, phase: 4, gaze: lookGaze(0) }))
    assert.match((await cli('package', '--run', run)).output.error, /newer row 9 than the registered one/)
    const again = await ok('register', '--run', run)
    assert.ok(again.cleared.includes('package') && again.cleared.includes('qa/direction-blind-verdicts.json'))
    assert.match((await cli('assemble', '--run', run)).output.error, /no row 10 generated after the registered row 9/)
})

test('upgrade mode turns a 1x 9-row atlas into a 1536x2288 v2 pet', async (t) => {
    const { root, artifacts } = workspace(t)
    process.chdir(root)
    // Colour under fully transparent pixels, as lossy WebP leaves it, is cleared rather than refused.
    const residue = makeAtlas({ scale: 1 })
    for (let index = 0; index < residue.data.length; index += 4) {
        if (residue.data[index + 3] === 0) residue.data.set([255, 0, 255], index)
    }
    await writeRgba(residue, path.join(artifacts, 'attached-image.png'))
    const run = path.join(artifacts, 'pets', 'old')
    const at = (...parts) => path.join(run, ...parts)
    const common = ['--id', 'old', '--name', 'Old', '--description', 'An old pet.']

    await writeRgba(blank(1536, 2288), path.join(artifacts, 'tall.png'))
    assert.match((await cli('prepare', '--run', run, '--from-atlas', 'artifacts/tall.png', ...common)).output.error, /must be a 9-row pet atlas/)
    assert.match((await cli('prepare', '--run', run, '--from-atlas', 'artifacts/attached-image.png', ...common, '--style', 'pixel')).output.error, /not used with --from-atlas/)
    const prepared = await ok('prepare', '--run', run, '--from-atlas', 'artifacts/attached-image.png', ...common)
    assert.deepEqual([prepared.mode, prepared.scale], ['upgrade', 1])
    assert.equal(prepared.suggestedLink, '[Old rows 0-8](image:pets/old/qa/source-atlas.json)')
    assert.deepEqual(fs.readdirSync(at('references', 'layout-guides')).sort(), ['look-cardinals.png', 'look-row-10.png', 'look-row-9.png'])
    assert.deepEqual(await sharp(at('references', 'canonical-base.png')).metadata().then((meta) => [meta.width, meta.height]), [192, 208])
    assert.match((await cli('build', '--run', run)).output.error, /not used in an upgrade run/)
    assert.match((await cli('mirror-left', '--run', run, '--note', 'x')).output.error, /not used in an upgrade run/)

    fs.writeFileSync(at('qa', 'look-mechanics.md'), 'The eye slides across the body.\n')
    await generate(root, (await ok('look', '--run', run)).next, 'look-cardinals', cardinalStrip())
    await ok('anchors', '--run', run)
    await generate(root, (await ok('look', '--run', run, '--row', '9')).next, 'look-row-9', makeStrip({ frames: 8, gaze: lookGaze(0) }))
    const registered = await ok('register', '--run', run)
    assert.ok(registered.scale < 1, 'the 1x look cells are shrunk from the generated strip, never enlarged')
    await generate(root, (await ok('look', '--run', run, '--row', '10')).next, 'look-row-10', makeStrip({ frames: 8, phase: 2, gaze: lookGaze(8) }))
    await ok('assemble', '--run', run)
    const answerKey = readJson(at('qa', 'direction-blind-answer-key.json'))
    fs.writeFileSync(at('qa', 'direction-blind-verdicts.json'), JSON.stringify({
        pairs: answerKey.pairs.map((pair) => ({ pair: pair.pair, A: pair.A.expected_direction, B: pair.B.expected_direction })),
    }))
    await ok('blind', '--run', run)
    fs.writeFileSync(at('qa', 'direction-semantics.json'), JSON.stringify({
        directions: LOOK_LABELS.map((direction) => ({ direction, verdict: 'pass', expected: 'x', observed: 'x', reason: 'eye', horizontal: 'eye', vertical: 'eye' })),
    }))
    const packaged = await ok('package', '--run', run)
    assert.equal(packaged.size, '1536x2288')
    const atlas = await readRgba(at('package', 'spritesheet.webp'))
    assert.deepEqual([atlas.width, atlas.height], [1536, 2288])
    const source = await readRgba(path.join(artifacts, 'attached-image.png'))
    assert.ok(source.data.some((value, index) => index % 4 === 0 && value === 255 && source.data[index + 3] === 0), 'the source keeps its residue')
    for (let index = 0; index < source.data.length; index += 4) {
        if (source.data[index + 3] === 0) source.data.fill(0, index, index + 3)
    }
    const rowsEqual = Buffer.from(atlas.data.subarray(0, 1872 * 1536 * 4)).equals(Buffer.from(source.data.subarray(0, 1872 * 1536 * 4)))
    assert.equal(rowsEqual, false, 'the neutral slot is filled')
    const cell = (image, row, column) => {
        const out = []
        for (let y = row * 208; y < (row + 1) * 208; y += 1) out.push(...image.data.subarray((y * 1536 + column * 192) * 4, (y * 1536 + (column + 1) * 192) * 4))
        return Buffer.from(out)
    }
    assert.ok(cell(atlas, 1, 3).equals(cell(source, 1, 3)), 'rows 0-8 are reused as they were')
    assert.ok(cell(atlas, 0, 6).equals(cell(source, 0, 0)), 'the first idle frame becomes the neutral frame')
    assert.equal((await ok('check', '--package', at('package'))).spriteVersionNumber, 2)
})

test('check accepts exactly the sizes and versions pet storage accepts', async (t) => {
    const { artifacts } = workspace(t)
    const pack = async (name, manifest, atlas) => {
        const dir = path.join(artifacts, name)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'pet.json'), JSON.stringify({ id: name, displayName: name, description: 'A pet.', spritesheetPath: 'spritesheet.png', ...manifest }))
        if (atlas) await writeRgba(atlas, path.join(dir, 'spritesheet.png'))
        return cli('check', '--package', dir)
    }
    const v1 = await pack('v1', {}, makeAtlas({ scale: 1 }))
    assert.deepEqual([v1.exitCode, v1.output.spriteVersionNumber, v1.output.scale, v1.output.errors], [0, 1, 1, []])
    const v1x2 = await pack('v1x2', { spriteVersionNumber: 1 }, makeAtlas({ scale: 2 }))
    assert.deepEqual([v1x2.exitCode, v1x2.output.scale], [0, 2])
    const v2 = await pack('v2', { spriteVersionNumber: 2 }, makeAtlas({ scale: 1, rows: 11 }))
    assert.deepEqual([v2.exitCode, v2.output.spriteVersionNumber], [0, 2])
    assert.match(v2.output.suggestedLink, /^\[v2 contact sheet\]\(image:v2\/qa\/manifest\.json\)$/)

    const unversioned = await pack('unversioned', {}, makeAtlas({ scale: 1, rows: 11 }))
    assert.equal(unversioned.exitCode, 1)
    assert.match(unversioned.output.errors[0], /needs "spriteVersionNumber": 2/)
    const v3 = await pack('v3', { spriteVersionNumber: 3 }, makeAtlas({ scale: 1 }))
    assert.deepEqual(v3.output.errors, ['spriteVersionNumber must be 1 or 2 when present'])
    const wrongRows = await pack('wrong-rows', { spriteVersionNumber: 2 }, makeAtlas({ scale: 2 }))
    assert.match(wrongRows.output.errors[0], /must be 1536x2288 or 3072x4576 pixels; this one is 3072x3744/)
    const emptyNeutral = makeAtlas({ scale: 1, rows: 11 })
    for (let y = 0; y < 208; y += 1) emptyNeutral.data.fill(0, (y * 1536 + 6 * 192) * 4, (y * 1536 + 7 * 192) * 4)
    assert.match((await pack('empty-neutral', { spriteVersionNumber: 2 }, emptyNeutral)).output.errors[0], /^idle row 0 column 6 is empty or too sparse/)
    const nested = await pack('nested', { spritesheetPath: 'sheets/spritesheet.png' })
    assert.ok(nested.output.errors.includes('spritesheetPath must name a PNG or WebP file in the package root'))
})

test('the CLI reports usage problems as one JSON object and keeps paths inside artifacts/', async (t) => {
    const { root, artifacts } = workspace(t)
    const outside = await cli('prepare', '--run', path.join(root, 'elsewhere', 'run'), '--id', 'x', '--name', 'x', '--description', 'x', '--notes', 'x')
    assert.deepEqual(outside.output, { ok: false, error: `--run must be a directory inside an artifacts/ directory: ${path.join(root, 'elsewhere', 'run')}` })
    assert.equal(fs.existsSync(path.join(root, 'elsewhere')), false)
    const image = path.join(root, 'reference.png')
    await writeRgba(makeStrip({ frames: 1, width: 64, height: 64, scale: 0.2 }), image)
    const reference = await cli('prepare', '--run', path.join(artifacts, 'run'), '--id', 'x', '--name', 'x', '--description', 'x', '--notes', 'x', '--reference', image)
    assert.equal(reference.output.error, `--reference must be an image file inside artifacts/: ${image}`)
    assert.equal(fs.existsSync(path.join(artifacts, 'run')), false)
    assert.match((await cli('look', '--run', path.join(artifacts, 'missing'))).output.error, /no run\.json .* run prepare first/)

    const run = (...args) => spawnSync(process.execPath, [petScript, ...args], { cwd: root, encoding: 'utf8' })
    const prepared = run('prepare', '--run', 'artifacts/cli', '--id', 'cli-pet', '--name', 'Cli', '--description', 'A pet.', '--notes', 'a pet')
    assert.equal(prepared.status, 0, prepared.stderr)
    assert.equal(prepared.stderr, '')
    const output = JSON.parse(prepared.stdout)
    assert.equal(output.run, 'artifacts/cli')
    assert.equal(prepared.stdout, `${JSON.stringify(output, null, 2)}\n`)
    const unknown = run('hatch')
    assert.equal(unknown.status, 1)
    assert.deepEqual(JSON.parse(unknown.stdout), {
        ok: false,
        error: 'usage: node pet.mjs <prepare|base|retry|mirror-left|build|look|anchors|register|assemble|blind|package|check> [--flag value]...',
    })
    assert.match(JSON.parse(run('build', '--run', 'artifacts/cli', '--mirror-left').stdout).error, /^build: Unknown option '--mirror-left'/)
    assert.match(JSON.parse(run('look', '--run', 'artifacts/cli', '--row', '9', '--direction', '090').stdout).error, /rows 0-8 are not ready/)
})
