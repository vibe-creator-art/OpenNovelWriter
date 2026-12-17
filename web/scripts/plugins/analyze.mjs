/**
 * What each plugin changes in the current source, and what the enabled ones make together.
 *
 * First every plugin is put on the current source alone. One that no longer fits (the code it changes was changed
 * or removed by an update) is invalid as a whole: half a plugin would build and then quietly not work. Then the
 * changes of the enabled plugins are laid over each other line by line, in load order: changes of the same lines go
 * to the later plugin, additions at the same spot all stay, and everything else does not meet.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import ts from 'typescript'

import { listSnapshotFiles, PluginError, readBlob, readSnapshotFile, tryGit } from './git.mjs'
import { forbiddenPathReason } from './store.mjs'

const SCRIPT_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const MAX_EXCERPT = 140

let tempRoot = null
let tempCount = 0

function tempDir() {
    if (!tempRoot) {
        // Outside every repository, or `git apply` would look for the files in it.
        tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-plugins-'))
        process.on('exit', () => fs.rmSync(tempRoot, { recursive: true, force: true }))
    }
    tempCount += 1
    const dir = path.join(tempRoot, String(tempCount))
    fs.mkdirSync(dir)
    return dir
}

const outsideGit = () => ({ env: { GIT_CEILING_DIRECTORIES: path.dirname(tempRoot), GIT_DIR: undefined, GIT_WORK_TREE: undefined } })

export const splitLines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
const isBinary = (content) => content.subarray(0, 8000).includes(0)
const excerpt = (lines) => (lines.map((line) => line.trim()).find(Boolean) ?? '').slice(0, MAX_EXCERPT)

// ---- patch ----

/** The sections of a patch, one per file. Throws PluginError for a patch that does not name its files plainly. */
export function parsePatch(patch) {
    // Read byte for byte: a section is given to Git again exactly as it was.
    const text = patch.toString('latin1')
    if (!text.trim()) return []
    const starts = [...text.matchAll(/^diff --git /gm)].map((match) => match.index)
    if (starts.length === 0) throw new PluginError('has no "diff --git" section')
    return starts.map((start, index) => {
        const section = text.slice(start, starts[index + 1])
        const header = Buffer.from(section.slice('diff --git '.length, section.indexOf('\n')), 'latin1').toString('utf8')
        // "a/<path> b/<path>": without renames both halves are the same path, spaces included.
        const middle = (header.length - 1) / 2
        const file = header.slice(2, middle)
        if (header[middle] !== ' ' || header !== `a/${file} b/${file}`) throw new PluginError(`has a section that is not a plain change of one file: ${header}`)
        const head = section.split(/^(?:@@ |GIT binary patch)/m, 1)[0]
        const ids = head.match(/^index ([0-9a-f]+)\.\.([0-9a-f]+)/m)
        return {
            file,
            mode: /^new file mode/m.test(head) ? 'add' : /^deleted file mode/m.test(head) ? 'delete' : 'edit',
            oldId: ids && !/^0+$/.test(ids[1]) ? ids[1] : null,
            text: section,
        }
    })
}

