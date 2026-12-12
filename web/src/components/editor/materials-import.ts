import { create } from 'zustand'
import { ApiError, materialApi } from '@/lib/api'
import {
    MATERIAL_MAX_BYTES,
    materialFormatFromFileName,
    type MaterialFormat,
    type MaterialImportErrorCode,
    type MaterialListItem,
} from '@/lib/materials'
import { decodeTextFile } from '@/lib/text-file-decoding'

// Files picked or dropped on the materials tab are imported one after another. The queue lives
// outside the tab so an import goes on when the author switches tabs and its outcome is still
// there when they come back.

/** Why a file was not imported. Each has its own message under `infoPanel.materials.import`. */
export type MaterialImportFailure = 'unsupported' | 'tooLarge' | 'unreadable' | 'empty' | 'network' | 'failed'

export type MaterialImportStage = 'waiting' | 'reading' | 'uploading' | 'failed'

export interface MaterialImportItem {
    id: string
    novelId: string
    fileName: string
    stage: MaterialImportStage
    /** How much of the upload has been sent, 0 to 1. */
    progress: number
    failure: MaterialImportFailure | null
}

export const MATERIAL_MAX_MEGABYTES = Math.round(MATERIAL_MAX_BYTES / (1024 * 1024))

/** Failures that may go away by trying again; the others need a different file. */
export function canRetryMaterialImport(failure: MaterialImportFailure | null) {
    return failure === 'network' || failure === 'failed'
}

const SERVER_FAILURES: Record<MaterialImportErrorCode, MaterialImportFailure> = {
    too_large: 'tooLarge',
    empty: 'empty',
    invalid: 'unreadable',
}

function importFailureOf(error: unknown): MaterialImportFailure {
    if (!(error instanceof ApiError)) return 'failed'
    // The upload's own refusals: the connection broke or the upload was stopped.
    if (error.status === 0) return 'network'
    const code = (error.data as { code?: unknown } | undefined)?.code
    if (typeof code === 'string' && code in SERVER_FAILURES) return SERVER_FAILURES[code as MaterialImportErrorCode]
    // A proxy in front of the server can refuse a large body before the server sees it.
    if (error.status === 413) return 'tooLarge'
    return 'failed'
}

type ReadResult =
    | { ok: true; name: string; format: MaterialFormat; text: string }
    | { ok: false; failure: MaterialImportFailure }

async function readMaterialFile(file: File): Promise<ReadResult> {
    const format = materialFormatFromFileName(file.name)
    if (!format) return { ok: false, failure: 'unsupported' }
    // Decoding can at most halve a file (ASCII in UTF-16), so one this big cannot fit and is not read.
    if (file.size > 2 * MATERIAL_MAX_BYTES) return { ok: false, failure: 'tooLarge' }

    let bytes: Uint8Array
    try {
        bytes = new Uint8Array(await file.arrayBuffer())
    } catch (error) {
        console.error('Failed to read material file:', error)
        return { ok: false, failure: 'failed' }
    }
    const decoded = decodeTextFile(bytes)
    if (!decoded) return { ok: false, failure: 'unreadable' }
    if (!decoded.text.trim()) return { ok: false, failure: 'empty' }
    if (new Blob([decoded.text]).size > MATERIAL_MAX_BYTES) return { ok: false, failure: 'tooLarge' }

    const name = file.name.replace(/\.[^./\\]+$/, '').trim() || file.name
    return { ok: true, name, format, text: decoded.text }
}

interface MaterialImportState {
    items: MaterialImportItem[]
}

export const useMaterialImportStore = create<MaterialImportState>(() => ({ items: [] }))

// Kept out of the store: a File is not state anyone renders. Dropped once nothing can retry it.
const files = new Map<string, File>()
const importedListeners = new Set<(material: MaterialListItem, novelId: string) => void>()
let nextId = 0
let draining = false

function getItem(id: string) {
    return useMaterialImportStore.getState().items.find((item) => item.id === id)
}

function patchItem(id: string, changes: Partial<MaterialImportItem>) {
    useMaterialImportStore.setState((state) => ({
        items: state.items.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    }))
}

function removeItem(id: string) {
    files.delete(id)
    useMaterialImportStore.setState((state) => ({ items: state.items.filter((item) => item.id !== id) }))
}

function failItem(id: string, failure: MaterialImportFailure) {
    if (!canRetryMaterialImport(failure)) files.delete(id)
    patchItem(id, { stage: 'failed', failure })
}

async function importOne(item: MaterialImportItem) {
    const file = files.get(item.id)
    if (!file) {
        removeItem(item.id)
        return
    }
    patchItem(item.id, { stage: 'reading', progress: 0, failure: null })
    const read = await readMaterialFile(file)
    if (!read.ok) {
        failItem(item.id, read.failure)
        return
    }

    patchItem(item.id, { stage: 'uploading' })
    try {
        const material = await materialApi.import(
            item.novelId,
            { name: read.name, format: read.format, text: read.text },
            (fraction) => {
                // Progress events come many times a second; the row shows whole percents.
                const progress = Math.min(1, Math.floor(fraction * 100) / 100)
                if (getItem(item.id)?.progress !== progress) patchItem(item.id, { progress })
            }
        )
        // The list adds the material before the row goes, so it never seems to vanish.
        for (const listener of importedListeners) listener(material, item.novelId)
        removeItem(item.id)
    } catch (error) {
        console.error('Failed to import material:', error)
        failItem(item.id, importFailureOf(error))
    }
}

async function drain() {
    if (draining) return
    draining = true
    try {
        for (;;) {
            const next = useMaterialImportStore.getState().items.find((item) => item.stage === 'waiting')
            if (!next) break
            try {
                await importOne(next)
            } catch (error) {
                // Something no step expected, such as running out of memory on a huge file: that
                // file fails and the queue goes on.
                console.error('Failed to import material:', error)
                failItem(next.id, 'failed')
            }
        }
    } finally {
        draining = false
    }
}

export function enqueueMaterialImports(novelId: string, picked: File[]) {
    if (picked.length === 0) return
    const added = picked.map((file): MaterialImportItem => {
        const id = `material-import-${++nextId}`
        files.set(id, file)
        return { id, novelId, fileName: file.name, stage: 'waiting', progress: 0, failure: null }
    })
    useMaterialImportStore.setState((state) => ({ items: [...state.items, ...added] }))
    void drain()
}

/** Takes a failed file off the list, or one still waiting its turn. */
export function dismissMaterialImport(id: string) {
    const item = getItem(id)
    if (item && (item.stage === 'failed' || item.stage === 'waiting')) removeItem(id)
}

export function retryMaterialImport(id: string) {
    const item = getItem(id)
    if (!item || item.stage !== 'failed' || !files.has(id)) return
    patchItem(id, { stage: 'waiting', progress: 0, failure: null })
    void drain()
}

/** Calls `listener` with each material an import creates. Returns the function that stops it. */
export function onMaterialImported(listener: (material: MaterialListItem, novelId: string) => void) {
    importedListeners.add(listener)
    return () => {
        importedListeners.delete(listener)
    }
}
