import fs from 'node:fs/promises'
import path from 'node:path'

import { decryptApiKey, encryptApiKey } from '@/lib/server/ai-credentials'
import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'
import { fetchNaiAccount, type NaiAccount } from '@/plugins/novelai/client'

/**
 * Each author's NovelAI key, encrypted like the keys of AI connections. A plugin may not change the
 * database, so the key is a file in the data folder. It stays on the server; the Agent never sees it.
 */
function keyFile(ownerId: string) {
    return path.join(getOpenNovelWriterDataDir(), 'plugins', 'novelai', `${ownerId}.key`)
}

export async function loadNaiKey(ownerId: string): Promise<string | null> {
    const saved = await fs.readFile(keyFile(ownerId), 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
    })
    return saved && decryptApiKey(saved)
}

/** Save a key once NovelAI accepts it, and return the account behind it. */
export async function saveNaiKey(ownerId: string, apiKey: string): Promise<NaiAccount> {
    const account = await fetchNaiAccount({ apiKey })
    const file = keyFile(ownerId)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, encryptApiKey(apiKey), { mode: 0o600 })
    return account
}

export async function removeNaiKey(ownerId: string) {
    await fs.rm(keyFile(ownerId), { force: true })
}
