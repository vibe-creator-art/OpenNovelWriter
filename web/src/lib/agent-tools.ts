/**
 * ONW agent tools that change novel data. When one completes, the editor reloads the novel.
 * server/agent/tools/tools.test.cjs checks this set against the server tool definitions.
 */
export const ONW_WRITE_TOOL_NAMES: ReadonlySet<string> = new Set([
    'update_novel_title',
    'update_act_title',
    'update_chapter_title',
    'update_chapter_summary',
    'update_act_summary',
    'edit_chapter_content',
    'create_act',
    'create_chapter',
    'delete_act',
    'delete_chapter',
    'create_outline',
    'edit_outline',
    'delete_outline',
    'create_snippet',
    'edit_snippet',
    'delete_snippet',
    'create_term',
    'edit_term',
    'delete_term',
    'upload_term_gallery_image',
    'create_story_moment',
    'edit_story_moment',
    'delete_story_moment',
    'upsert_story_entity',
    'merge_story_entities',
    'delete_story_entity',
    'sync_chapter_story_episode',
    'assert_story_facts',
    'retract_story_episode',
    'edit_story_facts',
    'delete_story_facts',
    'set_continuation_draft',
])

/** Tool name from an agent tool event title such as `edit_term` or `bash: ls -la`. */
export function agentToolNameFromTitle(title: string) {
    const colon = title.indexOf(':')
    return (colon < 0 ? title : title.slice(0, colon)).trim()
}
