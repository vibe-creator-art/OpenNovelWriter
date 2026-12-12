import type { AgentSession, ToolDefinition } from '@earendil-works/pi-coding-agent'

import type { AgentUserInputQuestion, AgentUserInputRequest, AgentUserInputResponse } from '@/lib/agent-user-input'
import { prisma } from '@/lib/db'
import { createAgentUserInputRequest, waitForAgentUserInput } from '@/lib/server/agent-user-input-bridge'

import { has, requireBoolean, requireNonEmptyString, requireOneOf, requireRecord, requireString, type OnwToolContext } from './context'

export const REQUEST_USER_INPUT_TOOL = 'request_user_input'
export const UPDATE_PLAN_TOOL = 'update_plan'

const PLAN_STEP_STATUSES = ['pending', 'in_progress', 'completed'] as const
const MAX_QUESTIONS = 3
const SECRET_MASK = '••••••'

export type PlanStep = { step: string; status: (typeof PLAN_STEP_STATUSES)[number] }

/** update_plan's result details: the whole plan. The event mapper turns it into a plan_update event. */
export type PlanUpdateDetails = { explanation: string | null; plan: PlanStep[] }

/** Tool result details whose displayText the session timeline shows instead of the model-facing text. */
export type DisplayTextDetails = { displayText: string }

/** request_user_input and update_plan: the agent's two ways of talking to the author mid-run (plan §5.8). */
export function createInteractionTools(context: OnwToolContext): ToolDefinition[] {
    return [createRequestUserInputTool(context), createUpdatePlanTool()]
}

