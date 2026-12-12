// The look stage and packaging: look, anchors, register, assemble, blind and package.
//
// Each step checks that what it builds on is still current: row 9 needs the anchors made from
// the newest cardinal images, row 10 and assembly need the registration of the newest row 9,
// the blind review and packaging need the atlas assembled from those. Outputs that a change
// makes stale are removed and reported as `cleared`.

import fs from 'node:fs/promises'
import path from 'node:path'

import { anchorFromSource, composeAnchorStrip, extractCardinalAnchors } from './anchors.mjs'
import { validateAtlas } from './atlas.mjs'
import { ANSWER_KEY_INSTRUCTIONS, blindAnswerPairs, blindVerdictShapeErrors, makeBlindSheet, validateBlindVerdicts } from './blind.mjs'
import { CARDINAL_LABELS, CARDINALS, COLUMNS, EXTENDED_ROW_COUNT, LOOK_LABELS, LOOK_ROW_BY_NUMBER, STANDARD_ROW_COUNT } from './constants.mjs'
import { canonicalImage, checkPackageDir, guideImage, referenceImages, writeImageJob } from './commands.mjs'
import { makeContactSheet } from './contact-sheet.mjs'
import { lookCells, makeDirectionQaSheet, measureDirectionContinuity, neutralCell } from './direction-qa.mjs'
import { artifactPath, CliError, toolPath } from './paths.mjs'
import { lookCardinalPrompt, lookCardinalRepairPrompt, lookRowPrompt, retryLookRowPrompt } from './prompts.mjs'
import { readImage, readImageInfo, sha256File, writeAnimatedWebp, writeLosslessWebp, writePng, writeRgbPng } from './raster.mjs'
import {
    assembleExtendedAtlas,
    baseNeutralCell,
    cellGeometry,
    extendedLayout,
    extractRowStripCells,
    fitNeutralToCell,
    normalizationScale,
    normalizeCells,
    normalizedCellEdgeErrors,
    poseGroupError,
    registeredRowCells,
    registeredRowImage,
} from './register.mjs'
import {
    ANCHOR_STRIP,
    ANCHORS_DIR,
    ANCHORS_REPORT,
    ANSWER_KEY,
    BASE_ATLAS,
    BLIND_SHEET,
    BLIND_VALIDATION,
    CANONICAL_BASE,
    cleanText,
    CONTACT_SHEET,
    CONTINUITY,
    DIRECTION_SHEET,
    EXTENDED_ATLAS,
    EXTENDED_CONTACT_SHEET,
    EXTENDED_LAYOUT,
    EXTENDED_OUTPUTS,
    EXTENDED_VALIDATION,
    fileExists,
    loadChecked,
    LOOK_LOOP,
    LOOK_MECHANICS,
    MAX_LOOK_MECHANICS,
    newestAttempt,
    nextAttempt,
    nextStep,
    openRun,
    PACKAGE_DIR,
    pixelsSha256,
    readJson,
    REGISTERED_ROW,
    REGISTRATION,
    removePaths,
    RESOLUTION,
    REVIEW,
    REVIEW_OUTPUTS,
    ROW9_SHEET,
    RUN_SUMMARY,
    runRelative,
    sameJson,
    SEMANTICS,
    sha256,
    SINGLE_SIZE,
    SPRITESHEET,
    STRIP_SIZE,
    VERDICTS,
    withoutFinalStop,
    writeGallery,
    writeJson,
} from './run.mjs'

const LOOK = 'look'
const CARDINAL_ITEM = 'look-cardinals'
const repairItem = (label) => `look-cardinal-${label}`
const rowItem = (row) => `look-row-${row}`
const SCREEN_DIRECTIONS = { '000': 'up', '090': 'screen-right', 180: 'down', 270: 'screen-left' }
const LOOK_LOOP_DELAY = 160
const ROW_GUIDE_ROLE = 'layout guide for 8 direction slots; use for spacing only, do not copy guide lines'
const ANCHOR_STRIP_ROLE =
    'approved cardinal reference strip in order 000 up, 090 screen-right, 180 down, 270 screen-left; interpolate intermediate directions evenly'
const ROW9_CONTINUITY_ROLE = 'completed first half of the clockwise look loop for row 10 continuity'
const CONTACT_ROLE = 'approved standard-row identity, scale, and baseline reference'

const alphaFailure = (artifactsRoot, file, error) => ({ image: toolPath(artifactsRoot, file), error })
const rowOfDirection = (label) => STANDARD_ROW_COUNT + Math.floor(LOOK_LABELS.indexOf(label) / COLUMNS)

