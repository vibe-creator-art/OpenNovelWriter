// Path rules. Every directory the scripts write to sits inside an `artifacts` directory (the
// Agent session's artifacts/). Paths printed for the Agent are relative to that directory's
// parent, the session root and the Agent's working directory, e.g. `artifacts/pets/sprout`, so
// they can be passed straight to tools; `image:` links are relative to artifacts/ itself.

import fs from 'node:fs/promises'
import path from 'node:path'

import { IMAGE_EXTENSIONS } from './constants.mjs'

export class CliError extends Error {}

const ARTIFACTS = 'artifacts'

export function isInside(root, target) {
    const relative = path.relative(root, target)
    return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

export async function exists(target) {
    return fs.lstat(target).then(() => true, () => false)
}

/** Real path of `target`, resolving links in the part that exists; the rest is appended as is. */
async function realpathLoose(target) {
    const rest = []
    let current = target
    for (;;) {
        const real = await fs.realpath(current).catch(() => null)
        if (real) return path.join(real, ...rest.reverse())
        const parent = path.dirname(current)
        if (parent === current) return target
        rest.push(path.basename(current))
        current = parent
    }
}

/** Resolve a directory argument and the nearest enclosing `artifacts` directory. */
export async function resolveInArtifacts(raw, flag) {
    const target = await realpathLoose(path.resolve(raw))
    let current = path.dirname(target)
    for (;;) {
        if (path.basename(current) === ARTIFACTS) return { dir: target, artifactsRoot: current }
        const parent = path.dirname(current)
        if (parent === current) break
        current = parent
    }
    throw new CliError(`${flag} must be a directory inside an artifacts/ directory: ${raw}`)
}

const toPosix = (relative) => relative.split(path.sep).join('/')

/** Path for the Agent's tools and for pet.mjs flags: relative to the session root. */
export function toolPath(artifactsRoot, target) {
    return toPosix(path.relative(path.dirname(artifactsRoot), target))
}

/** Path relative to artifacts/, as image inputs in job files and `image:` links use. */
export function artifactPath(artifactsRoot, target) {
    return toPosix(path.relative(artifactsRoot, target))
}

/**
 * Resolve an input image: a path relative to the working directory or to artifacts/, or an
 * `image:<manifest.json>#<id>` reference as generate_images returns. It must be an image file
 * inside artifacts/.
 */
export async function resolveInputImage(raw, artifactsRoot, flag) {
    let candidate
    if (raw.startsWith('image:')) {
        candidate = await resolveImageRef(raw, artifactsRoot, flag)
    } else {
        candidate = path.resolve(raw)
        if (!(await exists(candidate)) && !path.isAbsolute(raw)) candidate = path.resolve(artifactsRoot, raw)
    }
    const real = await fs.realpath(candidate).catch(() => null)
    if (!real) throw new CliError(`${flag} not found: ${raw}`)
    if (!isInside(artifactsRoot, real)) throw new CliError(`${flag} must be an image file inside artifacts/: ${raw}`)
    if (!(await fs.stat(real)).isFile()) throw new CliError(`${flag} is not a file: ${raw}`)
    if (!IMAGE_EXTENSIONS.includes(path.extname(real).toLowerCase())) {
        throw new CliError(`${flag} must be a PNG, WebP or JPEG file: ${raw}`)
    }
    return real
}

async function resolveImageRef(raw, artifactsRoot, flag) {
    const [manifestRef, id = ''] = raw.slice('image:'.length).split('#')
    const manifestPath = path.resolve(artifactsRoot, manifestRef)
    if (!isInside(artifactsRoot, manifestPath)) throw new CliError(`${flag}: ${raw} is not inside artifacts/`)
    let manifest
    try {
        manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    } catch {
        throw new CliError(`${flag}: cannot read image manifest ${manifestRef}`)
    }
    const items = Array.isArray(manifest?.items) ? manifest.items : []
    const item = id ? items.find((entry) => entry?.id === id) : items.length === 1 ? items[0] : null
    if (!item || typeof item.file !== 'string') {
        throw new CliError(id ? `${flag}: no image "${id}" in ${manifestRef}` : `${flag}: ${manifestRef} has several images; add #<id>`)
    }
    return path.resolve(path.dirname(manifestPath), item.file)
}

/** The strip image for `state` in `dir` (state.png, .webp, .jpeg or .jpg), or null. */
export async function findStateImage(dir, state) {
    for (const extension of IMAGE_EXTENSIONS) {
        const candidate = path.join(dir, `${state}${extension}`)
        if (await fs.stat(candidate).then((stat) => stat.isFile(), () => false)) return candidate
    }
    return null
}

/** Numbers N of `<prefix>-N<suffix>` entries in a directory, ascending. */
export async function numberedEntries(dir, prefix, suffix = '') {
    const names = await fs.readdir(dir).catch(() => [])
    const pattern = new RegExp(`^${prefix}-(\\d+)${suffix.replace('.', '\\.')}$`)
    return names
        .map((name) => pattern.exec(name))
        .filter(Boolean)
        .map((match) => Number(match[1]))
        .sort((left, right) => left - right)
}
