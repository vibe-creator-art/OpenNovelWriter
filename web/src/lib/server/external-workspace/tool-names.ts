/**
 * The ONW tools an agent outside ONW gets. A tool is offered only when it is named here, so a new one stays closed
 * until someone decides on it and names it here or below (tools.test.cjs fails until then).
 */
export const EXTERNAL_TOOL_NAMES: ReadonlySet<string> = new Set([
    'get_writing_context',
    'retrieve_story_context',
    'query_story_state',
    'search_content',

    'edit_chapter_content',
    'update_novel_title',
    'update_act_title',
    'update_chapter_title',
    'update_act_summary',
    'update_chapter_summary',

    'create_act',
    'create_chapter',
    'delete_act',
    'delete_chapter',

    'create_outline',
    'edit_outline',
    'delete_outline',

    'create_term',
    'edit_term',
    'delete_term',

    'create_snippet',
    'edit_snippet',
    'delete_snippet',

    'inspect_story_ledger',
    'sync_chapter_story_episode',
    'retract_story_episode',
    'assert_story_facts',
    'edit_story_facts',
    'delete_story_facts',
    'upsert_story_entity',
    'merge_story_entities',
    'delete_story_entity',
    'create_story_moment',
    'edit_story_moment',
    'delete_story_moment',
])

/** The ones it does not get, on purpose. A skill that uses one of them does not come along either. */
export const CLOSED_TOOL_NAMES: readonly string[] = [
    // They write through another model, or prepare the input for one.
    'run_llm', 'compose_chapter_continuation', 'export_prompt',
    // They need a session of ONW's own Agent, or the panel it was started from.
    'generate_images', 'upload_term_gallery_image', 'get_continuation_draft', 'set_continuation_draft',
    // They change what all of the author's novels share.
    'apply_prompt_changes', 'export_skill_library', 'apply_skill_changes', 'install_pet',
]