/** The run with its rows 0-8 atlas decoded. */
async function openLookStage(options) {
    const context = await openRun(options.run)
    const { run, pet, geometry } = context
    const baseFile = path.join(run, BASE_ATLAS)
    if (!(await fileExists(baseFile))) {
        throw new CliError(pet.mode === 'new' ? 'rows 0-8 are not ready: run build until valid is true' : `${BASE_ATLAS} is missing; prepare a new run`)
    }
    const base = await readImage(baseFile)
    if (base.width !== geometry.atlasWidth || base.height !== geometry.atlasHeight(STANDARD_ROW_COUNT)) {
        throw new CliError(`${BASE_ATLAS} is not a ${geometry.atlasWidth}x${geometry.atlasHeight(STANDARD_ROW_COUNT)} atlas; run build again`)
    }
    return { ...context, base, baseSha256: pixelsSha256(base) }
}

/**
 * The frame the look cells are registered to: idle frame 00 fitted as upstream's
 * `--neutral-cell frames/idle/00.png`, or in an upgrade run the source atlas's neutral slot or
 * first visible idle frame.
 */
async function neutralFrame(stage) {
    const { run, artifactsRoot, pet, geometry, base } = stage
    if (pet.mode === 'upgrade') {
        const cell = baseNeutralCell(base, geometry)
        if (!cell) throw new CliError('the source atlas has no visible idle or neutral frame')
        return cell
    }
    const checked = await loadChecked(path.join(run, 'frames', 'idle', '00.png'), artifactsRoot)
    if (checked.error) throw new CliError(`${checked.error}; run build again`)
    const cell = await fitNeutralToCell(checked.image, geometry)
    if (!cellGeometry(cell)) throw new CliError('idle frame 00 has no visible pixels; run build again')
    return cell
}

async function readLookMechanics(run) {
    const text = await fs.readFile(path.join(run, LOOK_MECHANICS), 'utf8').catch(() => null)
    if (text === null || !text.trim()) {
        throw new CliError(`write ${LOOK_MECHANICS} in the run directory first: how this pet looks around, agreed with the author`)
    }
    if (text.trim().length > MAX_LOOK_MECHANICS) {
        throw new CliError(`${LOOK_MECHANICS} must be at most ${MAX_LOOK_MECHANICS} characters; it is pasted into every look prompt`)
    }
    return text.trim()
}

/** The look prompts name qa/look-mechanics.md; the image service cannot read files, so its text follows. */
function withMechanics(prompt, mechanics, note) {
    const parts = [prompt, `Contents of \`${LOOK_MECHANICS}\`:\n\n${mechanics}`]
    if (note) parts.push(`Additional requirement: ${note}.`)
    return parts.join('\n\n')
}

/** The newest cardinal strip and, per direction, the newest single-direction repair made after it. */
async function anchorSources(run) {
    const strip = await newestAttempt(run, LOOK, CARDINAL_ITEM)
    if (!strip) return null
    const repairs = {}
    for (const label of CARDINAL_LABELS) {
        const repair = await newestAttempt(run, LOOK, repairItem(label), { after: strip.attempt })
        if (repair) repairs[label] = repair
    }
    const described = {
        strip: runRelative(run, strip.file),
        repairs: Object.fromEntries(Object.entries(repairs).map(([label, repair]) => [label, runRelative(run, repair.file)])),
    }
    const attempt = Math.max(strip.attempt, ...Object.values(repairs).map((repair) => repair.attempt))
    return { strip, repairs, described, attempt }
}

/** { sources } when the anchors passed and were made from the newest cardinal images, else { error }. */
async function approvedAnchors(run) {
    const sources = await anchorSources(run)
    const report = (await readJson(path.join(run, ANCHORS_REPORT))).value
    if (!sources || !report) return { error: 'the cardinal anchors are not ready: run look, generate the cardinal strip, then run anchors' }
    if (!sameJson(report.sources, sources.described)) return { error: 'there are newer cardinal images than the anchors; run anchors again' }
    if (!report.ok || !(await fileExists(path.join(run, ANCHOR_STRIP)))) {
        return { error: 'the cardinal anchors did not pass; generate a new strip with look, or the failing directions with look --direction, then run anchors' }
    }
    return { sources }
}

