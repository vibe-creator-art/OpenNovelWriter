import type { ManuscriptEditToolResult } from '@/lib/agent-manuscript-edit'

export type AgentWorkStatus = 'running' | 'completed' | 'failed'

export type AgentWorkMetadata = {
    workStatus?: AgentWorkStatus
    toolInput?: string
    detailVersion?: string
    manuscriptEdit?: ManuscriptEditToolResult
}

export function getWorkEventTitle(content: string) {
    const separator = content.indexOf('\n\n')
    return separator < 0 ? content : content.slice(0, separator)
}

export function getWorkEventBody(content: string) {
    const separator = content.indexOf('\n\n')
    return separator < 0 ? '' : content.slice(separator + 2)
}

/** Decode tool-result text envelopes only when their details are opened. */
export function formatWorkEventOutput(value: string, depth = 0): string {
    if (depth >= 4 || value.length > 128_000) return value
    try {
        const parsed: unknown = JSON.parse(value)
        if (typeof parsed === 'string') return formatWorkEventOutput(parsed, depth + 1)
        if (parsed && typeof parsed === 'object' && 'content' in parsed && Array.isArray(parsed.content)) {
            return parsed.content.map((block: unknown) => {
                if (block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string') {
                    return formatWorkEventOutput(block.text, depth + 1)
                }
                return JSON.stringify(block, null, 2)
            }).join('\n\n')
        }
        return JSON.stringify(parsed, null, 2)
    } catch {
        return value
    }
}

export type AgentToolKind =
    | 'read' | 'browse' | 'search' | 'shell' | 'file' | 'web' | 'ask'
    | 'manuscript' | 'outline' | 'snippet' | 'term' | 'story' | 'library' | 'image' | 'pet' | 'model' | 'remove'

/**
 * The tools Agent can call and what kind of work each is. The panel names a call by its tool
 * (`editor.agent.tools.<name>`) and draws the kind's icon; a tool that is not listed here is
 * shown by its raw title.
 */
export const AGENT_TOOL_KINDS = {
    read: 'read',
    ls: 'browse',
    find: 'browse',
    grep: 'search',
    tool_search: 'search',
    bash: 'shell',
    powershell: 'shell',
    edit: 'file',
    write: 'file',
    web_search: 'web',
    fetch_content: 'web',
    get_search_content: 'web',
    source_check: 'web',
    request_user_input: 'ask',
    get_writing_context: 'read',
    search_content: 'search',
    retrieve_story_context: 'search',
    create_act: 'manuscript',
    create_chapter: 'manuscript',
    edit_chapter_content: 'manuscript',
    update_act_summary: 'manuscript',
    update_act_title: 'manuscript',
    update_chapter_title: 'manuscript',
    update_novel_title: 'manuscript',
    update_chapter_summary: 'manuscript',
    compose_chapter_continuation: 'manuscript',
    get_continuation_draft: 'manuscript',
    set_continuation_draft: 'manuscript',
    delete_act: 'remove',
    delete_chapter: 'remove',
    create_outline: 'outline',
    edit_outline: 'outline',
    delete_outline: 'remove',
    create_snippet: 'snippet',
    edit_snippet: 'snippet',
    delete_snippet: 'remove',
    create_term: 'term',
    edit_term: 'term',
    delete_term: 'remove',
    query_story_state: 'story',
    inspect_story_ledger: 'story',
    assert_story_facts: 'story',
    create_story_moment: 'story',
    edit_story_moment: 'story',
    merge_story_entities: 'story',
    sync_chapter_story_episode: 'story',
    upsert_story_entity: 'story',
    edit_story_facts: 'story',
    delete_story_entity: 'remove',
    delete_story_moment: 'remove',
    delete_story_facts: 'remove',
    retract_story_episode: 'remove',
    apply_prompt_changes: 'library',
    export_prompt: 'library',
    apply_skill_changes: 'library',
    export_skill_library: 'library',
    generate_images: 'image',
    upload_term_gallery_image: 'image',
    install_pet: 'pet',
    run_llm: 'model',
} as const satisfies Record<string, AgentToolKind>

export type AgentToolName = keyof typeof AGENT_TOOL_KINDS

/** A tool call's title is the tool's name, then `: ` and its key argument when it has one. */
export function describeWorkEvent(content: string): { tool: AgentToolName | null; detail: string } {
    const title = getWorkEventTitle(content).replace(/\s+/gu, ' ').trim()
    const separator = title.indexOf(': ')
    const name = separator < 0 ? title : title.slice(0, separator)
    if (!Object.hasOwn(AGENT_TOOL_KINDS, name)) return { tool: null, detail: title }
    return { tool: name as AgentToolName, detail: separator < 0 ? '' : title.slice(separator + 2).trim() }
}
