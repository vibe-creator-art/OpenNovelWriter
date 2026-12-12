export type AgentUserInputQuestion = {
    id: string
    question: string
    isSecret: boolean
    options: Array<{ label: string; description: string }> | null
}

/** Questions the agent's request_user_input call is waiting on. */
export type AgentUserInputRequest = {
    id: string
    sessionId: string
    questions: AgentUserInputQuestion[]
}

/**
 * Answers keyed by question id. With no answers the author skipped the questions, unless `reply`
 * holds what they wrote in the message box instead (one free-form answer to all of them) or
 * `timedOut` says nobody answered in time.
 */
export type AgentUserInputResponse = {
    answers: Record<string, { answers: string[] }>
    reply?: string
    timedOut?: boolean
}

/** How long request_user_input waits for the author before the run goes on without an answer. */
export const AGENT_USER_INPUT_TIMEOUT_MS = 30 * 60 * 1000
