// Run setup and rows 0-8: prepare, base, retry, mirror-left and build, plus check for any pet
// package. Each command returns { output, exitCode }; usage problems throw CliError. The look
// stage and packaging live in look-commands.mjs.

import fs from 'node:fs/promises'
import path from 'node:path'

import sharp from 'sharp'

import { loadNativeAlpha } from './alpha.mjs'
import { atlasScale, composeAtlas, validateAtlas } from './atlas.mjs'
import {
    DEFAULT_SPRITE_VERSION,
    MAX_DESCRIPTION,
    MAX_DISPLAY_NAME,
    MAX_SPRITESHEET_BYTES,
    MAX_SPRITESHEET_PATH,
    NEW_PET_SCALE,
    PET_ID_PATTERN,
    petGeometry,
    ROW_BY_STATE,
    ROWS,
    SCALES,
    STANDARD_ROW_COUNT,
    STATES,
    VERSION_ROWS,
} from './constants.mjs'
import { makeContactSheet } from './contact-sheet.mjs'
import { extractStrip, mirrorSlotsPreservingOrder } from './extract.mjs'
import { inspectRow } from './inspect.mjs'
import { drawLayoutGuide, LAYOUT_GUIDES } from './layout-guides.mjs'
import { artifactPath, CliError, exists, resolveInArtifacts, resolveInputImage, toolPath } from './paths.mjs'
import { basePetPrompt, retryRowPrompt, rowPrompt, STYLE_PRESETS } from './prompts.mjs'
import { clearTransparentRgb, mirror, readImage, readImageInfo, writeAnimatedWebp, writeLosslessWebp, writePng, writeRgbPng } from './raster.mjs'
import { baseNeutralCell } from './register.mjs'
import {
    BASE_ATLAS,
    CANONICAL_BASE,
    cleanText,
    CONTACT_SHEET,
    frameName,
    LAYOUT_GUIDE_DIR,
    loadChecked,
    MAX_REFERENCES,
    newestStrip,
    nextAttempt,
    nextStep,
    openRun,
    removePaths,
    requireNewRun,
    requireText,
    REVIEW,
    RUN_FILE,
    runRelative,
    saveRun,
    SINGLE_SIZE,
    STRIP_SIZE,
    withoutFinalStop,
    writeGallery,
    writeJson,
} from './run.mjs'

const LOOK_GUIDES = new Set(['look-row-9', 'look-row-10', 'look-cardinals'])
const MIRROR_TRANSFORM = 'framewise-horizontal-mirror-preserving-order'

/** Reference images, as the job files name them, in the order upstream attaches them. */
export function referenceImages({ run, artifactsRoot, pet }) {
    return pet.references.map((relative) => ({ path: artifactPath(artifactsRoot, path.join(run, relative)), role: 'pet reference' }))
}

export function guideImage({ run, artifactsRoot }, name, role) {
    return { path: artifactPath(artifactsRoot, path.join(run, LAYOUT_GUIDE_DIR, `${name}.png`)), role }
}

export function canonicalImage({ run, artifactsRoot }) {
    return { path: artifactPath(artifactsRoot, path.join(run, CANONICAL_BASE)), role: 'canonical identity reference' }
}

function rowImages(context, { state, frames }, extra = []) {
    return [
        ...referenceImages(context),
        guideImage(context, state, `layout guide for ${frames} frame slots; use for spacing only, do not copy guide lines`),
        canonicalImage(context),
        ...extra,
    ]
}

/** Rows generated as a batch: every request asks for a native transparent PNG. */
export async function writeImageJob(file, title, size, items) {
    await writeJson(file, { title, size, outputFormat: 'png', background: 'transparent', items })
}

const alphaFailure = (artifactsRoot, file, error) => ({ image: toolPath(artifactsRoot, file), error })