/** { record, anchors } when row 9's registration matches the newest row 9, the anchors and rows 0-8, else { error }. */
async function currentRegistration(stage) {
    const { run } = stage
    const anchors = await approvedAnchors(run)
    if (anchors.error) return anchors
    const record = (await readJson(path.join(run, REGISTRATION))).value
    if (!record || !(await fileExists(path.join(run, REGISTERED_ROW)))) return { error: 'row 9 is not registered yet: run register' }
    const row9 = await newestAttempt(run, LOOK, rowItem(9))
    if (!row9 || runRelative(run, row9.file) !== record.source) return { error: 'there is a newer row 9 than the registered one; run register again' }
    if (!sameJson(record.anchors, anchors.sources.described)) {
        return { error: 'the cardinal anchors changed after row 9 was generated; run look --row 9 again, then register' }
    }
    if (record.baseAtlasSha256 !== stage.baseSha256) return { error: 'rows 0-8 changed after row 9 was registered; run register again' }
    return { record, anchors: anchors.sources }
}

/** The extended atlas when it was assembled from the current registration and newest row 10 and passed validation, else { error }. */
async function currentExtended(stage) {
    const { run } = stage
    const registration = await currentRegistration(stage)
    if (registration.error) return registration
    const validation = (await readJson(path.join(run, EXTENDED_VALIDATION))).value
    const file = path.join(run, EXTENDED_ATLAS)
    if (!validation || !(await fileExists(file))) return { error: 'there is no extended atlas yet: run assemble' }
    const row10 = await newestAttempt(run, LOOK, rowItem(10), { after: registration.record.attempt })
    if (!row10 || runRelative(run, row10.file) !== validation.row10?.source || !sameJson(validation.registration, registration.record)) {
        return { error: 'the extended atlas is out of date; run assemble again' }
    }
    const atlas = await readImage(file)
    const atlasSha256 = pixelsSha256(atlas)
    if (validation.atlasSha256 !== atlasSha256) return { error: `${EXTENDED_ATLAS} changed after assemble; run assemble again` }
    if (!validation.ok) return { error: `the extended atlas did not pass validation: ${validation.errors.join('; ')}` }
    return { atlas, atlasSha256, validation, registration }
}

export async function look(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet } = stage
    for (const required of [CONTACT_SHEET, CANONICAL_BASE]) {
        if (!(await fileExists(path.join(run, required)))) throw new CliError(`${required} is missing; run ${pet.mode === 'new' ? 'build' : 'prepare'} again`)
    }
    const mechanics = await readLookMechanics(run)
    const directions = [...new Set((options.direction ?? []).flatMap((value) => value.split(',')).map(cleanText).filter(Boolean))]
    const row = options.row === undefined ? null : cleanText(options.row)
    if (directions.length > 0 && row !== null) throw new CliError('use --direction or --row, not both')
    if (options.short && row === null) throw new CliError('--short only applies to --row')
    const note = withoutFinalStop(cleanText(options.note))
    const contact = { path: artifactPath(artifactsRoot, path.join(run, CONTACT_SHEET)), role: CONTACT_ROLE }
    const references = referenceImages(stage)

    let items
    let size = STRIP_SIZE
    if (directions.length > 0) {
        const unknown = directions.filter((label) => !CARDINAL_LABELS.includes(label))
        if (unknown.length > 0) throw new CliError(`unknown --direction: ${unknown.join(', ')}; expected ${CARDINAL_LABELS.join(', ')}`)
        const sources = await anchorSources(run)
        const report = (await readJson(path.join(run, ANCHORS_REPORT))).value
        if (!sources || !report || !sameJson(report.sources, sources.described)) {
            throw new CliError('run anchors on the newest cardinal images before repairing a direction')
        }
        // Each repair sees the anchors that passed and are not being replaced.
        const passed = new Set(report.anchors.filter((anchor) => anchor.ok).map((anchor) => anchor.direction))
        const others = CARDINALS.filter((entry) => !directions.includes(entry.label) && passed.has(entry.label)).map((entry) => ({
            path: artifactPath(artifactsRoot, path.join(run, ANCHORS_DIR, `${entry.label}.png`)),
            role: `approved cardinal anchor ${entry.label} ${SCREEN_DIRECTIONS[entry.label]}`,
        }))
        items = CARDINALS.filter((entry) => directions.includes(entry.label)).map((entry) => ({
            id: repairItem(entry.label),
            label: `look ${entry.label}`,
            prompt: withMechanics(lookCardinalRepairPrompt(pet, entry.label, entry.direction), mechanics, note),
            images: [...references, canonicalImage(stage), contact, ...others],
        }))
        size = SINGLE_SIZE
    } else if (row !== null) {
        const lookRow = LOOK_ROW_BY_NUMBER.get(Number(row))
        if (!lookRow || !/^\d+$/.test(row)) throw new CliError('--row must be 9 or 10')
        const anchors = await approvedAnchors(run)
        if (anchors.error) throw new CliError(anchors.error)
        const images = [
            ...references,
            guideImage(stage, lookRow.state, ROW_GUIDE_ROLE),
            canonicalImage(stage),
            contact,
            { path: artifactPath(artifactsRoot, path.join(run, ANCHOR_STRIP)), role: ANCHOR_STRIP_ROLE },
        ]
        if (lookRow.row === 10) {
            const registration = await currentRegistration(stage)
            if (registration.error) throw new CliError(registration.error)
            images.push({ path: artifactPath(artifactsRoot, path.join(run, registration.record.source)), role: ROW9_CONTINUITY_ROLE })
        }
        const promptFor = options.short ? retryLookRowPrompt : lookRowPrompt
        items = [{
            id: lookRow.state,
            label: lookRow.state,
            prompt: withMechanics(promptFor(pet, lookRow.row, lookRow.directions), mechanics, note),
            images,
        }]
    } else {
        items = [{
            id: CARDINAL_ITEM,
            label: CARDINAL_ITEM,
            prompt: withMechanics(lookCardinalPrompt(pet), mechanics, note),
            images: [
                ...references,
                guideImage(stage, 'look-cardinals', 'layout guide for four cardinal slots; use for spacing only, do not copy guide lines'),
                canonicalImage(stage),
                contact,
            ],
        }]
    }

    const number = await nextAttempt(run, LOOK)
    const jobFile = path.join(run, 'jobs', `look-${number}.json`)
    await writeImageJob(jobFile, `${pet.name} ${items.map((item) => item.label).join(', ')}`, size, items)
    return { output: { ok: true, next: nextStep(artifactsRoot, path.join(run, `look-${number}`), jobFile) }, exitCode: 0 }
}