/** Applies one section to a file's content (null: the file does not exist). Returns the new content, or null with ok false. */
export async function applySection(section, content) {
    const dir = tempDir()
    const target = path.join(dir, section.file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (content !== null) fs.writeFileSync(target, content)
    const result = await tryGit(dir, ['apply', '--whitespace=nowarn', '-'], { ...outsideGit(), input: Buffer.from(section.text, 'latin1') })
    const applied = { ok: result.code === 0, content: fs.existsSync(target) ? fs.readFileSync(target) : null }
    fs.rmSync(dir, { recursive: true, force: true })
    return applied
}

/** Splits a section into one per hunk, each still a patch of its own. */
export function splitHunks(section) {
    const starts = [...section.text.matchAll(/^@@ /gm)].map((match) => match.index)
    const head = section.text.slice(0, starts[0])
    return starts.map((start, index) => ({ ...section, text: head + section.text.slice(start, starts[index + 1]) }))
}

// ---- names of functions and components ----

const symbolCache = new Map()

/** The top-level statements of a script, as [{ name, isImport, start, end }] with 0-based lines, end included. */
function statements(file, text) {
    if (!SCRIPT_FILE.test(file)) return null
    const key = `${file}\0${text}`
    if (symbolCache.has(key)) return symbolCache.get(key)
    const kind = /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
    const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line
    const list = source.statements.map((statement) => ({
        name: ts.isVariableStatement(statement)
            ? statement.declarationList.declarations[0]?.name.getText(source)
            : statement.name?.getText(source) ?? (statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) ? 'default' : null),
        isImport: ts.isImportDeclaration(statement),
        start: lineOf(statement.getStart(source)),
        end: lineOf(statement.end),
    }))
    symbolCache.set(key, list)
    return list
}

/** Where lines [start, end) of a script are; for an insertion (start === end), between which lines. */
function locate(file, text, start, end) {
    const list = statements(file, text)
    if (!list) return { symbol: null, isImport: false }
    const inside = list.find((item) => (start === end ? item.start < start && item.end >= start : item.start < end && item.end >= start))
    if (inside) return { symbol: inside.name, isImport: inside.isImport }
    const before = list.findLast((item) => item.end < start)
    return { symbol: null, isImport: Boolean(before?.isImport) }
}

// ---- line changes ----

/** The changes that turn one text into another: { start, end, lines } on the lines of the first, 0-based. */
export async function diffLines(from, to) {
    if (from === to) return []
    const dir = tempDir()
    fs.writeFileSync(path.join(dir, 'a'), from)
    fs.writeFileSync(path.join(dir, 'b'), to)
    const result = await tryGit(dir, ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '--text', '-U0', 'a', 'b'], outsideGit())
    fs.rmSync(dir, { recursive: true, force: true })
    if (result.code > 1) throw new PluginError(`git diff failed: ${result.stderr.trim()}`)
    const target = splitLines(to)
    return [...result.stdout.toString('utf8').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((match) => {
        const [, oldStart, oldCount = '1', newStart, newCount = '1'] = match
        // With no lines of its own, a side names the line before the change.
        const start = Number(oldStart) - (Number(oldCount) > 0 ? 1 : 0)
        const newIndex = Number(newStart) - 1
        return { start, end: start + Number(oldCount), lines: Number(newCount) > 0 ? target.slice(newIndex, newIndex + Number(newCount)) : [] }
    })
}

const CONFLICT = /^<{7} [^\n]*\n([\s\S]*?)^\|{7} [^\n]*\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7} [^\n]*\n/gm

/** Merges a plugin's version of a file, made from `old`, into the current one. `text` has markers where both changed. */
export async function mergeVersions(current, old, theirs, labels = ['current', 'base', 'plugin']) {
    const dir = tempDir()
    for (const [name, content] of [['current', current], ['old', old], ['theirs', theirs]]) fs.writeFileSync(path.join(dir, name), content)
    const result = await tryGit(dir, ['merge-file', '-p', '--diff3', ...labels.flatMap((label) => ['-L', label]), 'current', 'old', 'theirs'], outsideGit())
    fs.rmSync(dir, { recursive: true, force: true })
    if (result.code >= 128) throw new PluginError(`git merge-file failed: ${result.stderr.trim()}`)
    return { clean: result.code === 0, text: result.stdout.toString('utf8') }
}