/** Decode and check an uploaded 9-row atlas for an upgrade run. */
async function loadSourceAtlas(file, raw) {
    const info = await readImageInfo(file)
    if (!info) throw new CliError(`--from-atlas cannot be decoded as an image: ${raw}`)
    const scale = atlasScale(info.width)
    if (!scale || info.height !== petGeometry(scale).atlasHeight(STANDARD_ROW_COUNT)) {
        throw new CliError(`--from-atlas must be a 9-row pet atlas, 1536x1872 (1x) or 3072x3744 (2x); got ${info.width}x${info.height}`)
    }
    const checked = await loadNativeAlpha(file, raw)
    if (checked.error) throw new CliError(`--from-atlas: ${checked.error}`)
    // Upstream composites the base rows onto a cleared atlas, which zeroes the RGB of fully transparent
    // pixels, so colour left there (common in lossy WebP) is not a reason to refuse the atlas.
    clearTransparentRgb(checked.image)
    const validation = validateAtlas(checked.image, { format: info.format, hasAlpha: info.hasAlpha, scale, rows: [STANDARD_ROW_COUNT] })
    if (!validation.ok) {
        const shown = validation.errors.slice(0, 6).join('; ')
        throw new CliError(`--from-atlas is not a valid pet atlas: ${shown}${validation.errors.length > 6 ? '; …' : ''}`)
    }
    return { image: checked.image, scale, extension: path.extname(file).toLowerCase() }
}

export async function prepare(options) {
    const upgrade = options['from-atlas'] !== undefined
    const id = cleanText(options.id)
    if (!PET_ID_PATTERN.test(id)) throw new CliError('--id must be 1-64 lowercase letters, digits or hyphens, starting with a letter or digit')
    const name = requireText(options.name, '--name', MAX_DISPLAY_NAME)
    const description = requireText(options.description, '--description', MAX_DESCRIPTION)
    let notes = withoutFinalStop(cleanText(options.notes))
    let style = 'auto'
    let styleNotes = ''
    if (upgrade) {
        if (options.style !== undefined || options['style-notes'] !== undefined) {
            throw new CliError('--style and --style-notes are not used with --from-atlas; the look rows follow the source atlas')
        }
    } else {
        notes = withoutFinalStop(requireText(options.notes, '--notes'))
        style = cleanText(options.style ?? 'auto').toLowerCase()
        if (!Object.hasOwn(STYLE_PRESETS, style)) throw new CliError(`--style must be one of: ${Object.keys(STYLE_PRESETS).join(', ')}`)
        styleNotes = withoutFinalStop(cleanText(options['style-notes']))
    }
    const referenceArgs = options.reference ?? []
    if (referenceArgs.length > MAX_REFERENCES) throw new CliError(`at most ${MAX_REFERENCES} --reference images`)

    const { dir: run, artifactsRoot } = await resolveInArtifacts(options.run, '--run')
    const existed = await exists(run)
    if (existed) {
        if (!(await fs.stat(run)).isDirectory()) throw new CliError(`--run is not a directory: ${options.run}`)
        if ((await fs.readdir(run)).length > 0) throw new CliError(`--run must be a new or empty directory: ${options.run}`)
    }
    const sources = []
    for (const raw of referenceArgs) {
        const source = await resolveInputImage(raw, artifactsRoot, '--reference')
        if (!(await readImageInfo(source))) throw new CliError(`--reference cannot be decoded as an image: ${raw}`)
        sources.push(source)
    }
    let atlas = null
    if (upgrade) {
        const raw = cleanText(options['from-atlas'])
        if (!raw) throw new CliError('--from-atlas must not be empty')
        const file = await resolveInputImage(raw, artifactsRoot, '--from-atlas')
        atlas = { file, ...(await loadSourceAtlas(file, raw)) }
    }
    const scale = atlas?.scale ?? NEW_PET_SCALE
    const geometry = petGeometry(scale)

    await fs.mkdir(path.join(run, 'jobs'), { recursive: true })
    try {
        const references = []
        for (const [index, source] of sources.entries()) {
            const relative = `references/reference-${String(index + 1).padStart(2, '0')}${path.extname(source).toLowerCase()}`
            await fs.mkdir(path.join(run, 'references'), { recursive: true })
            await fs.copyFile(source, path.join(run, relative))
            references.push(relative)
        }
        const guideDir = path.join(run, LAYOUT_GUIDE_DIR)
        await fs.mkdir(guideDir, { recursive: true })
        for (const { name: guide, frames } of LAYOUT_GUIDES) {
            if (upgrade && !LOOK_GUIDES.has(guide)) continue
            await writeRgbPng(drawLayoutGuide(frames), path.join(guideDir, `${guide}.png`))
        }

        const pet = { id, name, description, notes, style, styleNotes, references, scale, mode: upgrade ? 'upgrade' : 'new', createdAt: new Date().toISOString() }
        let suggestedLink = null
        if (upgrade) {
            pet.sourceAtlas = `references/source-atlas${atlas.extension}`
            await fs.copyFile(atlas.file, path.join(run, pet.sourceAtlas))
            const base = atlas.image
            await fs.mkdir(path.join(run, 'final'), { recursive: true })
            await writeLosslessWebp(base, path.join(run, BASE_ATLAS))
            await fs.mkdir(path.join(run, 'qa'), { recursive: true })
            await writeRgbPng(await makeContactSheet(base, geometry), path.join(run, CONTACT_SHEET))
            await writePng(baseNeutralCell(base, geometry), path.join(run, CANONICAL_BASE))
            suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'source-atlas.json'), `${name} rows 0-8`, [
                { id: 'contact-sheet', label: 'Contact sheet', file: path.join(run, CONTACT_SHEET) },
            ])
        } else {
            pet.mirrorLeft = null
            const images = referenceImages({ run, artifactsRoot, pet })
            await writeImageJob(path.join(run, 'jobs', 'base.json'), `${name} base`, SINGLE_SIZE, [
                { id: 'base', label: `${name} base`, prompt: basePetPrompt(pet), ...(images.length > 0 ? { images } : {}) },
            ])
        }
        await writeJson(path.join(run, RUN_FILE), pet)
        const output = { ok: true, run: toolPath(artifactsRoot, run), mode: pet.mode, scale }
        if (upgrade) output.suggestedLink = suggestedLink
        else output.next = nextStep(artifactsRoot, path.join(run, 'base'), path.join(run, 'jobs', 'base.json'))
        return { output, exitCode: 0 }
    } catch (error) {
        await fs.rm(run, { recursive: true, force: true })
        if (existed) await fs.mkdir(run)
        throw error
    }
}

