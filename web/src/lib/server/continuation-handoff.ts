import fs from 'fs/promises'
import path from 'path'
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/db'
import { continuationConversationMarkdown, type ContinuationPromptSnapshot } from '@/lib/continuation-prompt'
import { normalizeModelRefs } from '@/lib/model-refs'
import { ensureAgentSessionWorkspace } from '@/lib/server/agent-session-workspace'
import { describeBoundModels } from '@/lib/server/model-runner'
import { loadShortIds } from '@/lib/server/novel-short-ids'

export async function prepareContinuationHandoff(input: { ownerId: string; sessionId: string; novelId: string; panelId: string }) {
    const draft = await prisma.continuationDraft.findFirst({
        where: { panelId: input.panelId, agentSessionId: input.sessionId, novelId: input.novelId, novel: { ownerId: input.ownerId } },
    })
    if (!draft?.promptSnapshotJson) throw new Error('The continuation panel has no prompt snapshot. Open the panel and hand it to Agent again.')
    // The Agent gets the bound models as run_llm TOKENs (`models`), not the raw refs.
    const { modelRefs, ...snapshot } = JSON.parse(draft.promptSnapshotJson) as ContinuationPromptSnapshot
    const models = await describeBoundModels(input.ownerId, normalizeModelRefs(modelRefs))
    const messages = [...snapshot.messages]
    if (draft.content.trim() || draft.planning.trim()) messages.push({ role: 'assistant', content: [draft.planning ? `<Planning>\n${draft.planning}\n</Planning>` : '', `<Content>\n${draft.content}\n</Content>`].filter(Boolean).join('\n\n') })
    const chapterId = (await loadShortIds(input.novelId, ['chapter'])).get(draft.chapterId) ?? draft.chapterId
    const stem = `continuation-${randomUUID()}`
    const fileNames = [`${stem}.md`, `${stem}.json`]
    const workspace = await ensureAgentSessionWorkspace({ ownerId: input.ownerId, novelId: input.novelId, sessionId: input.sessionId })
    const artifacts = path.join(workspace, 'artifacts')
    await fs.mkdir(artifacts, { recursive: true })
    await fs.writeFile(path.join(artifacts, fileNames[0]), continuationConversationMarkdown(messages), { flag: 'wx' })
    await fs.writeFile(path.join(artifacts, fileNames[1]), JSON.stringify({
        panelId: draft.panelId, novelId: draft.novelId, chapterId,
        ...snapshot,
        models,
        draft: { content: draft.content, planning: draft.planning, updatedAt: draft.updatedAt },
    }, null, 2) + '\n', { flag: 'wx' })
    return {
        fileNames,
        instruction: `Continuation panel attachment: panelId=${draft.panelId}, chapterId=${chapterId}. artifacts/${fileNames[0]} contains the assembled writing conversation; artifacts/${fileNames[1]} contains its input snapshot, missingInputs and the bound models (\`models\`: show \`name\`, pass \`model\` to run_llm). Reuse these files in later turns. get_continuation_draft exports the latest panel draft to an editable Markdown file; set_continuation_draft reads an assistant reply from source: { mdPath }. The author decides when to insert the draft into the manuscript.`,
    }
}