/** Where the conflicts of a merge are, named after the function the plugin was written against. */
function describeConflicts(file, merged, current, old) {
    const oldLines = splitLines(old)
    let currentLine = 0
    let position = 0
    let searchFrom = 0
    const places = []
    for (const match of merged.matchAll(CONFLICT)) {
        currentLine += splitLines(merged.slice(position, match.index)).length
        const ours = splitLines(match[1])
        const base = splitLines(match[2])
        const oldStart = base.length === 0 ? -1 : oldLines.findIndex((_, index) => index >= searchFrom && base.every((line, offset) => oldLines[index + offset] === line))
        const was = oldStart < 0 ? null : locate(file, old, oldStart, oldStart + base.length).symbol
        if (oldStart >= 0) searchFrom = oldStart + base.length
        const symbol = was ?? locate(file, current, currentLine, currentLine + ours.length).symbol
        places.push({ symbol, line: currentLine + 1, text: excerpt(base) || excerpt(splitLines(match[3])) })
        currentLine += ours.length
        position = match.index + match[0].length
    }
    return places
}

// ---- one plugin on the current source ----

async function analyzeSection(context, section) {
    const { root, snapshot, files } = context
    const { file, mode } = section
    const invalid = (problem) => ({ problems: [{ file, ...problem }] })

    const current = files.has(file) ? await readSnapshotFile(root, snapshot, file) : null
    if (mode === 'add') {
        if (current !== null) return invalid({ kind: 'exists' })
        const { ok, content } = await applySection(section, null)
        return ok ? { added: [file, content] } : invalid({ kind: 'patch' })
    }
    if (current === null) return invalid({ kind: 'missing' })

    const old = section.oldId ? await readBlob(root, section.oldId) : null
    if (old === null) {
        // The version the plugin was made from is not in this repository: the patch has to fit as it is.
        const { ok, content } = await applySection(section, current)
        if (ok) return describeChange(file, current, content)
        const problems = []
        for (const hunk of splitHunks(section)) {
            if ((await applySection(hunk, current)).ok) continue
            const [, line, context_] = hunk.text.match(/^@@ -(\d+)[^@]*@@ ?(.*)$/m) ?? []
            const removed = [...hunk.text.matchAll(/^-(?!-- )(.*)$/gm)].map((match) => Buffer.from(match[1], 'latin1').toString('utf8'))
            const symbol = context_?.match(/\b(?:function|class|const|let|interface|type)\s+([\w$]+)/)?.[1] ?? null
            problems.push({ kind: 'changed', file, symbol, line: Number(line) || null, text: excerpt(removed) })
        }
        return problems.length > 0 ? { problems } : invalid({ kind: 'patch' })
    }

    const { ok, content: theirs } = await applySection(section, old)
    if (!ok) return invalid({ kind: 'patch' })
    if (current.equals(old)) return describeChange(file, current, theirs)
    if (theirs === null || isBinary(current) || isBinary(theirs)) return invalid({ kind: 'changed', symbol: null, line: null, text: '' })

    const merged = await mergeVersions(current, old, theirs)
    if (merged.clean) return describeChange(file, current, Buffer.from(merged.text))
    return { problems: describeConflicts(file, merged.text, current.toString('utf8'), old.toString('utf8')).map((place) => ({ kind: 'changed', file, ...place })) }
}

async function describeChange(file, current, content) {
    if (content === null || isBinary(current) || isBinary(content)) return { change: { file, whole: true, content } }
    const base = current.toString('utf8')
    const edits = (await diffLines(base, content.toString('utf8'))).map((edit) => ({ ...edit, ...locate(file, base, edit.start, edit.end) }))
    return { change: { file, whole: false, base, edits } }
}

/**
 * One plugin alone: { plugin, problems, changes, added }. `changes` are its changes to files of ONW, on the lines
 * of the current source; `added` the files it brings. A plugin with problems cannot be enabled.
 */
