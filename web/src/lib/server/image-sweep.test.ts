import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { sweepUploadsDir, UPLOADS_TRASH_DIRNAME } from './image-sweep'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 7, 12)
const GRACE_MS = HOUR
const TRASH_RETENTION_MS = 30 * DAY

/** A temporary uploads folder. `files` and `trash` map a filename to its age in ms. */
async function withUploads(
    layout: { files?: Record<string, number>; trash?: Record<string, number> },
    run: (uploads: {
        dir: string
        sweep: (referenced: string[]) => ReturnType<typeof sweepUploadsDir>
        files: () => Promise<string[]>
        trash: () => Promise<string[]>
    }) => Promise<void>,
) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'onw-image-sweep-'))
    const dir = path.join(root, 'uploads')
    const trashDir = path.join(dir, UPLOADS_TRASH_DIRNAME)
    const seed = async (folder: string, entries: Record<string, number> | undefined) => {
        if (!entries) return
        await fs.mkdir(folder, { recursive: true })
        for (const [name, ageMs] of Object.entries(entries)) {
            const file = path.join(folder, name)
            await fs.writeFile(file, name)
            const touched = new Date(NOW - ageMs)
            await fs.utimes(file, touched, touched)
        }
    }
    const names = async (folder: string) => {
        const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
        return entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
    }
    try {
        await seed(dir, layout.files)
        await seed(trashDir, layout.trash)
        await run({
            dir,
            sweep: (referenced) => sweepUploadsDir({
                uploadsDir: dir,
                referenced: new Set(referenced.map((name) => `/uploads/${name}`)),
                graceMs: GRACE_MS,
                trashRetentionMs: TRASH_RETENTION_MS,
                now: NOW,
            }),
            files: () => names(dir),
            trash: () => names(trashDir),
        })
    } finally {
        await fs.rm(root, { recursive: true, force: true })
    }
}

