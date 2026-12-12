import { mkdir, readdir, rename, rm, stat, utimes } from 'fs/promises'
import { join } from 'path'

import { UPLOADS_PUBLIC_PREFIX } from '@/lib/server/storage'

/**
 * The sweep half of image GC: given the managed URLs the database references,
 * reclaim the files in an uploads folder that nothing points at.
 *
 * The folder follows the working directory and the references come from
 * whichever database the server is connected to, so the two can disagree (a
 * scratch database, a wrong DATABASE_URL, an older backup). Uploads have no
 * other copy, so the sweep never destroys a file on the database's word alone:
 *
 * - It changes nothing when the database references none of the files stored
 *   here (uploads or trash). That is what a foreign database looks like, and
 *   sweeping on its word would empty the folder.
 * - An orphan is moved to a trash subfolder instead of being unlinked. A
 *   trashed file that is referenced again moves back; one that stays
 *   unreferenced for the whole retention period is removed for good.
 */

/** Subfolder of the uploads folder that holds trashed orphans. */
export const UPLOADS_TRASH_DIRNAME = '.trash'

export type SweepResult = {
    /** Files in the uploads folder when the sweep started. */
    scanned: number
    /** There was work to do, but the sweep refused it and changed nothing on disk. */
    blocked: boolean
    /** Orphans moved to the trash. */
    trashed: number
    /** Trashed files moved back because they are referenced again. */
    restored: number
    /** Trashed files removed for good after the retention period. */
    purged: number
}

export type SweepOptions = {
    uploadsDir: string
    /** Canonical `/uploads/<filename>` URLs the database references. */
    referenced: ReadonlySet<string>
    /** An unreferenced file touched within this window is left alone. */
    graceMs: number
    /** How long a file stays in the trash before it is removed for good. */
    trashRetentionMs: number
    now?: number
}

type FileEntry = { name: string; mtimeMs: number }

function isMissing(error: unknown) {
    return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

/** Regular files directly inside `dir`; an absent folder holds none. */
async function listFiles(dir: string): Promise<FileEntry[]> {
    let names: string[]
    try {
        names = await readdir(dir)
    } catch (error) {
        if (isMissing(error)) return []
        throw error
    }
    const files: FileEntry[] = []
    for (const name of names) {
        try {
            const info = await stat(join(dir, name))
            if (info.isFile()) files.push({ name, mtimeMs: info.mtimeMs })
        } catch {
            // file vanished between readdir and stat — ignore
        }
    }
    return files
}

/** Rename that reports a source another sweep already moved, instead of throwing. */
async function moveFile(from: string, to: string): Promise<boolean> {
    try {
        await rename(from, to)
        return true
    } catch (error) {
        if (isMissing(error)) return false
        throw error
    }
}

export async function sweepUploadsDir(options: SweepOptions): Promise<SweepResult> {
    const { uploadsDir, referenced, graceMs, trashRetentionMs } = options
    const now = options.now ?? Date.now()
    const trashDir = join(uploadsDir, UPLOADS_TRASH_DIRNAME)
    const isReferenced = (file: FileEntry) => referenced.has(`${UPLOADS_PUBLIC_PREFIX}${file.name}`)

    const [files, trash] = await Promise.all([listFiles(uploadsDir), listFiles(trashDir)])
    const result: SweepResult = { scanned: files.length, blocked: false, trashed: 0, restored: 0, purged: 0 }

    const orphans = files.filter((file) => !isReferenced(file) && now - file.mtimeMs >= graceMs)
    const restorable = trash.filter(isReferenced)
    const expired = trash.filter((file) => !isReferenced(file) && now - file.mtimeMs >= trashRetentionMs)

    if (!files.some(isReferenced) && restorable.length === 0) {
        result.blocked = orphans.length > 0 || expired.length > 0
        return result
    }

    for (const file of restorable) {
        if (await moveFile(join(trashDir, file.name), join(uploadsDir, file.name))) result.restored++
    }
    for (const file of expired) {
        await rm(join(trashDir, file.name), { force: true })
        result.purged++
    }

    if (orphans.length > 0) await mkdir(trashDir, { recursive: true })
    const trashedAt = new Date(now)
    for (const file of orphans) {
        const uploadPath = join(uploadsDir, file.name)
        try {
            // The trash reads mtime as "trashed at". Stamp before moving: an old
            // upload that reached the trash unstamped would be purged on the next pass.
            await utimes(uploadPath, trashedAt, trashedAt)
        } catch (error) {
            if (isMissing(error)) continue
            throw error
        }
        if (await moveFile(uploadPath, join(trashDir, file.name))) result.trashed++
    }

    return result
}