/** Port of extract_cardinal_anchors.py, plus single-direction repairs, and compose_cardinal_anchor_strip.py when all four pass. */
export async function anchors(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet, geometry } = stage
    const sources = await anchorSources(run)
    if (!sources) throw new CliError('no cardinal strip yet: run look and generate it')
    await removePaths(run, [ANCHORS_DIR, ANCHOR_STRIP, ANCHORS_REPORT, 'qa/anchors.json'])
    await fs.mkdir(path.join(run, ANCHORS_DIR), { recursive: true })

    const errors = []
    const nativeAlphaFailures = []
    const strip = await loadChecked(sources.strip.file, artifactsRoot)
    if (strip.error) {
        errors.push(strip.error)
        nativeAlphaFailures.push(alphaFailure(artifactsRoot, sources.strip.file, strip.error))
    }
    const fromStrip = strip.image ? await extractCardinalAnchors(strip.image, geometry) : null
    const results = []
    const cells = []
    for (const [index, label] of CARDINAL_LABELS.entries()) {
        const repair = sources.repairs[label]
        const source = repair ? sources.described.repairs[label] : sources.described.strip
        let anchor = null
        if (repair) {
            const checked = await loadChecked(repair.file, artifactsRoot)
            if (checked.error) {
                errors.push(checked.error)
                nativeAlphaFailures.push(alphaFailure(artifactsRoot, repair.file, checked.error))
            } else {
                anchor = { ...(await anchorFromSource(checked.image, label, geometry)), sourceBox: [0, 0, checked.image.width, checked.image.height] }
            }
        } else if (fromStrip) {
            anchor = fromStrip[index]
        }
        if (!anchor) {
            results.push({ direction: label, source, ok: false })
            continue
        }
        const output = path.join(run, ANCHORS_DIR, `${label}.png`)
        await writePng(anchor.cell, output)
        errors.push(...anchor.errors)
        cells.push(anchor.cell)
        results.push({
            direction: label,
            source,
            sourceBox: anchor.sourceBox,
            usedPixels: anchor.usedPixels,
            edgePixels: anchor.edgePixels,
            output: toolPath(artifactsRoot, output),
            ok: anchor.errors.length === 0,
        })
    }

    const ok = errors.length === 0
    if (ok) await writePng(composeAnchorStrip(cells, geometry), path.join(run, ANCHOR_STRIP))
    await writeJson(path.join(run, ANCHORS_REPORT), { ok, sources: sources.described, errors, anchors: results })
    const suggestedLink = await writeGallery(
        artifactsRoot,
        path.join(run, 'qa', 'anchors.json'),
        `${pet.name} cardinal anchors`,
        CARDINALS.map(({ label }) => ({ id: label, label: `${label} ${SCREEN_DIRECTIONS[label]}`, file: path.join(run, ANCHORS_DIR, `${label}.png`) }))
    )
    const output = { ok: true, valid: ok, errors, anchors: results.map(({ direction, source, ok: passed }) => ({ direction, source, ok: passed })) }
    if (nativeAlphaFailures.length > 0) output.nativeAlphaFailures = nativeAlphaFailures
    output.suggestedLink = suggestedLink
    return { output, exitCode: ok ? 0 : 1 }
}