test('a database that references no image leaves a full folder untouched', async () => {
    await withUploads({
        files: { 'cover-a.png': 40 * DAY, 'cover-b.jpg': 3 * DAY, 'term-a.webp': 2 * HOUR },
        trash: { 'old.png': 90 * DAY },
    }, async (uploads) => {
        const result = await uploads.sweep([])

        assert.deepEqual(result, { scanned: 3, blocked: true, trashed: 0, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.files(), ['cover-a.png', 'cover-b.jpg', 'term-a.webp'])
        assert.deepEqual(await uploads.trash(), ['old.png'])
    })
})

test('a database whose references are all files this folder never held is refused too', async () => {
    await withUploads({ files: { 'cover-a.png': 40 * DAY, 'cover-b.jpg': 3 * DAY } }, async (uploads) => {
        const result = await uploads.sweep(['from-another-install.png'])

        assert.equal(result.blocked, true)
        assert.deepEqual(await uploads.files(), ['cover-a.png', 'cover-b.jpg'])
        assert.deepEqual(await uploads.trash(), [])
        await assert.rejects(fs.stat(path.join(uploads.dir, UPLOADS_TRASH_DIRNAME)), { code: 'ENOENT' })
    })
})

test('a database that references nothing here does not purge the trash either', async () => {
    await withUploads({ files: { 'just-uploaded.png': 1000 }, trash: { 'expired.png': 90 * DAY } }, async (uploads) => {
        const result = await uploads.sweep([])

        assert.deepEqual(result, { scanned: 1, blocked: true, trashed: 0, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.files(), ['just-uploaded.png'])
        assert.deepEqual(await uploads.trash(), ['expired.png'])
    })
})

test('a normal sweep moves orphans past the grace period to the trash and keeps the rest', async () => {
    await withUploads({
        files: {
            'referenced-old.png': 400 * DAY,
            'referenced-new.png': 0,
            'orphan-old.png': 2 * HOUR,
            'orphan-at-grace.png': GRACE_MS,
            'orphan-fresh.png': GRACE_MS - 1000,
        },
    }, async (uploads) => {
        const result = await uploads.sweep(['referenced-old.png', 'referenced-new.png'])

        assert.deepEqual(result, { scanned: 5, blocked: false, trashed: 2, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.files(), ['orphan-fresh.png', 'referenced-new.png', 'referenced-old.png'])
        assert.deepEqual(await uploads.trash(), ['orphan-at-grace.png', 'orphan-old.png'])
    })
})

test('a trashed orphan keeps its bytes and is dated from the moment it was trashed', async () => {
    await withUploads({ files: { 'kept.png': DAY, 'orphan.png': 400 * DAY } }, async (uploads) => {
        await uploads.sweep(['kept.png'])

        const trashed = path.join(uploads.dir, UPLOADS_TRASH_DIRNAME, 'orphan.png')
        assert.equal(await fs.readFile(trashed, 'utf8'), 'orphan.png')
        assert.equal((await fs.stat(trashed)).mtimeMs, NOW)

        // Older than the retention period as an upload, but only just trashed: the next pass keeps it.
        const second = await uploads.sweep(['kept.png'])
        assert.deepEqual(second, { scanned: 1, blocked: false, trashed: 0, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.trash(), ['orphan.png'])
    })
})

test('referenced files are kept whatever their age', async () => {
    await withUploads({ files: { 'a.png': 0, 'b.jpg': 2 * HOUR, 'c.webp': 900 * DAY } }, async (uploads) => {
        const result = await uploads.sweep(['a.png', 'b.jpg', 'c.webp'])

        assert.deepEqual(result, { scanned: 3, blocked: false, trashed: 0, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.files(), ['a.png', 'b.jpg', 'c.webp'])
        assert.deepEqual(await uploads.trash(), [])
    })
})

test('the trash is purged only after the retention period', async () => {
    await withUploads({
        files: { 'kept.png': DAY },
        trash: { 'expired.png': TRASH_RETENTION_MS, 'recent.png': TRASH_RETENTION_MS - 1000 },
    }, async (uploads) => {
        const result = await uploads.sweep(['kept.png'])

        assert.deepEqual(result, { scanned: 1, blocked: false, trashed: 0, restored: 0, purged: 1 })
        assert.deepEqual(await uploads.files(), ['kept.png'])
        assert.deepEqual(await uploads.trash(), ['recent.png'])
    })
})

test('a trashed file that is referenced again is moved back, even past the retention period', async () => {
    await withUploads({
        files: { 'orphan.png': 2 * HOUR },
        trash: { 'wanted.png': 60 * DAY, 'unwanted.png': DAY },
    }, async (uploads) => {
        const result = await uploads.sweep(['wanted.png'])

        assert.deepEqual(result, { scanned: 1, blocked: false, trashed: 1, restored: 1, purged: 0 })
        assert.deepEqual(await uploads.files(), ['wanted.png'])
        assert.deepEqual(await uploads.trash(), ['orphan.png', 'unwanted.png'])
    })
})

test('the right database undoes a sweep made while a partial copy was connected', async () => {
    await withUploads({ files: { 'cover-a.png': 40 * DAY, 'cover-b.png': 30 * DAY, 'term-a.png': 20 * DAY } }, async (uploads) => {
        // An older backup that knows only the first cover.
        assert.equal((await uploads.sweep(['cover-a.png'])).trashed, 2)
        assert.deepEqual(await uploads.files(), ['cover-a.png'])

        const result = await uploads.sweep(['cover-a.png', 'cover-b.png', 'term-a.png'])
        assert.deepEqual(result, { scanned: 1, blocked: false, trashed: 0, restored: 2, purged: 0 })
        assert.deepEqual(await uploads.files(), ['cover-a.png', 'cover-b.png', 'term-a.png'])
        assert.deepEqual(await uploads.trash(), [])
    })
})

test('nothing to reclaim is not a refusal', async () => {
    await withUploads({ files: { 'just-uploaded.png': 1000 } }, async (uploads) => {
        const result = await uploads.sweep([])

        assert.deepEqual(result, { scanned: 1, blocked: false, trashed: 0, restored: 0, purged: 0 })
        assert.deepEqual(await uploads.files(), ['just-uploaded.png'])
    })
    await withUploads({}, async (uploads) => {
        assert.deepEqual(await uploads.sweep([]), { scanned: 0, blocked: false, trashed: 0, restored: 0, purged: 0 })
        await assert.rejects(fs.stat(uploads.dir), { code: 'ENOENT' })
    })
})
