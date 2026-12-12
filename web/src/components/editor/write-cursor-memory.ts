'use client'

type CursorMemory = {
    version: 2
    cursorPosByChapterId: Record<string, number>
}

const STORAGE_VERSION = 2 as const
const STORAGE_PREFIX = 'onw-write-cursor-memory:'

const memoryCache = new Map<string, CursorMemory>()
const pendingSaveTimers = new Map<string, number>()

function storageKey(novelId: string) {
    return `${STORAGE_PREFIX}${novelId}`
}

function normalizeMemory(raw: unknown): CursorMemory {
    const record = raw && typeof raw === 'object' ? raw as Partial<CursorMemory> : null
    if (record?.version !== STORAGE_VERSION) {
        return { version: STORAGE_VERSION, cursorPosByChapterId: {} }
    }
    return { version: STORAGE_VERSION, cursorPosByChapterId: record.cursorPosByChapterId ?? {} }
}

function loadMemory(novelId: string): CursorMemory {
    if (memoryCache.has(novelId)) return memoryCache.get(novelId)!

    let parsed: unknown = null
    try {
        parsed = JSON.parse(localStorage.getItem(storageKey(novelId)) ?? 'null')
    } catch {
        parsed = null
    }

    const memory = normalizeMemory(parsed)
    memoryCache.set(novelId, memory)
    return memory
}

function saveMemory(novelId: string) {
    const memory = memoryCache.get(novelId)
    if (!memory) return
    try {
        localStorage.setItem(storageKey(novelId), JSON.stringify(memory))
    } catch {
        // Ignore storage write errors (private mode/quota)
    }
}

function scheduleSave(novelId: string) {
    const existing = pendingSaveTimers.get(novelId)
    if (existing) window.clearTimeout(existing)
    const timer = window.setTimeout(() => {
        pendingSaveTimers.delete(novelId)
        saveMemory(novelId)
    }, 600)
    pendingSaveTimers.set(novelId, timer)
}

export function setChapterCursorMemory(params: { novelId: string; chapterId: string; cursorPos: number }) {
    const { novelId, chapterId, cursorPos } = params
    if (!novelId || !chapterId) return
    if (!Number.isFinite(cursorPos)) return

    const memory = loadMemory(novelId)
    memory.cursorPosByChapterId[chapterId] = cursorPos
    scheduleSave(novelId)
}

export function getRememberedCursorPosForChapter(novelId: string, chapterId: string): number | null {
    if (!novelId || !chapterId) return null
    const memory = loadMemory(novelId)
    const pos = memory.cursorPosByChapterId[chapterId]
    return Number.isFinite(pos) ? pos : null
}