function createRequestUserInputTool(context: OnwToolContext): ToolDefinition {
    return {
        name: REQUEST_USER_INPUT_TOOL,
        label: REQUEST_USER_INPUT_TOOL,
        description: [
            'Ask the author clarifying questions and wait for the answers. The questions appear together in a panel above the author\'s message box; the author answers every question, replies to all of them in one message, or skips them all. Returns the answers, or a note that the author skipped or did not answer in time.',
            '- Use it only when the answer would materially change the result and cannot be inferred from the novel or the conversation. Otherwise proceed on a reasonable assumption and state it in your reply.',
            `- Ask at most ${MAX_QUESTIONS} short questions per call, in the author's language. When there are clear choices, give 2–3 options with the recommended one first. The author can always type their own answer, so do not add an "Other" option.`,
            '- If the author skips, continue with reasonable assumptions and do not ask the same questions again.',
        ].join('\n'),
        parameters: {
            type: 'object',
            properties: {
                questions: {
                    type: 'array',
                    minItems: 1,
                    maxItems: MAX_QUESTIONS,
                    description: 'Questions shown together; the author answers one at a time.',
                    items: {
                        type: 'object',
                        properties: {
                            question: { type: 'string', description: 'The question, in the author\'s language.' },
                            options: {
                                type: 'array',
                                description: 'Choices to pick from. Omit for a free-text question.',
                                items: {
                                    type: 'object',
                                    properties: {
                                        label: { type: 'string', description: 'The choice; returned as the answer when picked.' },
                                        description: { type: 'string', description: 'One sentence on what this choice means.' },
                                    },
                                    required: ['label', 'description'],
                                    additionalProperties: false,
                                },
                            },
                            isSecret: { type: 'boolean', description: 'Hide the typed answer on screen. Only for sensitive input such as an API key.' },
                        },
                        required: ['question'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['questions'],
            additionalProperties: false,
        } as unknown as ToolDefinition['parameters'],
        exposure: 'direct',
        annotations: { readOnlyHint: true, openWorldHint: false },
        executionMode: 'sequential',
        async execute(_toolCallId, params, signal) {
            const questions = parseQuestions(requireRecord(params ?? {}, 'arguments').questions)
            // The author may have turned questions off since the run started (plan F26).
            if (!(await isNovelUserInputEnabled(context.ownerId, context.novelId))) {
                return textResult('Clarification questions are turned off for this novel. Do not ask the author; continue with reasonable assumptions and state the important ones in your reply.')
            }
            const request = createAgentUserInputRequest(context.sessionId, questions)
            const response = await waitForAgentUserInput(request, context.novelId, signal)
            const details: DisplayTextDetails = { displayText: formatAnswers(request, response, true) }
            return { content: [{ type: 'text', text: formatAnswers(request, response, false) }], details }
        },
    }
}

function createUpdatePlanTool(): ToolDefinition {
    return {
        name: UPDATE_PLAN_TOOL,
        label: UPDATE_PLAN_TOOL,
        description: [
            'Show the author a checklist of the steps of the current task, with each step\'s status, as a progress card above their message box. Each call replaces the whole plan, so always send every step.',
            '- List the steps before starting a multi-step task: changes across several chapters or terms; reorganizing an outline; retrieval and rewriting that takes many tool calls. Do not use it for simple questions, single edits, or tasks of one or two steps.',
            '- Keep it current while working: exactly one step is in_progress at a time; mark a step completed as soon as it is done, then start the next.',
            '- When the plan changes, send the full revised list and give the reason in one sentence in `explanation`.',
        ].join('\n'),
        parameters: {
            type: 'object',
            properties: {
                explanation: { type: 'string', description: 'Optional one-sentence note, such as why the plan changed.' },
                plan: {
                    type: 'array',
                    minItems: 1,
                    description: 'Every step of the task, in order.',
                    items: {
                        type: 'object',
                        properties: {
                            step: { type: 'string', description: 'A short description of the step, in the author\'s language.' },
                            status: { type: 'string', enum: [...PLAN_STEP_STATUSES] },
                        },
                        required: ['step', 'status'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['plan'],
            additionalProperties: false,
        } as unknown as ToolDefinition['parameters'],
        exposure: 'direct',
        annotations: { readOnlyHint: true, openWorldHint: false },
        executionMode: 'parallel',
        async execute(_toolCallId, params) {
            const args = requireRecord(params ?? {}, 'arguments')
            const explanation = has(args, 'explanation') ? requireString(args.explanation, 'explanation').trim() || null : null
            const details: PlanUpdateDetails = { explanation, plan: parsePlan(args.plan) }
            return { content: [{ type: 'text', text: 'Plan updated.' }], details }
        },
    }
}

/** Whether the novel lets the agent ask questions (novel settings). */
export async function isNovelUserInputEnabled(ownerId: string, novelId: string) {
    const novel = await prisma.novel.findFirst({ where: { id: novelId, ownerId }, select: { agentUserInputEnabled: true } })
    return novel?.agentUserInputEnabled === true
}

/**
 * Declare request_user_input to the model only while the novel allows questions, so its prompt
 * guidelines leave the system prompt too. Takes effect from the next model request.
 */
export function applyUserInputSetting(session: AgentSession, enabled: boolean) {
    const active = session.getActiveToolNames()
    const isActive = active.includes(REQUEST_USER_INPUT_TOOL)
    if (enabled && !isActive) session.setActiveToolsByName([...active, REQUEST_USER_INPUT_TOOL])
    else if (!enabled && isActive) session.setActiveToolsByName(active.filter((name) => name !== REQUEST_USER_INPUT_TOOL))
}

function parseQuestions(value: unknown): Array<Omit<AgentUserInputQuestion, 'id'>> {
    if (!Array.isArray(value) || value.length === 0) throw new Error('questions must be a non-empty array.')
    if (value.length > MAX_QUESTIONS) throw new Error(`Ask at most ${MAX_QUESTIONS} questions per call.`)
    return value.map((item, index) => {
        const field = `questions[${index}]`
        const record = requireRecord(item, field)
        const options = has(record, 'options') ? parseOptions(record.options, `${field}.options`) : null
        return {
            question: requireNonEmptyString(record.question, `${field}.question`),
            isSecret: has(record, 'isSecret') ? requireBoolean(record.isSecret, `${field}.isSecret`) : false,
            options: options && options.length > 0 ? options : null,
        }
    })
}

function parseOptions(value: unknown, field: string) {
    if (!Array.isArray(value)) throw new Error(`${field} must be an array.`)
    return value.map((item, index) => {
        const record = requireRecord(item, `${field}[${index}]`)
        return {
            label: requireNonEmptyString(record.label, `${field}[${index}].label`),
            description: requireString(record.description, `${field}[${index}].description`).trim(),
        }
    })
}

function parsePlan(value: unknown): PlanStep[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error('plan must be a non-empty array.')
    return value.map((item, index) => {
        const record = requireRecord(item, `plan[${index}]`)
        return {
            step: requireNonEmptyString(record.step, `plan[${index}].step`),
            status: requireOneOf(record.status, `plan[${index}].status`, PLAN_STEP_STATUSES),
        }
    })
}

/** The answers as text; `masked` hides secret answers (for the timeline, not the model). */
function formatAnswers(request: AgentUserInputRequest, response: AgentUserInputResponse, masked: boolean) {
    if (response.reply) {
        const reply = masked && request.questions.some((question) => question.isSecret) ? SECRET_MASK : response.reply
        return ['The author replied to these questions in one message:', ...request.questions.map((question) => `Q: ${question.question}`), `A: ${reply}`].join('\n\n')
    }
    if (response.timedOut) {
        return 'The author did not answer these questions in time. Continue with reasonable assumptions, choosing what changes the least, and state the important ones in your reply; do not ask them again.'
    }
    if (Object.keys(response.answers).length === 0) {
        return 'The author skipped these questions. Continue with reasonable assumptions and state the important ones in your reply; do not ask them again.'
    }
    const lines = request.questions.map((question) => {
        const answer = response.answers[question.id]?.answers.join('\n').trim() || '(no answer)'
        return `Q: ${question.question}\nA: ${masked && question.isSecret ? SECRET_MASK : answer}`
    })
    return ['The author answered:', ...lines].join('\n\n')
}

function textResult(text: string) {
    return { content: [{ type: 'text' as const, text }], details: undefined }
}