/** Row 9 registration (assemble_extended_atlas.py with --look-row-9 and --registered-row-output). */
export async function register(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet, geometry } = stage
    const approved = await approvedAnchors(run)
    if (approved.error) throw new CliError(approved.error)
    const row9 = await newestAttempt(run, LOOK, rowItem(9))
    if (!row9) throw new CliError('no row 9 yet: run look --row 9 and generate it')
    if (row9.attempt < approved.sources.attempt) throw new CliError('row 9 was generated before the current cardinal anchors; run look --row 9 again')
    const neutral = await neutralFrame(stage)
    const previous = (await readJson(path.join(run, REGISTRATION))).value

    const fail = async (errors, extra = {}) => {
        const cleared = await removePaths(run, [REGISTERED_ROW, REGISTRATION, ROW9_SHEET, 'qa/look-row-9.json', ...EXTENDED_OUTPUTS, ...REVIEW_OUTPUTS])
        return { output: { ok: true, valid: false, errors, ...extra, cleared }, exitCode: 1 }
    }
    const checked = await loadChecked(row9.file, artifactsRoot)
    if (checked.error) return fail([checked.error], { nativeAlphaFailures: [alphaFailure(artifactsRoot, row9.file, checked.error)] })
    const sourceCells = extractRowStripCells(checked.image)
    if (!sourceCells) return fail([poseGroupError(toolPath(artifactsRoot, row9.file))])
    const scale = normalizationScale(sourceCells, cellGeometry(neutral), geometry)
    const { cells } = await normalizeCells(sourceCells, neutral, scale, geometry)
    const errors = normalizedCellEdgeErrors(cells, 0, geometry)
    if (errors.length > 0) return fail(errors)

    const record = {
        scale,
        source: runRelative(run, row9.file),
        attempt: row9.attempt,
        baseAtlasSha256: stage.baseSha256,
        anchors: approved.sources.described,
    }
    const cleared = sameJson(previous, record) ? [] : await removePaths(run, [...EXTENDED_OUTPUTS, ...REVIEW_OUTPUTS])
    await writePng(registeredRowImage(cells, geometry), path.join(run, REGISTERED_ROW))
    await writeJson(path.join(run, REGISTRATION), record)
    await writeRgbPng(await makeDirectionQaSheet(neutral, cells, geometry, 0), path.join(run, ROW9_SHEET))
    const suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'look-row-9.json'), `${pet.name} row 9`, [
        { id: 'look-row-9', label: 'Row 9: 000-157.5', file: path.join(run, ROW9_SHEET) },
    ])
    return { output: { ok: true, valid: true, scale, sheet: toolPath(artifactsRoot, path.join(run, ROW9_SHEET)), cleared, suggestedLink }, exitCode: 0 }
}

