import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'

import type { Api, Model, ModelThinkingLevel } from '@earendil-works/pi-ai'
import {
    createAgentSession,
    createBashToolDefinition,
    createFindToolDefinition,
    createPowerShellToolDefinition,
    DefaultResourceLoader,
    SessionManager,
    SettingsManager,
    type AgentSession,
    type FindOperations,
    type ModelRuntime,
    type ToolDefinition,
} from '@earendil-works/pi-coding-agent'

import { DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS, DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS } from '@/lib/agent-models'
import { createNovelCompactionExtension } from '@/lib/server/agent/compaction'
import { ensureAgentEnvironment, getRipgrepPath } from '@/lib/server/agent/environment'
import { getEnabledOptionalSkills } from '@/lib/server/agent/optional-skills'
import { getAgentPiDir, getAgentSessionStateDir } from '@/lib/server/agent/paths'
import { getAgentSkillPaths, loadAgentContextFiles } from '@/lib/server/agent/resources'
import { ONW_SYSTEM_PROMPT, contextFileLabel } from '@/lib/server/agent/system-prompt'
import { createOnwToolLoaderExtension } from '@/lib/server/agent/tool-loader'
import { createInteractionTools, createOnwTools } from '@/lib/server/agent/tools'
import { createUsageDaysExtension } from '@/lib/server/agent/usage-days'
import { createWebAccessExtension } from '@/lib/server/agent/web-access'
import { createShellSpawnHook, createWorkspaceGuardExtension } from '@/lib/server/agent/workspace-guard'
import { ensureAgentSessionWorkspace } from '@/lib/server/agent-session-workspace'
import { loadImageToolConfig } from '@/lib/server/gpt-image'
import type { ImageToolConfig } from '@/lib/server/image-models'
import { getNovelWorkspacePath } from '@/lib/server/novel-workspace'
import type { OptionalBuiltinSkill } from '@/lib/skills'

export type AgentSessionResources = {
    contextFiles: Array<{ path: string; content: string }>
    skillPaths: string[]
    /** The optional built-in skills the author has on; their tools are registered with them. */
    optionalSkills: OptionalBuiltinSkill[]
    imageTools: ImageToolConfig
    fingerprint: string
}

/** What a session's system prompt is built from; a changed fingerprint means the session must be rebuilt. */
export async function loadAgentSessionResources(ownerId: string, category: string): Promise<AgentSessionResources> {
    const optionalSkills = await getEnabledOptionalSkills(ownerId)
    const [contextFiles, skillPaths, imageTools] = await Promise.all([
        loadAgentContextFiles(ownerId),
        getAgentSkillPaths(ownerId, category, optionalSkills),
        loadImageToolConfig(ownerId),
    ])
    const hash = createHash('sha256')
    for (const file of contextFiles) hash.update(file.path).update('\0').update(file.content).update('\0')
    for (const skillPath of skillPaths) hash.update(skillPath).update('\0').update(await skillTreeVersion(skillPath)).update('\0')
    hash.update(JSON.stringify(imageTools))
    return { contextFiles, skillPaths, optionalSkills, imageTools, fingerprint: hash.digest('hex') }
}

/** Modification times of the SKILL.md files under a skill path, so edited descriptions rebuild the prompt. */
async function skillTreeVersion(skillPath: string) {
    const direct = await fs.stat(path.join(skillPath, 'SKILL.md')).catch(() => null)
    if (direct) return String(direct.mtimeMs)
    const entries = await fs.readdir(skillPath, { withFileTypes: true }).catch(() => [])
    const times = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
        const stat = await fs.stat(path.join(skillPath, entry.name, 'SKILL.md')).catch(() => null)
        return `${entry.name}:${stat?.mtimeMs ?? 0}`
    }))
    return times.sort().join(',')
}

/**
 * Point the session's compaction at the model it runs on next: the model's own token settings
 * (plan §5.4.1). Applied before every run, since the model can change mid-session. Automatic
 * compaction itself is always on (Pi's default).
 */
export function applyAgentCompactionSettings(
    session: AgentSession,
    model: Pick<Model<Api>, 'provider' | 'id'>,
    settings: { reserveTokens: number | null; keepRecentTokens: number | null },
) {
    session.settingsManager.applyOverrides({
        compaction: {
            modelOverrides: {
                [`${model.provider}/${model.id}`]: {
                    reserveTokens: settings.reserveTokens ?? DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS,
                    keepRecentTokens: settings.keepRecentTokens ?? DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS,
                },
            },
        },
    })
}

/**
 * Build the Pi session for one ONW session. Its model context lives in
 * DATA/agent/state/<owner>/<sessionId>/, so a released session resumes from disk.
 * All resources come from ONW; nothing is discovered from the workspace (plan §3.3).
 */
