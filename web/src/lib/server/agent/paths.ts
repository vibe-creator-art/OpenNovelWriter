import fs from 'node:fs/promises'
import path from 'node:path'

import { getOpenNovelWriterDataDir } from '@/lib/server/data-dir'

/** DATA/agent: Pi state and credentials, kept outside every session workspace. */
export function getAgentDataRoot() {
    return path.join(getOpenNovelWriterDataDir(), 'agent')
}

/** PI_CODING_AGENT_DIR. Holds bin/rg and, later, pi-web-access config and caches. */
export function getAgentPiDir() {
    return path.join(getAgentDataRoot(), 'pi')
}

/** One Pi credential file per user; each connection is a provider id inside it. */
export function getAgentUserAuthPath(ownerId: string) {
    return path.join(getAgentDataRoot(), 'users', ownerId, 'auth.json')
}

/** Pi session file directory (model context) for one ONW session. */
export function getAgentSessionStateDir(ownerId: string, sessionId: string) {
    return path.join(getAgentDataRoot(), 'state', ownerId, sessionId)
}

export async function deleteAgentSessionState(ownerId: string, sessionId: string) {
    await fs.rm(getAgentSessionStateDir(ownerId, sessionId), { recursive: true, force: true })
}
