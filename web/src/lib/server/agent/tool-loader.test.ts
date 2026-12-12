import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { describeToolLoad, planToolLoad } from './tool-loader'

type Tool = Parameters<typeof planToolLoad>[2][number]

const deferred = (name: string, description: string): Tool => ({ name, description, exposure: 'deferred' })
const TOOLS: Tool[] = [
    { name: 'read', description: 'Read a file.', exposure: 'direct' },
    { name: 'edit_chapter_content', description: 'Edit the prose body of one chapter.', exposure: 'direct' },
    { name: 'tool_search', description: 'Load tools.', exposure: 'model-only' },
    { name: 'hidden_tool', description: 'Delete everything about outlines.', exposure: 'direct' },
    deferred('update_chapter_title', 'Update the title of a chapter.\n\n关键词：章名、章节标题、修改章名'),
    deferred('update_act_title', 'Update the title of an act/volume.\n\n关键词：卷名、卷标题'),
    deferred('update_chapter_summary', 'Update the summary of one or more chapters.\n\n关键词：章节摘要、章节总结、梗概'),
    deferred('create_chapter', 'Add a new chapter to an act.\n\n关键词：新建章节、新增章、插入章节'),
    deferred('create_outline', 'Create the detailed outline for a chapter or act.\n\n关键词：细纲、章纲、卷纲、新建大纲'),
    deferred('edit_outline', 'Replace the detailed outline of a chapter or act.\n\n关键词：细纲、章纲、卷纲、修改大纲'),
    deferred('delete_outline', 'Permanently delete the detailed outline of a chapter or act.\n\n关键词：删除细纲、删除章纲、删除卷纲'),
    deferred('query_story_state', 'Read Story State: entities, facts, moments.\n\n关键词：剧情状态、知识图谱、实体、事实'),
    deferred('run_llm', 'Run another model on a conversation file.\n\n关键词：外部模型、生成'),
]
// What a session starts with: the direct tools that are on, and tool_search itself.
const ACTIVE = ['read', 'edit_chapter_content', 'tool_search']

describe('names', () => {
    test('a query made of tool names loads exactly those tools, whatever the limit', () => {
        const plan = planToolLoad('update_chapter_title create_outline run_llm', 1, TOOLS, ACTIVE)
        assert.deepEqual(plan, { byName: true, load: ['update_chapter_title', 'create_outline', 'run_llm'], alreadyLoaded: [], unavailable: [], alsoMatching: [] })
    })

    test('names may be separated by commas, Chinese punctuation or backticks, in any case, and repeated', () => {
        for (const query of ['create_outline,edit_outline', 'create_outline、edit_outline', '`create_outline` `edit_outline`', 'CREATE_OUTLINE  edit_outline create_outline']) {
            assert.deepEqual(planToolLoad(query, 3, TOOLS, ACTIVE).load, ['create_outline', 'edit_outline'])
        }
    })

    test('a tool that is declared already is reported, not loaded again', () => {
        const plan = planToolLoad('edit_chapter_content update_chapter_summary', 3, TOOLS, [...ACTIVE, 'update_chapter_summary'])
        assert.deepEqual(plan.load, [])
        assert.deepEqual(plan.alreadyLoaded, ['edit_chapter_content', 'update_chapter_summary'])
        assert.equal(describeToolLoad(plan), 'Already available, call them directly: edit_chapter_content, update_chapter_summary.')
    })

    test('a direct tool the session has switched off cannot be loaded by naming it', () => {
        const plan = planToolLoad('hidden_tool create_outline', 3, TOOLS, ACTIVE)
        assert.deepEqual(plan.load, ['create_outline'])
        assert.deepEqual(plan.unavailable, ['hidden_tool'])
    })
})