/** Row 10 with row 9's transform, the 11-row atlas, its validation, continuity and the blind pair sheet. */
export async function assemble(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet, geometry, base } = stage
    const registration = await currentRegistration(stage)
    if (registration.error) throw new CliError(registration.error)
    const row10 = await newestAttempt(run, LOOK, rowItem(10), { after: registration.record.attempt })
    if (!row10) throw new CliError('no row 10 generated after the registered row 9: run look --row 10 and generate it')
    const neutral = await neutralFrame(stage)
    const registered = await readImage(path.join(run, REGISTERED_ROW))
    if (registered.width !== geometry.atlasWidth || registered.height !== geometry.cellHeight) {
        throw new CliError(`${REGISTERED_ROW} has the wrong size; run register again`)
    }
    const previous = (await readJson(path.join(run, EXTENDED_VALIDATION))).value

    const fail = async (errors, extra = {}) => {
        const cleared = await removePaths(run, [...EXTENDED_OUTPUTS, ...REVIEW_OUTPUTS])
        return { output: { ok: true, valid: false, errors, ...extra, cleared }, exitCode: 1 }
    }
    const checked = await loadChecked(row10.file, artifactsRoot)
    if (checked.error) return fail([checked.error], { nativeAlphaFailures: [alphaFailure(artifactsRoot, row10.file, checked.error)] })
    const sourceCells = extractRowStripCells(checked.image)
    if (!sourceCells) return fail([poseGroupError(toolPath(artifactsRoot, row10.file))])
    const { cells } = await normalizeCells(sourceCells, neutral, registration.record.scale, geometry)
    const edgeErrors = normalizedCellEdgeErrors(cells, COLUMNS, geometry)
    if (edgeErrors.length > 0) return fail(edgeErrors)

    const sheetFile = path.join(run, EXTENDED_ATLAS)
    await fs.mkdir(path.dirname(sheetFile), { recursive: true })
    await writeLosslessWebp(assembleExtendedAtlas(base, [...registeredRowCells(registered, geometry), ...cells], neutral, geometry), sheetFile)
    const atlas = await readImage(sheetFile)
    const info = await readImageInfo(sheetFile)
    const validation = validateAtlas(atlas, { format: info?.format, hasAlpha: info?.hasAlpha, scale: pet.scale, rows: [EXTENDED_ROW_COUNT] })
    const atlasSha256 = pixelsSha256(atlas)
    const cleared = previous?.atlasSha256 === atlasSha256 ? [] : await removePaths(run, REVIEW_OUTPUTS)
    await writeJson(path.join(run, EXTENDED_LAYOUT), extendedLayout(path.basename(EXTENDED_ATLAS), geometry))
    await writeJson(path.join(run, EXTENDED_VALIDATION), {
        ...validation,
        atlasSha256,
        registration: registration.record,
        row10: { source: runRelative(run, row10.file), attempt: row10.attempt },
    })
    if (!validation.ok) {
        await removePaths(run, [CONTINUITY, BLIND_SHEET, ANSWER_KEY, 'qa/blind-pairs.json'])
        return { output: { ok: true, valid: false, errors: validation.errors, warnings: validation.warnings, cleared }, exitCode: 1 }
    }

    await writeJson(path.join(run, CONTINUITY), measureDirectionContinuity(atlas, geometry))
    const pairs = blindAnswerPairs(atlas)
    await writeRgbPng(await makeBlindSheet(atlas, pairs, geometry), path.join(run, BLIND_SHEET))
    await writeJson(path.join(run, ANSWER_KEY), {
        schema_version: 3,
        atlas_sha256: await sha256File(sheetFile),
        instructions: ANSWER_KEY_INSTRUCTIONS,
        pairs,
    })
    const suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'blind-pairs.json'), `${pet.name} blind direction pairs`, [
        { id: 'blind-pairs', label: 'Blind pairs', file: path.join(run, BLIND_SHEET) },
    ])
    return {
        output: {
            ok: true,
            valid: true,
            atlas: toolPath(artifactsRoot, sheetFile),
            warnings: validation.warnings,
            blindSheet: toolPath(artifactsRoot, path.join(run, BLIND_SHEET)),
            cleared,
            suggestedLink,
        },
        exitCode: 0,
    }
}

/**
 * Check the reviewer's blind verdicts against the hidden answer key (port of
 * validate_direction_blind_verdicts.py), then make the labelled review sheets. Verdicts are
 * fixed once the labelled sheets exist for an atlas.
 */