export async function base(options) {
    const context = await openRun(options.run)
    requireNewRun(context, 'base')
    const { run, artifactsRoot, pet } = context
    if ((await exists(path.join(run, 'rows'))) || (await nextAttempt(run, 'retry')) > 1) {
        throw new CliError('rows were already generated from the current base; to change the base, prepare a new run')
    }
    const source = await resolveInputImage(options.image, artifactsRoot, '--image')
    const checked = await loadChecked(source, artifactsRoot)
    if (checked.error) {
        return {
            output: { ok: true, valid: false, errors: [checked.error], nativeAlphaFailures: [alphaFailure(artifactsRoot, source, checked.error)] },
            exitCode: 1,
        }
    }
    const canonical = path.join(run, CANONICAL_BASE)
    await fs.mkdir(path.dirname(canonical), { recursive: true })
    if ((await readImageInfo(source))?.format === 'png') await fs.copyFile(source, canonical)
    else await sharp(source).png().toFile(canonical)

    const jobFile = path.join(run, 'jobs', 'rows.json')
    await writeImageJob(
        jobFile,
        `${pet.name} rows`,
        STRIP_SIZE,
        ROWS.map((row) => ({ id: row.state, label: row.state, prompt: rowPrompt(pet, row), images: rowImages(context, row) }))
    )
    return { output: { ok: true, valid: true, next: nextStep(artifactsRoot, path.join(run, 'rows'), jobFile) }, exitCode: 0 }
}

function parseStates(values, flag) {
    const states = [...new Set(values.flatMap((value) => value.split(',')).map(cleanText).filter(Boolean))]
    const unknown = states.filter((state) => !ROW_BY_STATE.has(state))
    if (unknown.length > 0) throw new CliError(`unknown ${flag}: ${unknown.join(', ')}; expected one of ${STATES.join(', ')}`)
    return states
}

export async function retry(options) {
    const context = await openRun(options.run)
    requireNewRun(context, 'retry')
    const { run, artifactsRoot, pet } = context
    const states = parseStates(options.state, '--state')
    if (!(await exists(path.join(run, CANONICAL_BASE)))) throw new CliError('no canonical base yet; run base first')
    const note = cleanText(options.note)
    const promptFor = options.short ? retryRowPrompt : rowPrompt

    const items = []
    for (const state of states) {
        const row = ROW_BY_STATE.get(state)
        const extra = []
        if (state === 'running-left') {
            const right = await newestStrip(run, 'running-right')
            if (right) extra.push({ path: artifactPath(artifactsRoot, right.file), role: 'rightward gait reference for leftward row decision' })
        }
        items.push({ id: state, label: state, prompt: promptFor(pet, row, note), images: rowImages(context, row, extra) })
    }
    const number = await nextAttempt(run, 'retry')
    const jobFile = path.join(run, 'jobs', `retry-${number}.json`)
    await writeImageJob(jobFile, `${pet.name} retry ${number}`, STRIP_SIZE, items)
    return { output: { ok: true, next: nextStep(artifactsRoot, path.join(run, `retry-${number}`), jobFile) }, exitCode: 0 }
}

