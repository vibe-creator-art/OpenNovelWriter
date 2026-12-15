import { otherImageModel } from './other-image-models'

/**
 * Jobs outside chat that each use one model the user picks once for all novels (plan D22–D24):
 * embedding and reranker for Memory Recall, image for generate_images. The model is a
 * (connection, model id) pair; the connection is one of the user's agent connections.
 * Shared by the server and the settings page.
 */

export const MODEL_PURPOSES = ['embedding', 'reranker', 'image'] as const
export type ModelPurposeName = (typeof MODEL_PURPOSES)[number]

export function isModelPurposeName(value: unknown): value is ModelPurposeName {
    return typeof value === 'string' && (MODEL_PURPOSES as readonly string[]).includes(value)
}

/** The model of one purpose. maxInputTokens: the longest text sent, in estimated tokens; null for image. */
export type ModelPurposeSetting = {
    connectionId: string
    modelId: string
    maxInputTokens: number | null
}

/** Every purpose's model; null where the user has picked none. */
export type ModelPurposeSettings = Record<ModelPurposeName, ModelPurposeSetting | null>

export const DEFAULT_PURPOSE_MAX_INPUT_TOKENS = 32_000

/**
 * The purpose a model's id says it is for; null for a chat model. Services rarely mark these models,
 * so the id decides: `rerank` is a reranker; `embed`, or a `bge-`, `gte-` or `e5-` name, is an
 * embedding model. Image model families include provider-prefixed ids from gateways.
 * A model with a purpose does no chat: model pickers leave it out, a connection lists it without chat
 * settings, and it is the only kind of model that can be picked for that purpose.
 */
export function purposeOfModelId(modelId: string): ModelPurposeName | null {
    const id = modelId.toLowerCase()
    if (id.includes('rerank')) return 'reranker'
    if (id.includes('embed') || /(^|[/_.:-])(bge|gte|e5)-/.test(id)) return 'embedding'
    if (otherImageModel(id) || id.includes('gpt-image')) return 'image'
    const name = id.slice(id.lastIndexOf('/') + 1)
    if (/^(gemini-.*-image|gemini-nano-banana|nano-banana|qwen-image|wan[\d.]+-image|z-image|(?:doubao-)?seedream|flux-[123]|muse-image|mai-image|stable-image|sd3\.5|ideogram-|minimax-h3-image|kling-image|krea-3|recraftv[234]|firefly-image)/.test(name)) return 'image'
    return null
}

/** Embedding and reranker inputs are cut to fit the model; image prompts are sent whole. */
export function purposeHasMaxInputTokens(purpose: ModelPurposeName) {
    return purpose !== 'image'
}

const OPENAI_STYLE_APIS: readonly string[] = ['openai-responses', 'openai-completions']

/**
 * Whether a connection can serve a purpose (plan §7.6). `api` is a custom connection's protocol and
 * null for built-in types, as in AgentConnectionSummary.
 * - embedding: OpenAI-style `/embeddings`, or Gemini `batchEmbedContents`
 * - reranker: `/rerank`, which only OpenAI-style relays offer
 * - image: the selected model determines the image API.
 */
export function canConnectionServePurpose(
    purpose: ModelPurposeName,
    connection: { providerType: string; api: string | null },
): boolean {
    if (connection.providerType === 'custom') {
        if (connection.api && OPENAI_STYLE_APIS.includes(connection.api)) return true
        return purpose !== 'reranker' && connection.api === 'google-generative-ai'
    }
    if (connection.providerType === 'openai') return purpose === 'embedding' || purpose === 'image'
    if (connection.providerType === 'google') return purpose !== 'reranker'
    return false
}

// Han, kana and Hangul, plus CJK and full-width punctuation: each is about one token in common tokenizers.
const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}　-〿＀-￯]/u

/** Cost of one character in quarter tokens: a CJK character is one token, other text four characters per token. */
function quarterTokens(char: string) {
    return CJK_CHARACTER.test(char) ? 4 : 1
}

/** Tokens a text takes, estimated without the model's tokenizer (D23). */
export function estimateTokenCount(text: string) {
    let quarters = 0
    for (const char of text) quarters += quarterTokens(char)
    return Math.ceil(quarters / 4)
}

/** The longest start of `text` whose estimate fits in `maxTokens`. Never splits a character. */
export function truncateToTokenEstimate(text: string, maxTokens: number) {
    // No character counts more than one token, so a text no longer than the limit always fits.
    if (!(text.length > maxTokens)) return text
    const budget = Math.max(0, Math.floor(maxTokens)) * 4
    let used = 0
    let end = 0
    for (const char of text) {
        used += quarterTokens(char)
        if (used > budget) return text.slice(0, end)
        end += char.length
    }
    return text
}
