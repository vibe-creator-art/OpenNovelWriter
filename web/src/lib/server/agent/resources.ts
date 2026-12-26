import fs from 'node:fs/promises'
import path from 'node:path'

import { isOptionalBuiltinSkill, isSkillAvailableInSession, type OptionalBuiltinSkill } from '@/lib/skills'
import { getUserAgentsRoot, listAgents } from '@/lib/server/agent-storage'
import type { AgentSkillReference } from '@/lib/server/agent-session-skills'
import { getUserSkillsRoot, listSkills } from '@/lib/server/skill-storage'

const CORE_DIR = path.join('src', 'lib', 'server', 'agent-core')
const AGENTS_FILE_NAME = 'AGENTS.md'

let coreRoot: Promise<string> | undefined

/** Built-in ONW instructions and skills shipped with the code. */
export function resolveCoreAgentRoot() {
    coreRoot ??= (async () => {
        const candidates = [path.join(process.cwd(), CORE_DIR), path.join(process.cwd(), 'web', CORE_DIR)]
        for (const candidate of candidates) {
            try {
                await fs.access(path.join(candidate, AGENTS_FILE_NAME))
                return candidate
            } catch {
                // Try the next candidate.
            }
        }
        throw new Error(`Built-in agent resources not found under ${candidates.join(' or ')}.`)
    })().catch((error: unknown) => {
        coreRoot = undefined
        throw error
    })
    return coreRoot
}

/**
 * Context files for the system prompt: the fixed ONW instructions, then the user's enabled Agent.
 * Nothing is written into the session workspace.
 */
export async function loadAgentContextFiles(ownerId: string) {
    const root = await resolveCoreAgentRoot()
    const corePath = path.join(root, AGENTS_FILE_NAME)
    const files = [{ path: corePath, content: await fs.readFile(corePath, 'utf8') }]
    const enabledAgent = await loadEnabledAgent(ownerId)
    if (enabledAgent) files.push(enabledAgent)
    return files
}

/** The Agent the user has turned on, or null when there is none or it says nothing. */
export async function loadEnabledAgent(ownerId: string) {
    const agent = (await listAgents(ownerId)).find((candidate) => candidate.enabled)
    if (!agent) return null
    const agentPath = path.join(getUserAgentsRoot(ownerId), agent.id, AGENTS_FILE_NAME)
    const content = await fs.readFile(agentPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return ''
        throw error
    })
    return content.trim() ? { path: agentPath, content } : null
}

/**
 * Skill directories for one session: the built-in skills, less the optional ones the user has not turned
 * on, then the user's skills enabled for the session's category.
 *
 * All built-in skills sit in one folder, so every location the agent is given reads alike. Models copy
 * the pattern of the entries before: an optional skill kept in a folder of its own was read at the
 * always-on folder's path, which does not exist.
 */
export async function getAgentSkillPaths(ownerId: string, sessionCategory: string, optionalSkills: readonly OptionalBuiltinSkill[]) {
    const [root, skills] = await Promise.all([resolveCoreAgentRoot(), listSkills(ownerId)])
    const builtinRoot = path.join(root, 'skills')
    const enabledOptional = new Set<string>(optionalSkills)
    const builtins = (await fs.readdir(builtinRoot, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && (!isOptionalBuiltinSkill(entry.name) || enabledOptional.has(entry.name)))
        .map((entry) => entry.name)
        .sort()
    return [
        ...builtins.map((name) => path.join(builtinRoot, name)),
        ...skills
            .filter((skill) => isSkillAvailableInSession(skill, sessionCategory))
            .map((skill) => path.join(getUserSkillsRoot(ownerId), skill.id)),
    ]
}

/**
 * Put explicitly referenced skills into the message, in the same block format Pi uses for
 * `/skill:<name>`. ONW expands them itself because a message can reference several skills
 * anywhere in the text, while Pi only expands one command at the very start.
 */
export async function expandAgentSkillReferences(content: string, refs: AgentSkillReference[]) {
    if (refs.length === 0) return content
    const names = new Map(refs.map((ref) => [ref.id, ref.name]))
    const text = content.replace(/\[[^\]]+\]\(skill:([^)]+)\)/g, (match, id: string) => {
        const name = names.get(id)
        return name ? `/skill:${name}` : match
    })
    const blocks = await Promise.all(refs.map(async (ref) => {
        const body = stripFrontmatter(await fs.readFile(ref.path, 'utf8')).trim()
        return `<skill name="${ref.name}" location="${ref.path}">\nReferences are relative to ${path.dirname(ref.path)}.\n\n${body}\n</skill>`
    }))
    return `${blocks.join('\n\n')}\n\n${text}`
}

function stripFrontmatter(content: string) {
    const normalized = content.replace(/^﻿/, '')
    if (!normalized.startsWith('---')) return normalized
    const end = normalized.search(/\r?\n---\s*(?:\r?\n|$)/)
    if (end < 0) return normalized
    return normalized.slice(end).replace(/^\r?\n---\s*(?:\r?\n|$)/, '')
}