/** Port of derive_running_left_from_running_right.py: mirror each slot in place, keeping frame order. */
export async function mirrorLeft(options) {
    const context = await openRun(options.run)
    requireNewRun(context, 'mirror-left')
    const { run, artifactsRoot, pet } = context
    const note = requireText(options.note, '--note')
    const right = await newestStrip(run, 'running-right')
    if (!right) throw new CliError('no running-right strip yet')
    const checked = await loadChecked(right.file, artifactsRoot)
    if (checked.error) {
        return {
            output: { ok: true, valid: false, errors: [checked.error], nativeAlphaFailures: [alphaFailure(artifactsRoot, right.file, checked.error)] },
            exitCode: 1,
        }
    }
    const number = await nextAttempt(run, 'retry')
    const strip = path.join(run, `retry-${number}`, 'running-left.png')
    await fs.mkdir(path.dirname(strip), { recursive: true })
    await writePng(mirrorSlotsPreservingOrder(checked.image, ROW_BY_STATE.get('running-right').frames, mirror), strip)
    pet.mirrorLeft = {
        strip: runRelative(run, strip),
        from: runRelative(run, right.file),
        note,
        at: new Date().toISOString(),
    }
    await saveRun(context)
    return {
        output: { ok: true, valid: true, strip: toolPath(artifactsRoot, strip), from: toolPath(artifactsRoot, right.file), note, transform: MIRROR_TRANSFORM },
        exitCode: 0,
    }
}

function parseStableSlots(values = []) {
    return new Set(values.length > 0 ? parseStates(values, '--stable-slots state') : [])
}