export async function blind(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet, geometry } = stage
    const extended = await currentExtended(stage)
    if (extended.error) throw new CliError(extended.error)
    const key = (await readJson(path.join(run, ANSWER_KEY))).value
    if (!key || key.atlas_sha256 !== (await sha256File(path.join(run, EXTENDED_ATLAS)))) {
        throw new CliError('the blind answer key does not match the extended atlas; run assemble again')
    }
    const verdictsFile = path.join(run, VERDICTS)
    const loaded = await readJson(verdictsFile)
    if (loaded.missing) throw new CliError(`write the blind verdicts to ${VERDICTS} first`)
    const shapeErrors = loaded.invalid ? [`${VERDICTS} is not valid JSON`] : blindVerdictShapeErrors(key, loaded.value)
    if (shapeErrors.length > 0) return { output: { ok: true, valid: false, errors: shapeErrors }, exitCode: 1 }

    const verdictsSha256 = sha256(await fs.readFile(verdictsFile))
    const previous = (await readJson(path.join(run, BLIND_VALIDATION))).value
    if (previous && previous.atlasSha256 === extended.atlasSha256 && previous.verdictsSha256 !== verdictsSha256) {
        throw new CliError(
            `${VERDICTS} changed after the labelled sheets were made; blind verdicts cannot be revised once the labels are seen. ` +
                `Put back the verdicts recorded in ${BLIND_VALIDATION}, or regenerate the look rows for a new blind review`
        )
    }
    const result = validateBlindVerdicts(key, loaded.value)
    await writeJson(path.join(run, BLIND_VALIDATION), { ...result, atlasSha256: extended.atlasSha256, verdictsSha256, verdicts: loaded.value })

    const { atlas } = extended
    const cells = lookCells(atlas, geometry)
    await writeRgbPng(await makeDirectionQaSheet(neutralCell(atlas, geometry), cells, geometry), path.join(run, DIRECTION_SHEET))
    await writeRgbPng(await makeContactSheet(atlas, geometry), path.join(run, EXTENDED_CONTACT_SHEET))
    await writeAnimatedWebp(cells, cells.map(() => LOOK_LOOP_DELAY), path.join(run, LOOK_LOOP))
    const suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'look-review.json'), `${pet.name} look directions`, [
        { id: 'look-directions', label: 'Look directions', file: path.join(run, DIRECTION_SHEET) },
        { id: 'look-loop', label: 'Look loop', file: path.join(run, LOOK_LOOP) },
        { id: 'contact-sheet', label: 'Contact sheet', file: path.join(run, EXTENDED_CONTACT_SHEET) },
    ])
    const continuity = (await readJson(path.join(run, CONTINUITY))).value
    return {
        output: {
            ok: true,
            valid: result.ok,
            errors: result.errors,
            unconfirmed: result.unconfirmed,
            warnings: result.warnings,
            pairs: result.pairs.filter((pair) => !pair.A.pass || !pair.B.pass),
            continuityWarnings: continuity?.warnings ?? [],
            directionSheet: toolPath(artifactsRoot, path.join(run, DIRECTION_SHEET)),
            suggestedLink,
        },
        exitCode: result.ok ? 0 : 1,
    }
}

const VERDICT_VALUES = ['pass', 'warning', 'fail']

/**
 * The labelled semantic review: every direction once with verdict, expected, observed and
 * reason (upstream's required fields), separate horizontal and vertical evidence for the twelve
 * directions between the cardinals, and no fail.
 */
function semanticsErrors(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.directions)) return [`${SEMANTICS} must be an object with a "directions" array`]
    const errors = []
    const seen = new Set()
    for (const entry of value.directions) {
        const label = entry && typeof entry === 'object' ? entry.direction : undefined
        if (!LOOK_LABELS.includes(label)) {
            errors.push(`unknown direction ${JSON.stringify(label ?? null)} in ${SEMANTICS}; use the labels 000 to 337.5`)
            continue
        }
        if (seen.has(label)) errors.push(`${label} appears more than once in ${SEMANTICS}`)
        seen.add(label)
        if (!VERDICT_VALUES.includes(entry.verdict)) errors.push(`${label} verdict must be pass, warning or fail`)
        else if (entry.verdict === 'fail') errors.push(`${label} failed the semantic review; generate row ${rowOfDirection(label)} again`)
        const needed = CARDINAL_LABELS.includes(label) ? ['expected', 'observed', 'reason'] : ['expected', 'observed', 'reason', 'horizontal', 'vertical']
        const absent = needed.filter((key) => typeof entry[key] !== 'string' || !entry[key].trim())
        if (absent.length > 0) errors.push(`${label} needs ${absent.map((key) => `"${key}"`).join(', ')}`)
    }
    for (const label of LOOK_LABELS) if (!seen.has(label)) errors.push(`${SEMANTICS} has no entry for ${label}`)
    return errors
}

/** Blind Review Severity Resolution: only accepted minor overrides with evidence. */
function resolutionErrors(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.resolutions) || value.resolutions.length === 0) {
        return [`${RESOLUTION} must be an object with a non-empty "resolutions" array`]
    }
    const errors = []
    value.resolutions.forEach((entry, index) => {
        const name = `${RESOLUTION} entry ${index + 1}`
        if (!entry || typeof entry !== 'object') {
            errors.push(`${name} must be an object`)
            return
        }
        if (entry.decision !== 'accept') errors.push(`${name}: decision must be "accept"`)
        if (entry.severity !== 'minor') errors.push(`${name}: only a minor issue can be accepted; a major one needs a repair`)
        if (!Array.isArray(entry.failed_checks) || entry.failed_checks.length === 0 || !entry.failed_checks.every((check) => typeof check === 'string' && check.trim())) {
            errors.push(`${name}: failed_checks must list the accepted checks`)
        }
        if (typeof entry.evidence !== 'string' || !entry.evidence.trim()) errors.push(`${name}: evidence must say what the labelled sheets show`)
        if (entry.reviewed_by !== 'parent' && entry.reviewed_by !== 'user') errors.push(`${name}: reviewed_by must be "parent" or "user"`)
    })
    return errors
}