export async function analyzePlugin({ root, snapshot, files }, plugin) {
    const problems = [...plugin.problems]
    const added = new Map()
    const changes = new Map()

    let sections = []
    try {
        sections = parsePatch(plugin.patch)
    } catch (error) {
        if (!(error instanceof PluginError)) throw error
        problems.push({ kind: 'patch', file: null, message: error.message })
    }

    const allowed = (file) => {
        const reason = forbiddenPathReason(file)
        if (reason) problems.push({ kind: 'forbidden', file, reason })
        return !reason
    }
    for (const result of await Promise.all(sections.filter((section) => allowed(section.file)).map((section) => analyzeSection({ root, snapshot, files }, section)))) {
        if (result.problems) problems.push(...result.problems)
        if (result.added) added.set(...result.added)
        if (result.change) changes.set(result.change.file, result.change)
    }
    for (const [file, content] of plugin.added) {
        if (!allowed(file)) continue
        if (files.has(file)) problems.push({ kind: 'exists', file })
        else added.set(file, content)
    }
    return { plugin, problems, changes, added }
}

/** Analyses plugins against one snapshot, keeping the result of each until its files or the source change. */
export function createAnalyzer(root) {
    const cache = new Map()
    let listing = null
    return async (snapshot, plugins) => {
        if (listing?.tree !== snapshot.tree) {
            listing = { tree: snapshot.tree, files: await listSnapshotFiles(root, snapshot) }
        }
        return Promise.all(plugins.map((plugin) => {
            const key = `${snapshot.tree} ${plugin.dir} ${plugin.hash}`
            if (!cache.has(key)) cache.set(key, analyzePlugin({ root, snapshot, files: listing.files }, plugin))
            return cache.get(key).then((analysis) => ({ ...analysis, plugin }))
        }))
    }
}

// ---- the enabled plugins together ----

function overlaps(a, b) {
    if (a.start === a.end && b.start === b.end) return false
    if (a.start === a.end) return b.start < a.start && a.start < b.end
    if (b.start === b.end) return a.start < b.start && b.start < a.end
    return a.start < b.end && b.start < a.end
}