export async function build(options) {
    const context = await openRun(options.run)
    requireNewRun(context, 'build')
    const { run, artifactsRoot, pet, geometry } = context
    const stableSlots = parseStableSlots(options['stable-slots'])
    const framesDir = path.join(run, 'frames')
    const previewDir = path.join(run, 'qa', 'previews')
    await removePaths(run, ['frames', 'qa/previews', REVIEW, CONTACT_SHEET, 'qa/preview.json', BASE_ATLAS])
    await fs.mkdir(previewDir, { recursive: true })

    const states = {}
    const frameDetails = {}
    const framesByState = new Map()
    const nativeAlphaFailures = []
    for (const row of ROWS) {
        const entry = { source: null, method: null, errors: [], warnings: [] }
        states[row.state] = entry
        const strip = await newestStrip(run, row.state)
        if (!strip) {
            entry.errors.push(`no strip for ${row.state}: expected rows/${row.state}.png or retry-N/${row.state}.png`)
            continue
        }
        entry.source = toolPath(artifactsRoot, strip.file)
        if (row.state === 'running-left' && pet.mirrorLeft?.strip === runRelative(run, strip.file)) {
            entry.mirroredFrom = toolPath(artifactsRoot, path.join(run, pet.mirrorLeft.from))
            const right = await newestStrip(run, 'running-right')
            if (!right || runRelative(run, right.file) !== pet.mirrorLeft.from) {
                entry.errors.push('running-left was mirrored from an older running-right strip; run mirror-left again or retry running-left')
            }
        }
        const checked = await loadChecked(strip.file, artifactsRoot)
        if (checked.error) {
            entry.errors.push(checked.error)
            nativeAlphaFailures.push({ state: row.state, ...alphaFailure(artifactsRoot, strip.file, checked.error) })
            continue
        }
        const allowStableSlots = stableSlots.has(row.state)
        const extracted = await extractStrip(checked.image, row.frames, { method: allowStableSlots ? 'stable-slots' : 'auto', geometry })
        entry.method = extracted.method
        const { frames } = extracted
        framesByState.set(row.state, frames)
        entry.frames = frames.length
        const stateDir = path.join(framesDir, row.state)
        await fs.mkdir(stateDir, { recursive: true })
        for (const [index, frame] of frames.entries()) await writePng(frame, path.join(stateDir, frameName(index)))
        const inspection = inspectRow({ state: row.state, frames, expected: row.frames, method: extracted.method, allowStableSlots, geometry })
        entry.errors.push(...inspection.errors)
        entry.warnings.push(...inspection.warnings)
        frameDetails[row.state] = inspection.frames.map((detail) => ({ ...detail, file: toolPath(artifactsRoot, path.join(stateDir, frameName(detail.index))) }))
    }

    const atlas = composeAtlas(framesByState, geometry)
    const failedRows = new Set(ROWS.filter((row) => states[row.state].errors.length > 0).map((row) => row.row))
    const atlasCheck = validateAtlas(atlas, { format: 'webp', hasAlpha: true, scale: pet.scale, rows: [STANDARD_ROW_COUNT], skippedRows: failedRows })
    const errors = [...atlasCheck.errors]

    await writeRgbPng(await makeContactSheet(atlas, geometry), path.join(run, CONTACT_SHEET))
    const galleryItems = [{ id: 'contact-sheet', label: 'Contact sheet', file: path.join(run, CONTACT_SHEET) }]
    for (const row of ROWS) {
        const frames = framesByState.get(row.state)
        if (!frames) continue
        const preview = path.join(previewDir, `${row.state}.webp`)
        await writeAnimatedWebp(frames, row.durations.slice(0, frames.length), preview)
        galleryItems.push({ id: row.state, label: row.state, file: preview })
    }
    const suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'preview.json'), `${pet.name} preview`, galleryItems)

    let valid = failedRows.size === 0 && errors.length === 0
    let written = null
    if (valid) {
        const sheetFile = path.join(run, BASE_ATLAS)
        await fs.mkdir(path.dirname(sheetFile), { recursive: true })
        await writeLosslessWebp(atlas, sheetFile)
        const info = await readImageInfo(sheetFile)
        written = validateAtlas(await readImage(sheetFile), { format: info?.format, hasAlpha: info?.hasAlpha, scale: pet.scale, rows: [STANDARD_ROW_COUNT] })
        if (!written.ok) {
            errors.push(...written.errors.map((error) => `written atlas: ${error}`))
            await fs.rm(sheetFile, { force: true })
            valid = false
        }
    }

    await writeJson(path.join(run, REVIEW), {
        valid,
        run: toolPath(artifactsRoot, run),
        builtAt: new Date().toISOString(),
        scale: pet.scale,
        stableSlots: [...stableSlots],
        mirrorLeft: pet.mirrorLeft,
        states: Object.fromEntries(ROWS.map(({ state }) => [state, { ...states[state], frameDetails: frameDetails[state] ?? [] }])),
        atlas: {
            errors: atlasCheck.errors,
            warnings: atlasCheck.warnings,
            skippedRows: [...failedRows],
            transparentRgbResiduePixels: atlasCheck.transparentRgbResiduePixels,
            cells: atlasCheck.cells,
        },
        writtenAtlas: written && { format: written.format, errors: written.errors, transparentRgbResiduePixels: written.transparentRgbResiduePixels },
        nativeAlphaFailures,
        errors,
    })

    const output = { ok: true, valid, run: toolPath(artifactsRoot, run), scale: pet.scale, states, errors }
    if (nativeAlphaFailures.length > 0) output.nativeAlphaFailures = nativeAlphaFailures
    output.atlas = valid ? toolPath(artifactsRoot, path.join(run, BASE_ATLAS)) : null
    output.suggestedLink = suggestedLink
    return { output, exitCode: valid ? 0 : 1 }
}

/** pet.json field errors, as src/lib/server/pet-storage.ts reports them on install. */
function manifestErrors(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return ['pet.json must be an object']
    const errors = []
    const text = (key, maxLength) => {
        const value = manifest[key]
        if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
            errors.push(`${key} must be a non-empty string no longer than ${maxLength} characters`)
            return null
        }
        return value.trim()
    }
    const id = text('id', 64)
    if (id !== null && !PET_ID_PATTERN.test(id)) errors.push('id must use lowercase letters, digits, and hyphens')
    text('displayName', MAX_DISPLAY_NAME)
    text('description', MAX_DESCRIPTION)
    const sheet = text('spritesheetPath', MAX_SPRITESHEET_PATH)
    if (sheet !== null && (path.basename(sheet) !== sheet || !/\.(png|webp)$/i.test(sheet))) {
        errors.push('spritesheetPath must name a PNG or WebP file in the package root')
    }
    return errors
}

/** Codex reads a pet.json without spriteVersionNumber as version 1; anything but 1 or 2 is an error. */
function spriteVersion(manifest) {
    const value = manifest && typeof manifest === 'object' ? manifest.spriteVersionNumber : undefined
    if (value === undefined) return DEFAULT_SPRITE_VERSION
    return VERSION_ROWS.has(value) ? value : null
}