/** Package the reviewed 11-row atlas as a v2 pet and check it the way install_pet reads it. */
export async function packagePet(options) {
    const stage = await openLookStage(options)
    const { run, artifactsRoot, pet, geometry } = stage
    const extended = await currentExtended(stage)
    if (extended.error) throw new CliError(extended.error)
    await readLookMechanics(run)

    const errors = []
    const validation = (await readJson(path.join(run, BLIND_VALIDATION))).value
    const verdicts = await fs.readFile(path.join(run, VERDICTS)).catch(() => null)
    if (!validation || validation.atlasSha256 !== extended.atlasSha256) errors.push('the blind review is missing or older than the atlas: write the verdicts and run blind')
    else if (!verdicts || sha256(verdicts) !== validation.verdictsSha256) errors.push(`${VERDICTS} changed after blind ran; put back the recorded verdicts`)
    else if (!validation.ok) errors.push('the blind review failed a cardinal pair; generate the row that holds it again')
    const semantics = await readJson(path.join(run, SEMANTICS))
    if (semantics.missing) errors.push(`write the labelled semantic review to ${SEMANTICS}`)
    else if (semantics.invalid) errors.push(`${SEMANTICS} is not valid JSON`)
    else errors.push(...semanticsErrors(semantics.value))
    const resolution = await readJson(path.join(run, RESOLUTION))
    if (resolution.invalid) errors.push(`${RESOLUTION} is not valid JSON`)
    else if (!resolution.missing) errors.push(...resolutionErrors(resolution.value))
    if (errors.length > 0) return { output: { ok: true, valid: false, errors }, exitCode: 1 }

    const packageDir = path.join(run, PACKAGE_DIR)
    await fs.rm(packageDir, { recursive: true, force: true })
    await fs.mkdir(packageDir, { recursive: true })
    await writeJson(path.join(packageDir, 'pet.json'), {
        id: pet.id,
        displayName: pet.name,
        description: pet.description,
        spriteVersionNumber: 2,
        spritesheetPath: SPRITESHEET,
    })
    await fs.copyFile(path.join(run, EXTENDED_ATLAS), path.join(packageDir, SPRITESHEET))
    const checked = await checkPackageDir(packageDir)
    if (checked.errors.length > 0) {
        await fs.rm(packageDir, { recursive: true, force: true })
        return { output: { ok: true, valid: false, errors: checked.errors.map((error) => `package: ${error}`) }, exitCode: 1 }
    }

    const at = (relative) => toolPath(artifactsRoot, path.join(run, relative))
    const hasReview = await fileExists(path.join(run, REVIEW))
    await writeJson(path.join(run, RUN_SUMMARY), {
        ok: true,
        spriteVersionNumber: 2,
        scale: pet.scale,
        mode: pet.mode,
        run: toolPath(artifactsRoot, run),
        spritesheet: at(EXTENDED_ATLAS),
        validation: at(EXTENDED_VALIDATION),
        contactSheet: at(EXTENDED_CONTACT_SHEET),
        directionSheet: at(DIRECTION_SHEET),
        lookMechanics: at(LOOK_MECHANICS),
        directionSemantics: at(SEMANTICS),
        blindDirectionValidation: at(BLIND_VALIDATION),
        blindReviewResolution: resolution.missing ? null : at(RESOLUTION),
        continuity: at(CONTINUITY),
        review: hasReview ? at(REVIEW) : null,
        package: toolPath(artifactsRoot, packageDir),
    })
    const suggestedLink = await writeGallery(artifactsRoot, path.join(run, 'qa', 'look-review.json'), `${pet.name} look directions`, [
        { id: 'contact-sheet', label: 'Contact sheet', file: path.join(run, EXTENDED_CONTACT_SHEET) },
        { id: 'look-loop', label: 'Look loop', file: path.join(run, LOOK_LOOP) },
        { id: 'look-directions', label: 'Look directions', file: path.join(run, DIRECTION_SHEET) },
    ])
    return {
        output: {
            ok: true,
            valid: true,
            package: toolPath(artifactsRoot, packageDir),
            spriteVersionNumber: 2,
            size: `${geometry.atlasWidth}x${geometry.atlasHeight(EXTENDED_ROW_COUNT)}`,
            warnings: checked.warnings,
            suggestedLink,
        },
        exitCode: 0,
    }
}
