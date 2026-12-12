/**
 * Embedding and rerank requests for Memory Recall. The models are the user's embedding and reranker
 * purposes, shared by every novel (D22); each text sent is cut to the purpose's max input tokens (D23).
 */
import {
    DEFAULT_PURPOSE_MAX_INPUT_TOKENS,
    truncateToTokenEstimate,
} from '@/lib/model-purposes'
import {
    ModelPurposeError,
    resolveModelPurpose,
    type ModelPurposeDb,
    type ResolvedModelPurpose,
} from '@/lib/server/model-purposes'

export type RetrievalPurpose = 'embedding' | 'reranker'

export type RetrievalModel = ResolvedModelPurpose & { maxInputTokens: number }

const MISSING_MODEL_MESSAGES: Record<RetrievalPurpose, string> = {
    embedding: 'No embedding model is configured. Choose an embedding model under Settings > Model usage.',
    reranker: 'No reranker model is configured. Choose a reranker model under Settings > Model usage.',
}

/** The user's model for a retrieval purpose. Throws a ModelPurposeError the user can act on when it is missing or unusable. */
export async function loadRetrievalModel(db: ModelPurposeDb, ownerId: string, purpose: RetrievalPurpose): Promise<RetrievalModel> {
    const model = await resolveModelPurpose(db, ownerId, purpose)
    if (!model) throw new ModelPurposeError(MISSING_MODEL_MESSAGES[purpose])
    return { ...model, maxInputTokens: model.maxInputTokens ?? DEFAULT_PURPOSE_MAX_INPUT_TOKENS }
}

async function parseProviderResponse(response: Response) {
    const data = await response.json().catch(() => null)
    if (!response.ok) {
        const detail =
            data && typeof data === 'object'
                ? (data as { error?: { message?: unknown }; message?: unknown }).error?.message
                    ?? (data as { message?: unknown }).message
                : null
        throw new Error(typeof detail === 'string' && detail.trim() ? detail : `Provider request failed (${response.status}).`)
    }
    return data
}

function validateEmbeddingVector(value: unknown): number[] {
    if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'number' || !Number.isFinite(item))) {
        throw new Error('Embedding provider returned an invalid vector.')
    }
    return value as number[]
}

/** One vector per text, in order. */
export async function createEmbeddings(model: RetrievalModel, texts: string[], signal?: AbortSignal) {
    if (texts.length === 0) return []
    const inputs = texts.map((text) => truncateToTokenEstimate(text, model.maxInputTokens))

    if (model.format === 'gemini') {
        const modelPath = model.modelId.startsWith('models/') ? model.modelId : `models/${model.modelId}`
        const response = await fetch(`${model.baseUrl}/${modelPath}:batchEmbedContents`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': model.apiKey },
            body: JSON.stringify({
                requests: inputs.map((text) => ({
                    model: modelPath,
                    content: { parts: [{ text }] },
                })),
            }),
            signal,
        })
        const data = await parseProviderResponse(response) as { embeddings?: Array<{ values?: unknown }> }
        const embeddings = Array.isArray(data?.embeddings) ? data.embeddings : []
        if (embeddings.length !== inputs.length) throw new Error('Embedding provider returned an incomplete batch.')
        return embeddings.map((embedding) => validateEmbeddingVector(embedding.values))
    }

    const response = await fetch(`${model.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${model.apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: model.modelId, input: inputs }),
        signal,
    })
    const data = await parseProviderResponse(response) as {
        data?: Array<{ index?: number; embedding?: unknown }>
    }
    const embeddings = Array.isArray(data?.data) ? [...data.data] : []
    embeddings.sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
    if (embeddings.length !== inputs.length) throw new Error('Embedding provider returned an incomplete batch.')
    return embeddings.map((embedding) => validateEmbeddingVector(embedding.embedding))
}

/** Documents by relevance, best first: their index in `documents` and the score. Reranker connections are OpenAI-style. */
export async function rerankDocuments(
    model: RetrievalModel,
    input: { query: string; documents: string[]; topN: number },
    signal?: AbortSignal
) {
    if (input.documents.length === 0) return []
    const response = await fetch(`${model.baseUrl}/rerank`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${model.apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model: model.modelId,
            query: truncateToTokenEstimate(input.query, model.maxInputTokens),
            documents: input.documents.map((document) => truncateToTokenEstimate(document, model.maxInputTokens)),
            top_n: Math.min(input.topN, input.documents.length),
            return_documents: false,
        }),
        signal,
    })
    const data = await parseProviderResponse(response) as {
        results?: Array<{ index?: unknown; relevance_score?: unknown; score?: unknown }>
        data?: Array<{ index?: unknown; relevance_score?: unknown; score?: unknown }>
    }
    const results = Array.isArray(data?.results) ? data.results : Array.isArray(data?.data) ? data.data : []
    return results
        .map((result) => ({
            index: typeof result.index === 'number' ? result.index : -1,
            score:
                typeof result.relevance_score === 'number'
                    ? result.relevance_score
                    : typeof result.score === 'number'
                      ? result.score
                      : Number.NaN,
        }))
        .filter(
            (result) =>
                Number.isInteger(result.index)
                && result.index >= 0
                && result.index < input.documents.length
                && Number.isFinite(result.score)
        )
        .sort((left, right) => right.score - left.score || left.index - right.index)
}
