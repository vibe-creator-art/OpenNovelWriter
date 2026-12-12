import { prisma } from '@/lib/db'
import { getTermStateEntries } from '@/lib/term-state'
import { sweepUploadsDir, UPLOADS_TRASH_DIRNAME } from '@/lib/server/image-sweep'
import { toManagedUploadUrl, UPLOADS_DIR, UPLOADS_PUBLIC_PREFIX } from '@/lib/server/storage'

/**
 * Mark-and-sweep garbage collection for managed image files.
 *
 * The guarantee that uploads do not pile up forever lives HERE, not at delete
 * sites. Each feature that can reference an image registers a collector that
 * yields the managed URLs it currently points at. The sweep then reclaims any
 * file on disk that no collector references (older than a grace window); how it
 * does that without trusting the database blindly is in `image-sweep.ts`.
 *
 * When a new image-bearing feature lands (agent-generated character art,
 * etc.), add a collector below — that is the only wiring needed for its files
 * to be reclaimed.
 */

type UrlCollector = () => Promise<string[]>

const collectNovelCovers: UrlCollector = async () => {
    const rows = await prisma.novel.findMany({
        where: { coverImage: { startsWith: UPLOADS_PUBLIC_PREFIX } },
        select: { coverImage: true },
    })
    return rows.map((row) => toManagedUploadUrl(row.coverImage)).filter((url): url is string => url !== null)
}

// Keys inside a term entry that may hold a managed image URL.
const TERM_IMAGE_KEYS = ['avatar', 'image'] as const

const collectTermImages: UrlCollector = async () => {
    const rows = await prisma.novelTermState.findMany({ select: { stateJson: true } })
    const urls: string[] = []
    for (const row of rows) {
        let state: unknown
        try {
            state = JSON.parse(row.stateJson)
        } catch {
            continue
        }
        for (const entry of getTermStateEntries(state)) {
            for (const key of TERM_IMAGE_KEYS) {
                const url = toManagedUploadUrl(entry[key] as string | null | undefined)
                if (url) urls.push(url)
            }
            const gallery = entry.gallery
            if (!Array.isArray(gallery)) continue
            for (const item of gallery) {
                const raw = (item as { url?: unknown } | null)?.url
                const url = toManagedUploadUrl(typeof raw === 'string' ? raw : null)
                if (url) urls.push(url)
            }
        }
    }
    return urls
}

const collectAgentImages: UrlCollector = async () => {
    const rows = await prisma.agentSession.findMany({
        where: { messagesJson: { contains: UPLOADS_PUBLIC_PREFIX } },
        select: { messagesJson: true },
    })
    const urls: string[] = []
    for (const row of rows) {
        let messages: unknown
        try {
            messages = JSON.parse(row.messagesJson)
        } catch {
            continue
        }
        if (!Array.isArray(messages)) continue
        for (const message of messages) {
            const attachments = (message as { attachments?: unknown } | null)?.attachments
            if (!Array.isArray(attachments)) continue
            for (const entry of attachments) {
                const url = toManagedUploadUrl(typeof entry === 'string' ? entry : null)
                if (url) urls.push(url)
            }
        }
    }
    return urls
}

const COLLECTORS: UrlCollector[] = [collectNovelCovers, collectTermImages, collectAgentImages]

/** Union of every managed image URL currently referenced anywhere. */
export async function collectReferencedImageUrls(): Promise<Set<string>> {
    const referenced = new Set<string>()
    const results = await Promise.all(COLLECTORS.map((collect) => collect()))
    for (const urls of results) {
        for (const url of urls) referenced.add(url)
    }
    return referenced
}

// Skip files touched within this window — they may be uploaded-but-not-yet-saved
// (e.g. a cover picked in a dialog the user hasn't submitted yet).
const GRACE_MS = 60 * 60 * 1000 // 1 hour

// How long a swept orphan stays recoverable in the trash folder.
const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

/** Run one mark-and-sweep pass and log what it did. Never throws. */
export async function runImageGcSweep(trigger: 'startup' | 'periodic' | 'after-delete'): Promise<void> {
    try {
        const referenced = await collectReferencedImageUrls()
        const result = await sweepUploadsDir({
            uploadsDir: UPLOADS_DIR,
            referenced,
            graceMs: GRACE_MS,
            trashRetentionMs: TRASH_RETENTION_MS,
        })
        if (result.blocked) {
            console.warn(
                `[image-gc] ${trigger} sweep refused: the database (DATABASE_URL=${process.env.DATABASE_URL}) ` +
                    `references none of the ${result.scanned} file(s) in ${UPLOADS_DIR}, nor any in its ${UPLOADS_TRASH_DIRNAME}/ folder. ` +
                    'Nothing was moved or deleted. Either the server is connected to a different database than the ' +
                    'one these uploads belong to, or no image is in use any more; in the second case, delete the files by hand.',
            )
            return
        }
        if (result.trashed + result.restored + result.purged > 0) {
            console.log(
                `[image-gc] ${trigger} sweep: moved ${result.trashed} orphan image(s) to ${UPLOADS_TRASH_DIRNAME}/, ` +
                    `restored ${result.restored} from it, purged ${result.purged} ` +
                    `(scanned ${result.scanned}, referenced ${referenced.size})`,
            )
        }
    } catch (error) {
        console.error(`[image-gc] ${trigger} sweep failed:`, error)
    }
}

// Debounce window for delete-triggered sweeps: lets a burst of deletions
// (multi-select, cascade) coalesce into one pass.
const SCHEDULED_SWEEP_DELAY_MS = 10 * 1000
let scheduledSweepTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Fire-and-forget sweep after an operation that drops image references
 * (deleting an agent session or messages). The periodic/startup sweep
 * remains the correctness backstop; this just makes reclamation prompt.
 */
export function scheduleImageGcSweep() {
    if (scheduledSweepTimer) return
    scheduledSweepTimer = setTimeout(() => {
        scheduledSweepTimer = null
        void runImageGcSweep('after-delete')
    }, SCHEDULED_SWEEP_DELAY_MS)
}