describe('search', () => {
    test('a described need loads the closest tools and names the rest', () => {
        const plan = planToolLoad('delete outline', 1, TOOLS, ACTIVE)
        assert.equal(plan.byName, false)
        assert.deepEqual(plan.load, ['delete_outline'])
        assert.deepEqual(plan.alsoMatching, ['create_outline', 'edit_outline'])
        assert.equal(describeToolLoad(plan), [
            'Loaded, available from your next call: delete_outline.',
            'Also matching, not loaded: create_outline, edit_outline. Pass the names you need to load them.',
        ].join('\n'))
    })

    test('a name mixed with other words is what gets loaded; the words only name further matches', () => {
        const plan = planToolLoad('run_llm for an outline', 3, TOOLS, ACTIVE)
        assert.deepEqual(plan.load, ['run_llm'])
        assert.deepEqual(plan.alsoMatching, ['create_outline', 'edit_outline', 'delete_outline'])
    })

    test('plural and singular match', () => {
        assert.deepEqual(planToolLoad('summaries of chapters', 1, TOOLS, ACTIVE).load, ['update_chapter_summary'])
    })

    test('Chinese finds tools through their keywords, by phrase or by shared characters', () => {
        assert.deepEqual(planToolLoad('修改章名', 1, TOOLS, ACTIVE).load, ['update_chapter_title'])
        assert.deepEqual(planToolLoad('删除细纲', 1, TOOLS, ACTIVE).load, ['delete_outline'])
        // 「章节的摘要」 is not a keyword as written; the character pairs it shares with one decide.
        assert.deepEqual(planToolLoad('章节的摘要', 1, TOOLS, ACTIVE).load, ['update_chapter_summary'])
    })

    test('a tool that only half matches is named, not loaded, even with room under the limit', () => {
        // 删除细纲 is a keyword of delete_outline; the other outline tools share only 细纲 with it.
        const plan = planToolLoad('删除细纲', 3, TOOLS, ACTIVE)
        assert.deepEqual(plan.load, ['delete_outline'])
        assert.deepEqual(plan.alsoMatching, ['create_outline', 'edit_outline'])
        // Tools that match equally well are all loaded, up to the limit.
        assert.deepEqual(planToolLoad('outline', 3, TOOLS, ACTIVE).load, ['create_outline', 'edit_outline', 'delete_outline'])
        assert.deepEqual(planToolLoad('outline', 2, TOOLS, ACTIVE), { byName: false, load: ['create_outline', 'edit_outline'], alreadyLoaded: [], unavailable: [], alsoMatching: ['delete_outline'] })
    })

    test('a declared tool that fits as well as the ones loaded is named, not loaded again; a switched-off one is left out', () => {
        const plan = planToolLoad('outlines', 10, TOOLS, [...ACTIVE, 'edit_outline'])
        assert.deepEqual(plan.load, ['create_outline', 'delete_outline'])
        assert.deepEqual(plan.alreadyLoaded, ['edit_outline'])
        assert.equal([...plan.load, ...plan.alreadyLoaded, ...plan.alsoMatching].includes('hidden_tool'), false)
    })

    test('when the tools that fit are declared already, they are named and weaker ones are not loaded', () => {
        // The session that found this had the web tools declared from the start, and a search for them loaded manuscript tools.
        const tools: Tool[] = [
            ...TOOLS,
            { name: 'web_search', description: 'Search the web.', exposure: 'direct' },
            { name: 'fetch_content', description: 'Fetch a web page and return its content.', exposure: 'direct' },
            deferred('create_snippet', 'Create a snippet with its content.'),
        ]
        const plan = planToolLoad('web search fetch content', 3, tools, [...ACTIVE, 'web_search', 'fetch_content'])
        assert.deepEqual(plan.load, [])
        assert.equal(describeToolLoad(plan), [
            'Already available, call them directly: fetch_content, web_search.',
            'Also matching, not loaded: create_snippet. Pass the names you need to load them.',
        ].join('\n'))
    })

    test('a declared tool named in the query is reported without crowding out the tools to load', () => {
        const plan = planToolLoad('read chapter title', 3, TOOLS, ACTIVE)
        assert.deepEqual(plan.load, ['update_chapter_title', 'update_act_title', 'update_chapter_summary'])
        assert.deepEqual(plan.alreadyLoaded, ['read'])
        // tool_search never names itself.
        assert.deepEqual(planToolLoad('load', 3, TOOLS, ACTIVE).alreadyLoaded, [])
    })

    test('nothing matching says how to ask again', () => {
        const plan = planToolLoad('quantum entanglement', 3, TOOLS, ACTIVE)
        assert.deepEqual(plan.load, [])
        assert.equal(describeToolLoad(plan), 'No matching tools. Describe the task in other words, or pass exact tool names.')
    })
})
