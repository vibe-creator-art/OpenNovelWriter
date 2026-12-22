import 'server-only'

import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'
import {
    STARLIGHT_PROFILE_INPUT_IDS,
    type StarlightFeatureProfile,
    type StarlightProfileSnapshot,
} from '@/plugins/starlight-preset/constants'

const MAX_CUSTOM_PROFILES = 30
const MAX_PROFILE_NAME_LENGTH = 24

function safeUserFileName(userId: string) {
    const cleaned = userId.replace(/[^a-zA-Z0-9_-]/g, '_')
    return `${cleaned || 'user'}.json`
}

function getUserProfilesFile(userId: string) {
    return path.join(getOpenNovelWriterDataDir(), 'plugins', 'starlight-preset', 'profiles', safeUserFileName(userId))
}

function sanitizeSnapshot(raw: unknown): StarlightProfileSnapshot {
    const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const snapshot = {} as StarlightProfileSnapshot
    for (const id of STARLIGHT_PROFILE_INPUT_IDS) {
        const list = Array.isArray(obj[id]) ? obj[id] : []
        const seen = new Set<string>()
        snapshot[id] = list
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim())
            .filter((item) => {
                if (seen.has(item)) return false
                seen.add(item)
                return true
            })
    }
    return snapshot
}

export async function readCustomProfiles(userId: string): Promise<StarlightFeatureProfile[]> {
    const file = getUserProfilesFile(userId)
    let raw: string
    try {
        raw = await fs.readFile(file, 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
        throw error
    }

    try {
        const parsed = JSON.parse(raw) as { profiles?: unknown }
        if (!Array.isArray(parsed?.profiles)) return []
        const seenIds = new Set<string>()
        const result: StarlightFeatureProfile[] = []
        for (const item of parsed.profiles) {
            if (!item || typeof item !== 'object') continue
            const record = item as Record<string, unknown>
            const id = typeof record.id === 'string' ? record.id.trim() : ''
            const label = typeof record.label === 'string' ? record.label.trim().slice(0, MAX_PROFILE_NAME_LENGTH) : ''
            if (!id || !label || seenIds.has(id)) continue
            seenIds.add(id)
            result.push({
                id,
                label,
                builtin: false,
                snapshot: sanitizeSnapshot(record.snapshot),
            })
            if (result.length >= MAX_CUSTOM_PROFILES) break
        }
        return result
    } catch {
        return []
    }
}

async function writeCustomProfiles(userId: string, profiles: StarlightFeatureProfile[]): Promise<void> {
    const file = getUserProfilesFile(userId)
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(temp, `${JSON.stringify({ schemaVersion: 1, profiles }, null, 2)}\n`, 'utf8')
    await fs.rename(temp, file)
}

export async function saveCustomProfile(
    userId: string,
    input: { id?: string; label: string; snapshot: unknown }
): Promise<{ ok: true; profiles: StarlightFeatureProfile[]; saved: StarlightFeatureProfile } | { ok: false; detail: string }> {
    const label = input.label.trim().slice(0, MAX_PROFILE_NAME_LENGTH)
    if (!label) return { ok: false, detail: 'Profile name is required.' }

    const existing = await readCustomProfiles(userId)
    const snapshot = sanitizeSnapshot(input.snapshot)
    const matchById = input.id ? existing.find((item) => item.id === input.id) : null
    const matchByName = existing.find((item) => item.label.toLowerCase() === label.toLowerCase())
    const target = matchById ?? matchByName ?? null

    if (target) {
        const updated: StarlightFeatureProfile = { ...target, label, snapshot, builtin: false }
        const next = existing.map((item) => (item.id === target.id ? updated : item))
        await writeCustomProfiles(userId, next)
        return { ok: true, profiles: next, saved: updated }
    }

    if (existing.length >= MAX_CUSTOM_PROFILES) {
        return { ok: false, detail: `At most ${MAX_CUSTOM_PROFILES} custom profiles are allowed.` }
    }

    const created: StarlightFeatureProfile = {
        id: `custom_${crypto.randomBytes(6).toString('hex')}`,
        label,
        builtin: false,
        snapshot,
    }
    const next = [...existing, created]
    await writeCustomProfiles(userId, next)
    return { ok: true, profiles: next, saved: created }
}

export async function deleteCustomProfile(userId: string, id: string): Promise<StarlightFeatureProfile[]> {
    const existing = await readCustomProfiles(userId)
    const next = existing.filter((item) => item.id !== id)
    if (next.length !== existing.length) {
        await writeCustomProfiles(userId, next)
    }
    return next
}