const sameEdit = (a, b) => a.start === b.start && a.end === b.end && a.lines.join('') === b.lines.join('')
const IMPORT_LINE = /^import\b.*['"];?\s*$/

/** Lays the edits that stay over the base text. `owners` names, for each line, the plugin that brought it. */
function composeText(base, edits) {
    const baseLines = splitLines(base)
    const imports = new Set(baseLines.filter((line) => IMPORT_LINE.test(line)).map((line) => line.trim()))
    const ordered = [...edits].sort((a, b) => a.start - b.start || (a.start === a.end ? 0 : 1) - (b.start === b.end ? 0 : 1) || a.rank - b.rank)
    const lines = []
    const owners = []
    const push = (line, owner) => {
        // A line after one without a newline, when text is added at the very end of a file.
        if (lines.length > 0 && !lines.at(-1).endsWith('\n')) lines[lines.length - 1] += '\n'
        lines.push(line)
        owners.push(owner)
    }
    let position = 0
    for (const edit of ordered) {
        for (; position < edit.start; position += 1) push(baseLines[position], null)
        for (const line of edit.lines) {
            // Two plugins often need the same import; a second one would not compile.
            if (IMPORT_LINE.test(line) && edit.start === edit.end) {
                if (imports.has(line.trim())) continue
                imports.add(line.trim())
            }
            push(line, edit.owner)
        }
        position = edit.end
    }
    for (; position < baseLines.length; position += 1) push(baseLines[position], null)
    return { content: Buffer.from(lines.join('')), owners }
}

/**
 * The enabled plugins in load order, the last one winning. Returns
 * - `files`: path -> { content (null: deleted), owners, owner }, everything to write over the source;
 * - `reports`: plugin id -> rows { file, symbol, line, lost, wins, shares } for the page: which of its changes
 *   are not in effect and because of whom, which of another's they replace, and who changes the same function.
 */
export function combinePlugins(analyses) {
    const files = new Map()
    const reports = new Map(analyses.map(({ plugin }) => [plugin.id, []]))
    const addRow = (id, row) => reports.get(id).push({ symbol: null, line: null, lost: [], wins: [], shares: [], ...row })

    const addedPaths = new Set(analyses.flatMap(({ added }) => [...added.keys()]))
    for (const file of addedPaths) {
        const versions = analyses.filter(({ added }) => added.has(file)).map(({ plugin, added }) => ({ id: plugin.id, content: added.get(file) }))
        const winner = versions.at(-1)
        files.set(file, { content: winner.content, owners: null, owner: winner.id })
        const beaten = versions.filter((version) => !version.content.equals(winner.content))
        for (const { id } of beaten) addRow(id, { file, lost: [{ id: winner.id, text: '' }] })
        if (beaten.length > 0) addRow(winner.id, { file, wins: beaten.map(({ id }) => ({ id, text: '' })) })
    }

    const changedPaths = new Set(analyses.flatMap(({ changes }) => [...changes.keys()]))
    for (const file of changedPaths) {
        const versions = analyses.flatMap(({ plugin, changes }, rank) => (changes.has(file) ? [{ id: plugin.id, rank, change: changes.get(file) }] : []))
        const top = versions.at(-1)
        // A deleted or binary file cannot be merged: it is replaced as a whole, or whoever comes later replaces it.
        const wholes = versions.filter(({ change }) => change.whole)
        if (top.change.whole) {
            files.set(file, { content: top.change.content, owners: null, owner: top.id })
            const same = (change) => change.whole && (change.content === null ? top.change.content === null : top.change.content?.equals(change.content))
            const beaten = versions.filter((version) => version !== top && !same(version.change))
            for (const { id } of beaten) addRow(id, { file, lost: [{ id: top.id, text: '' }] })
            addRow(top.id, { file, wins: beaten.map(({ id }) => ({ id, text: '' })) })
            continue
        }
        for (const { id } of wholes) addRow(id, { file, lost: [{ id: top.id, text: '' }] })

        const edits = versions.filter(({ change }) => !change.whole).flatMap(({ id, rank, change }) => change.edits.map((edit) => ({ ...edit, owner: id, rank, lost: [], wins: [] })))
        const kept = []
        // From the highest priority down, so a change is only lost to one that is itself in effect.
        for (const edit of [...edits].reverse()) {
            if (kept.some((other) => other.owner !== edit.owner && sameEdit(other, edit))) continue
            const winners = kept.filter((other) => other.owner !== edit.owner && overlaps(other, edit))
            if (winners.length === 0) {
                kept.push(edit)
                continue
            }
            const text = excerpt(edit.lines)
            for (const winner of winners) {
                edit.lost.push({ id: winner.owner, text })
                winner.wins.push({ id: edit.owner, text })
            }
        }
        files.set(file, { ...composeText(top.change.base, kept), owner: null })

        for (const { id } of versions.filter(({ change }) => !change.whole)) {
            const places = new Map()
            for (const edit of edits.filter((item) => item.owner === id)) {
                const key = edit.symbol ?? (edit.isImport ? 'import' : `line ${edit.start}`)
                places.set(key, [...(places.get(key) ?? []), edit])
            }
            for (const group of places.values()) {
                const lost = group.flatMap((edit) => edit.lost)
                const wins = group.flatMap((edit) => edit.wins)
                const [first] = group
                if (first.isImport && lost.length === 0 && wins.length === 0) continue
                const met = new Set([...lost, ...wins].map((item) => item.id))
                const shares = first.symbol === null ? [] : [...new Set(edits.filter((edit) => edit.owner !== id && edit.symbol === first.symbol && !met.has(edit.owner)).map((edit) => edit.owner))]
                addRow(id, { file, symbol: first.symbol, line: first.start + 1, lost, wins, shares })
            }
        }
        if (wholes.length > 0) addRow(top.id, { file, wins: wholes.map(({ id }) => ({ id, text: '' })) })
    }
    return { files, reports }
}
