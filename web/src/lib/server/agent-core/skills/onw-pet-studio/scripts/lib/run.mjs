// The run directory: run.json, file layout, generation attempts and small shared helpers.
//
// Generated images are never moved or edited. Every generate_images call writes a new
// directory: base/, rows/, retry-N/ for standard rows and look-N/ for the look stage. The newest
// attempt that holds an image wins, so earlier originals stay as evidence.

import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { loadNativeAlpha } from './alpha.mjs'
import { petGeometry, SCALES } from './constants.mjs'
import { artifactPath, CliError, findStateImage, numberedEntries, resolveInArtifacts, toolPath } from './paths.mjs'
import { STYLE_PRESETS } from './prompts.mjs'

export const RUN_FILE = 'run.json'
export const CANONICAL_BASE = 'references/canonical-base.png'
export const LAYOUT_GUIDE_DIR = 'references/layout-guides'
export const BASE_ATLAS = 'final/spritesheet.webp'
export const EXTENDED_ATLAS = 'final/spritesheet-extended.webp'
export const EXTENDED_LAYOUT = 'final/spritesheet-extended.json'
export const EXTENDED_VALIDATION = 'final/validation-extended.json'
export const CONTACT_SHEET = 'qa/contact-sheet.png'
export const REVIEW = 'qa/review.json'
export const LOOK_MECHANICS = 'qa/look-mechanics.md'
export const ANCHORS_DIR = 'look/anchors'
export const ANCHOR_STRIP = 'look/anchors-approved.png'
export const ANCHORS_REPORT = 'qa/cardinal-anchors.json'
export const REGISTERED_ROW = 'qa/look-row-9-registered.png'
export const REGISTRATION = 'qa/look-row-9-registration.json'
export const CONTINUITY = 'qa/look-continuity.json'
export const BLIND_SHEET = 'qa/direction-blind-pairs.png'
export const ANSWER_KEY = 'qa/direction-blind-answer-key.json'
export const VERDICTS = 'qa/direction-blind-verdicts.json'
export const BLIND_VALIDATION = 'qa/direction-blind-validation.json'
export const DIRECTION_SHEET = 'qa/look-directions.png'
export const EXTENDED_CONTACT_SHEET = 'qa/contact-sheet-extended.png'
export const SEMANTICS = 'qa/direction-semantics.json'
export const RESOLUTION = 'qa/blind-review-resolution.json'
export const RUN_SUMMARY = 'qa/run-summary.json'
export const ROW9_SHEET = 'qa/look-row-9.png'
export const LOOK_LOOP = 'qa/look-loop.webp'
export const PACKAGE_DIR = 'package'
export const SPRITESHEET = 'spritesheet.webp'

/** What assemble writes; stale once row 9 is registered again. */
export const EXTENDED_OUTPUTS = [EXTENDED_ATLAS, EXTENDED_LAYOUT, EXTENDED_VALIDATION, CONTINUITY, BLIND_SHEET, ANSWER_KEY, 'qa/blind-pairs.json']
/** Reviews of one extended atlas and what follows from them; stale once the atlas changes. */
export const REVIEW_OUTPUTS = [
    VERDICTS,
    BLIND_VALIDATION,
    DIRECTION_SHEET,
    EXTENDED_CONTACT_SHEET,
    LOOK_LOOP,
    'qa/look-review.json',
    SEMANTICS,
    RESOLUTION,
    RUN_SUMMARY,
    PACKAGE_DIR,
]

/** Rows send up to five more images; the image tool takes at most 16 inputs. */
export const MAX_REFERENCES = 11
export const STRIP_SIZE = '1536x1024'
export const SINGLE_SIZE = '1024x1024'
/** qa/look-mechanics.md is pasted into every look prompt; prompts are capped at 32,000 characters. */
export const MAX_LOOK_MECHANICS = 6000