function sizeError(version, info) {
    const rows = VERSION_ROWS.get(version)
    const sizes = SCALES.map((scale) => {
        const geometry = petGeometry(scale)
        return `${geometry.atlasWidth}x${geometry.atlasHeight(rows)}`
    })
    return `a spriteVersionNumber ${version} spritesheet has ${rows} rows and must be ${sizes.join(' or ')} pixels; ` +
        `this one is ${info.width}x${info.height}. An 11-row spritesheet needs "spriteVersionNumber": 2 in pet.json`
}

/**
 * Check a package directory the way install_pet reads it, then validate its atlas (port of
 * validate_atlas.py; an 11-row atlas is checked as v2). Returns the decoded atlas when it can
 * be drawn.
 */
export async function checkPackageDir(dir) {
    const errors = []
    const warnings = []
    let manifest = null
    try {
        manifest = JSON.parse(await fs.readFile(path.join(dir, 'pet.json'), 'utf8'))
    } catch (error) {
        errors.push(error.code === 'ENOENT' ? 'missing pet.json' : 'pet.json is not valid JSON')
    }
    if (manifest !== null) errors.push(...manifestErrors(manifest))
    const version = manifest === null ? null : spriteVersion(manifest)
    if (manifest !== null && version === null) errors.push('spriteVersionNumber must be 1 or 2 when present')

    const sheetName = typeof manifest?.spritesheetPath === 'string' ? manifest.spritesheetPath.trim() : ''
    const sheetFile = sheetName && path.basename(sheetName) === sheetName ? path.join(dir, sheetName) : null
    let atlas = null
    let scale = null
    if (sheetFile) {
        const stat = await fs.stat(sheetFile).catch(() => null)
        const info = stat?.isFile() ? await readImageInfo(sheetFile) : null
        if (!stat?.isFile()) errors.push(`missing ${sheetName}`)
        else if (stat.size > MAX_SPRITESHEET_BYTES) errors.push(`${sheetName} is larger than 20 MiB`)
        else if (!info) errors.push(`${sheetName} cannot be decoded as an image`)
        else if (version !== null) {
            const rows = VERSION_ROWS.get(version)
            scale = atlasScale(info.width)
            if (!scale || info.height !== petGeometry(scale).atlasHeight(rows)) {
                errors.push(sizeError(version, info))
                scale = null
            } else {
                atlas = await readImage(sheetFile)
                const result = validateAtlas(atlas, { format: info.format, hasAlpha: info.hasAlpha, scale, rows: [rows] })
                errors.push(...result.errors)
                warnings.push(...result.warnings)
            }
            const expected = path.extname(sheetName).slice(1).toLowerCase()
            if ((info.format === 'png' || info.format === 'webp') && expected !== info.format) {
                warnings.push(`${sheetName} contains ${info.format.toUpperCase()} data`)
            }
        }
    }
    return { errors, warnings, manifest, spriteVersionNumber: version, scale, atlas }
}

export async function check(options) {
    const { dir, artifactsRoot } = await resolveInArtifacts(options.package, '--package')
    if (!(await fs.stat(dir).then((stat) => stat.isDirectory(), () => false))) {
        throw new CliError(`--package is not a directory: ${options.package}`)
    }
    const result = await checkPackageDir(dir)
    let suggestedLink = null
    if (result.atlas) {
        const qaDir = path.join(dir, 'qa')
        await fs.mkdir(qaDir, { recursive: true })
        const sheet = path.join(qaDir, 'contact-sheet.png')
        await writeRgbPng(await makeContactSheet(result.atlas, petGeometry(result.scale)), sheet)
        const name = typeof result.manifest?.displayName === 'string' && result.manifest.displayName.trim() ? result.manifest.displayName.trim() : 'Pet'
        suggestedLink = await writeGallery(artifactsRoot, path.join(qaDir, 'manifest.json'), `${name} contact sheet`, [
            { id: 'contact-sheet', label: 'Contact sheet', file: sheet },
        ])
    }
    const valid = result.errors.length === 0
    return {
        output: {
            ok: true,
            valid,
            spriteVersionNumber: result.spriteVersionNumber,
            scale: result.scale,
            errors: result.errors,
            warnings: result.warnings,
            suggestedLink,
        },
        exitCode: valid ? 0 : 1,
    }
}
