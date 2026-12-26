import type { ToolDefinition } from '@earendil-works/pi-coding-agent'

import type { OptionalBuiltinSkill } from '@/lib/skills'

import { defineOnwTool, type OnwToolContext, type OnwToolScope, type OnwToolSpec } from './context'
import { createContinuationTools } from './continuation'
import { createLibraryTools } from './library'
import { createManuscriptTools } from './manuscript'
import { createMediaTools } from './media'
import { createOutlineTools } from './outline'
import { createRetrievalTools } from './retrieval'
import { createSnippetTools } from './snippets'
import { createStoryStateTools } from './story-state'
import { createStoryStateQueryTool } from './story-state-query'
import { createTermTools } from './terms'
import { createWritingContextTool } from './writing-context'

export type { OnwToolContext } from './context'
export { applyUserInputSetting, createInteractionTools, isNovelUserInputEnabled } from './interaction'

/** Every ONW tool's spec. Tests and external workspaces read these; sessions use createOnwTools. */
export function createOnwToolSpecs(context: OnwToolScope): OnwToolSpec[] {
    return [
        createWritingContextTool(context),
        ...createRetrievalTools(context),
        ...createManuscriptTools(context),
        ...createOutlineTools(context),
        ...createSnippetTools(context),
        ...createTermTools(context),
        createStoryStateQueryTool(context),
        ...createStoryStateTools(context),
        ...createContinuationTools(context),
        ...createLibraryTools(context),
        ...createMediaTools(context),
    ]
}

/**
 * The ONW tools for one session. Most are deferred and loaded through tool_search. The tools of
 * an optional skill are left out while that skill is off, so no search brings them in.
 */
export function createOnwTools(context: OnwToolContext, optionalSkills: readonly OptionalBuiltinSkill[]): ToolDefinition[] {
    return createOnwToolSpecs(context)
        .filter((spec) => !spec.optionalSkill || optionalSkills.includes(spec.optionalSkill))
        .map((spec) => defineOnwTool(context, spec))
}