export const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
export const withoutFinalStop = (value) => value.replace(/[.。]+$/, '')
export const frameName = (index) => `${String(index).padStart(2, '0')}.png`
export const linkLabel = (text) => text.replace(/[[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()

export async function writeJson(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

/** { value } for readable JSON, { missing: true } when absent, { invalid: true } otherwise. */
export async function readJson(file) {
    let text
    try {
        text = await fs.readFile(file, 'utf8')
    } catch {
        return { missing: true }
    }
    try {
        return { value: JSON.parse(text) }
    } catch {
        return { invalid: true }
    }
}

export async function fileExists(file) {
    return fs.stat(file).then((stat) => stat.isFile(), () => false)
}

export async function removePaths(run, relatives) {
    const removed = []
    for (const relative of relatives) {
        const target = path.join(run, relative)
        if (await fs.lstat(target).then(() => true, () => false)) {
            await fs.rm(target, { recursive: true, force: true })
            removed.push(relative)
        }
    }
    return removed
}

export function requireText(value, flag, maxLength) {
    const text = cleanText(value)
    if (!text) throw new CliError(`${flag} must not be empty`)
    if (maxLength && text.length > maxLength) throw new CliError(`${flag} must be at most ${maxLength} characters`)
    return text
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right)

export const runRelative = (run, file) => path.relative(run, file).split(path.sep).join('/')

/** Hash of decoded pixels and size, to tell whether two images are the same picture. */
export const pixelsSha256 = (image) => sha256(Buffer.concat([Buffer.from(`${image.width}x${image.height}:`), image.data]))

function validRun(pet) {
    if (!pet || typeof pet !== 'object') return false
    const strings = ['id', 'name', 'description', 'notes', 'style', 'styleNotes', 'mode', 'createdAt']
    if (!strings.every((key) => typeof pet[key] === 'string')) return false
    if (!Object.hasOwn(STYLE_PRESETS, pet.style) || !SCALES.includes(pet.scale)) return false
    if (!Array.isArray(pet.references) || !pet.references.every((entry) => typeof entry === 'string')) return false
    if (pet.mode === 'upgrade') return typeof pet.sourceAtlas === 'string'
    if (pet.mode !== 'new') return false
    const mirror = pet.mirrorLeft
    return mirror === null || (typeof mirror === 'object' && ['strip', 'from', 'note', 'at'].every((key) => typeof mirror[key] === 'string'))
}

/** Open an existing run directory and its run.json. */
export async function openRun(raw) {
    const { dir: run, artifactsRoot } = await resolveInArtifacts(raw, '--run')
    const loaded = await readJson(path.join(run, RUN_FILE))
    if (loaded.missing) throw new CliError(`no ${RUN_FILE} in ${toolPath(artifactsRoot, run)}; run prepare first`)
    if (!validRun(loaded.value)) throw new CliError(`${RUN_FILE} in ${toolPath(artifactsRoot, run)} is damaged; run prepare again`)
    const pet = loaded.value
    return { run, artifactsRoot, pet, geometry: petGeometry(pet.scale) }
}

export async function saveRun({ run, pet }) {
    await writeJson(path.join(run, RUN_FILE), pet)
}

/** Refuse a command that makes rows 0-8 in an upgrade run, whose rows come from the source atlas. */
export function requireNewRun(context, command) {
    if (context.pet.mode === 'new') return
    throw new CliError(`${command} is not used in an upgrade run: rows 0-8 come from the source atlas; continue with look`)
}

export function nextStep(artifactsRoot, outputDir, jobFile) {
    return { tool: 'generate_images', directoryPath: toolPath(artifactsRoot, outputDir), jobPath: toolPath(artifactsRoot, jobFile) }
}

/** Write an image gallery manifest and return the Markdown link that shows it in the chat. */
export async function writeGallery(artifactsRoot, manifestFile, title, items) {
    const dir = path.dirname(manifestFile)
    const entries = []
    for (const { id, label, file } of items) {
        if (await fileExists(file)) entries.push({ id, label, file: path.relative(dir, file).split(path.sep).join('/') })
    }
    if (entries.length === 0) return null
    await writeJson(manifestFile, { title, items: entries })
    return `[${linkLabel(title)}](image:${artifactPath(artifactsRoot, manifestFile)})`
}

/** Number for the next `<prefix>-N` attempt: past both output directories and job files. */
export async function nextAttempt(run, prefix) {
    const used = [...(await numberedEntries(run, prefix)), ...(await numberedEntries(path.join(run, 'jobs'), prefix, '.json'))]
    return used.length > 0 ? Math.max(...used) + 1 : 1
}

/** The newest `<prefix>-N/<item>.<ext>` image: { file, attempt }, or null. */
export async function newestAttempt(run, prefix, item, { after = 0 } = {}) {
    const numbers = (await numberedEntries(run, prefix)).reverse()
    for (const attempt of numbers) {
        if (attempt <= after) break
        const file = await findStateImage(path.join(run, `${prefix}-${attempt}`), item)
        if (file) return { file, attempt }
    }
    return null
}

/** The newest strip for a standard row: the highest retry-N that has one, else rows/ (attempt 0). */
export async function newestStrip(run, state) {
    const retry = await newestAttempt(run, 'retry', state)
    if (retry) return retry
    const file = await findStateImage(path.join(run, 'rows'), state)
    return file ? { file, attempt: 0 } : null
}

/** Run the native-alpha check, naming the file by its tool path in messages. */
export async function loadChecked(file, artifactsRoot) {
    return loadNativeAlpha(file, toolPath(artifactsRoot, file))
}