export async function createOnwAgentSession(input: {
    ownerId: string
    novelId: string
    sessionId: string
    runtime: ModelRuntime
    model: Model<Api>
    thinkingLevel: ModelThinkingLevel
    resources: AgentSessionResources
}): Promise<AgentSession> {
    await ensureAgentEnvironment()
    const cwd = await ensureAgentSessionWorkspace({
        ownerId: input.ownerId,
        novelId: input.novelId,
        sessionId: input.sessionId,
    })
    const sessionDir = getAgentSessionStateDir(input.ownerId, input.sessionId)
    await fs.mkdir(sessionDir, { recursive: true })
    const agentDir = getAgentPiDir()

    const settingsManager = SettingsManager.inMemory({
        defaultTools: process.platform === 'win32'
            ? ['-bash', '+powershell', '+grep', '+ls']
            : ['+grep', '+ls'],
        // Idle warming re-sends requests while the user is away: hidden cost and quota use.
        cacheWarming: 'off',
        compaction: {
            reserveTokens: DEFAULT_AGENT_COMPACTION_RESERVE_TOKENS,
            keepRecentTokens: DEFAULT_AGENT_COMPACTION_KEEP_RECENT_TOKENS,
        },
        defaultProjectTrust: 'never',
    }, { projectTrusted: false })

    let created: AgentSession | null = null
    const resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        additionalSkillPaths: input.resources.skillPaths,
        extensionFactories: [
            // Refuses file tool calls and shell commands that leave the workspace (workspace-guard.ts).
            createWorkspaceGuardExtension({
                workspace: cwd,
                novelRoot: getNovelWorkspacePath(input.ownerId, input.novelId),
                skillRoots: input.resources.skillPaths,
            }),
            createOnwToolLoaderExtension(),
            createUsageDaysExtension(input.novelId),
            createNovelCompactionExtension(input.runtime),
            // Asks whether a run is going before the extension may start one (web-access.ts).
            await createWebAccessExtension(() => created?.isStreaming ?? false),
        ],
        // The model sees each file under a label, not under its path on the server.
        agentsFilesOverride: () => ({
            agentsFiles: input.resources.contextFiles.map((file, index) => ({ path: contextFileLabel(index), content: file.content })),
        }),
        // ONW's own opening in place of Pi's coding-assistant prompt; SYSTEM.md / APPEND_SYSTEM.md files are ignored.
        systemPromptOverride: () => ONW_SYSTEM_PROMPT,
        appendSystemPromptOverride: () => [],
    })
    await resourceLoader.reload()

    const toolContext = { ownerId: input.ownerId, novelId: input.novelId, sessionId: input.sessionId, cwd, imageTools: input.resources.imageTools }
    // Pi's shell tool, run without the server's environment variables (workspace-guard.ts). It takes
    // the place of the built-in one of the same name.
    const shellOptions = { spawnHook: createShellSpawnHook(cwd), exposeSessionEnvironment: false }
    const shellTool = process.platform === 'win32'
        ? createPowerShellToolDefinition(cwd, shellOptions)
        : createBashToolDefinition(cwd, shellOptions)
    const { session } = await createAgentSession({
        cwd,
        agentDir,
        modelRuntime: input.runtime,
        model: input.model,
        thinkingLevel: input.thinkingLevel,
        resourceLoader,
        settingsManager,
        customTools: [
            shellTool as unknown as ToolDefinition,
            createFindToolDefinition(cwd, { operations: ripgrepFindOperations }) as unknown as ToolDefinition,
            ...createOnwTools(toolContext, input.resources.optionalSkills),
            ...createInteractionTools(toolContext),
        ],
        sessionManager: SessionManager.continueRecent(cwd, sessionDir),
    })
    created = session
    await session.bindExtensions({})
    return session
}

/**
 * Pi's find tool runs fd, which is not installed with ONW. List files with the bundled rg instead
 * (plan §3.6). --follow so the novel/ symlink projection is included.
 */
const ripgrepFindOperations: FindOperations = {
    exists: (absolutePath) => fs.access(absolutePath).then(() => true, () => false),
    glob: (pattern, cwd, options) => new Promise<string[]>((resolve, reject) => {
        const args = ['--no-config', '--files', '--follow', '--glob', pattern]
        for (const ignore of options.ignore) args.push('--glob', `!${ignore}`)
        args.push('.')
        const child = spawn(getRipgrepPath(), args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
        const results: string[] = []
        let stderr = ''
        const lines = createInterface({ input: child.stdout })
        lines.on('line', (line) => {
            if (results.length >= options.limit) return
            results.push(path.resolve(cwd, line))
            if (results.length >= options.limit) child.kill()
        })
        child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString()
        })
        child.on('error', reject)
        child.on('close', (code) => {
            // rg exits 1 when nothing matched; a kill after reaching the limit is fine too.
            if (code === 0 || code === 1 || results.length >= options.limit) resolve(results)
            else reject(new Error(stderr.trim() || `rg exited with code ${code}`))
        })
    }),
}

/** Close a session the way Pi's own runtime does, so extensions see session_shutdown. */
export async function closeOnwAgentSession(session: AgentSession, reason: 'quit' | 'reload' = 'quit') {
    try {
        await session.abort()
    } catch {
        // Already idle or failed; continue shutting down.
    }
    try {
        await session.extensionRunner.emit({ type: 'session_shutdown', reason })
    } catch (error) {
        console.error('Agent session shutdown hook failed:', error)
    }
    session.dispose()
}
