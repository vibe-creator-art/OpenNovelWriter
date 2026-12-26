import fs from 'node:fs/promises'
import path from 'node:path'

import { resolveCoreAgentRoot } from '@/lib/server/agent/resources'
import { pickSkillDirectoryName } from '@/lib/server/skill-document.cjs'
import { getUserSkillsRoot, listSkills, ONW_METADATA_FILE_NAME } from '@/lib/server/skill-storage'

import type { WorkspaceFiles } from './folder'
import { CLOSED_TOOL_NAMES } from './tool-names'

/** The built-in skills for the tools that are open here. The others are for prompts, skills, images and pets. */
export const EXTERNAL_BUILTIN_SKILLS = ['edit-manuscript', 'edit-outlines', 'edit-snippets', 'edit-terms', 'story-state'] as const

/** Claude Code reads the first; ChatGPT, Grok Build and Antigravity the second. */
export const SKILL_FOLDERS = ['.claude/skills', '.agents/skills'] as const

const CLOSED_TOOL = new RegExp(`\\b(?:${CLOSED_TOOL_NAMES.join('|')})\\b`, 'g')

type WorkspaceSkills = {
    files: WorkspaceFiles
    /** The author's own skills that come along, by name. */
    names: string[]
    /** Enabled ones that do not: for the tools they use that are not open here, or, with no tools, because they start from the continuation panel. */
    skipped: Array<{ name: string; tools: string[] }>
}

/**
 * The skills of a workspace, as copies: the built-in ones lie in ONW's own source, where a link would let the agent
 * change them. `takenFolders` are the names of skill folders the author made there.
 */
export async function collectWorkspaceSkills(ownerId: string, takenFolders: readonly string[]): Promise<WorkspaceSkills> {
    const files: WorkspaceFiles = new Map()
    const names: string[] = []
    const skipped: WorkspaceSkills['skipped'] = []
    const taken: string[] = [...EXTERNAL_BUILTIN_SKILLS, ...takenFolders]
    const add = (folder: string, skillFiles: WorkspaceFiles) => {
        for (const root of SKILL_FOLDERS) {
            for (const [name, file] of skillFiles) files.set(`${root}/${folder}/${name}`, file)
        }
    }

    const builtinRoot = path.join(await resolveCoreAgentRoot(), 'skills')
    for (const name of EXTERNAL_BUILTIN_SKILLS) add(name, await readSkillFiles(path.join(builtinRoot, name)))

    for (const skill of (await listSkills(ownerId)).filter((candidate) => candidate.enabled)) {
        if (skill.category === 'chapter_continuation') {
            skipped.push({ name: skill.name, tools: [] })
            continue
        }
        const skillFiles = await readSkillFiles(path.join(getUserSkillsRoot(ownerId), skill.id))
        const tools = new Set([...skillFiles.values()].flatMap((file) => file.content.toString('utf8').match(CLOSED_TOOL) ?? []))
        if (tools.size > 0) {
            skipped.push({ name: skill.name, tools: [...tools].sort() })
            continue
        }
        // ONW names a skill's folder after the skill, and here it has to be: Claude Code shows it when the name has signs such as /.
        const folder = pickSkillDirectoryName(skill.id, null, taken)
        taken.push(folder)
        add(folder, skillFiles)
        names.push(skill.name)
    }
    return { files, names, skipped }
}

/** The files of a skill, without the one ONW keeps its own notes in. */
async function readSkillFiles(root: string) {
    const files: WorkspaceFiles = new Map()
    const read = async (folder: string) => {
        const entries = await fs.readdir(path.join(root, folder), { withFileTypes: true })
        for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
            const name = path.posix.join(folder, entry.name)
            if (entry.isDirectory()) await read(name)
            else if (entry.isFile() && name !== ONW_METADATA_FILE_NAME) {
                const filePath = path.join(root, name)
                files.set(name, { content: await fs.readFile(filePath), mode: (await fs.stat(filePath)).mode & 0o111 ? 0o755 : 0o644 })
            }
        }
    }
    await read('')
    return files
}
