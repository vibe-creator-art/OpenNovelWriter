/**
 * The user's model per purpose (ModelPurpose rows) and what a request to it needs (plan §7.6).
 * A purpose's model is one its connection lists, with an id that says it is for that purpose
 * (purposeOfModelId). Deleting the connection, or removing the model from it, deletes the row.
 * Nothing else is written when a purpose changes: an embedding index row records the model key it
 * was made with, so staleness is derived.
 */
import type { AgentConnection, PrismaClient } from '@/generated/prisma/client'
import { parseAgentConnectionModels } from '@/lib/agent-models'
import { modelRefKey } from '@/lib/model-refs'
import {
    DEFAULT_PURPOSE_MAX_INPUT_TOKENS,
    MODEL_PURPOSES,
    canConnectionServePurpose,
    isModelPurposeName,
    purposeHasMaxInputTokens,
    purposeOfModelId,
    type ModelPurposeName,
    type ModelPurposeSetting,
    type ModelPurposeSettings,
} from '@/lib/model-purposes'
import { decryptApiKey } from '@/lib/server/ai-credentials'

export type ModelPurposeDb = Pick<PrismaClient, 'modelPurpose' | 'agentConnection'>

/** A request the user can fix: a bad choice, or a model that can no longer be used. */
export class ModelPurposeError extends Error {
    constructor(message: string, readonly status = 400) {
        super(message)
    }
}

/** Where requests for a connection go. */
export type ModelPurposeEndpoint = {
    /** Without a trailing slash. */
    baseUrl: string
    apiKey: string
    /** openai: bearer key and OpenAI-style paths. gemini: x-goog-api-key and `models/<id>:batchEmbedContents`. */
    format: 'openai' | 'gemini'
}

export type ResolvedModelPurpose = ModelPurposeEndpoint & {
    purpose: ModelPurposeName
    connectionId: string
    connectionName: string
    modelId: string
    /** modelRefKey of the connection and model; embedding index rows record it. */
    modelKey: string
    /** Embedding and reranker: cut every text to this many estimated tokens. null for image. */
    maxInputTokens: number | null
}

const OPENAI_BASE_URL = 'https://api.openai.com/v1'
const GOOGLE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const MAX_INPUT_TOKENS_LIMIT = 2_147_483_647 // Prisma Int is 32-bit

const PURPOSE_LABELS: Record<ModelPurposeName, string> = {
    embedding: 'embedding',
    reranker: 'reranking',
    image: 'image generation',
}

function eligibility(connection: Pick<AgentConnection, 'providerType' | 'upstreamFormat'>) {
    return { providerType: connection.providerType, api: connection.upstreamFormat }
}

function toSetting(purpose: ModelPurposeName, row: { connectionId: string; modelId: string; maxInputTokens: number | null }): ModelPurposeSetting {
    return {
        connectionId: row.connectionId,
        modelId: row.modelId,
        maxInputTokens: purposeHasMaxInputTokens(purpose)
            ? row.maxInputTokens && row.maxInputTokens > 0 ? row.maxInputTokens : DEFAULT_PURPOSE_MAX_INPUT_TOKENS
            : null,
    }
}

export async function getModelPurposes(db: ModelPurposeDb, ownerId: string): Promise<ModelPurposeSettings> {
    const rows = await db.modelPurpose.findMany({ where: { ownerId } })
    const settings = Object.fromEntries(MODEL_PURPOSES.map((purpose) => [purpose, null])) as ModelPurposeSettings
    for (const row of rows) {
        if (isModelPurposeName(row.purpose)) settings[row.purpose] = toSetting(row.purpose, row)
    }
    return settings
}

/**
 * Pick the model of a purpose: `{ connectionId, modelId, maxInputTokens? }`. The model must be one the
 * connection lists (added under Settings > Connections) whose id says it is for this purpose.
 */
export async function setModelPurpose(db: ModelPurposeDb, ownerId: string, purpose: ModelPurposeName, body: unknown): Promise<ModelPurposeSetting> {
    const input = asRecord(body)
    const connectionId = typeof input.connectionId === 'string' ? input.connectionId.trim() : ''
    const modelId = typeof input.modelId === 'string' ? input.modelId.trim() : ''
    if (!connectionId || !modelId) throw new ModelPurposeError('Choose a connection and a model.')
    const connection = await db.agentConnection.findFirst({ where: { id: connectionId, ownerId } })
    if (!connection) throw new ModelPurposeError('This connection no longer exists.')
    if (!canConnectionServePurpose(purpose, eligibility(connection))) {
        throw new ModelPurposeError(`Connection "${connection.name}" cannot be used for ${PURPOSE_LABELS[purpose]}.`)
    }
    if (purposeOfModelId(modelId) !== purpose) {
        throw new ModelPurposeError(`Model "${modelId}" cannot be used for ${PURPOSE_LABELS[purpose]}.`)
    }
    if (!parseAgentConnectionModels(connection.modelsJson).models.some((model) => model.id === modelId)) {
        throw new ModelPurposeError(`Connection "${connection.name}" does not list model "${modelId}". Add it under Settings > Connections.`)
    }
    const maxInputTokens = purposeHasMaxInputTokens(purpose) ? parseMaxInputTokens(input.maxInputTokens) : null
    const data = { connectionId, modelId, maxInputTokens }
    await db.modelPurpose.upsert({
        where: { ownerId_purpose: { ownerId, purpose } },
        create: { ownerId, purpose, ...data },
        update: data,
    })
    return data
}

function parseMaxInputTokens(value: unknown) {
    if (value === undefined || value === null) return DEFAULT_PURPOSE_MAX_INPUT_TOKENS
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_INPUT_TOKENS_LIMIT) {
        throw new ModelPurposeError('The maximum input tokens must be a positive whole number.')
    }
    return value
}

export async function deleteModelPurpose(db: ModelPurposeDb, ownerId: string, purpose: ModelPurposeName) {
    await db.modelPurpose.deleteMany({ where: { ownerId, purpose } })
}

/** modelRefKey of a purpose's model, null when none is picked. Reads no key, so it suits status checks. */
export async function getModelPurposeKey(db: ModelPurposeDb, ownerId: string, purpose: ModelPurposeName): Promise<string | null> {
    const row = await db.modelPurpose.findUnique({
        where: { ownerId_purpose: { ownerId, purpose } },
        select: { connectionId: true, modelId: true },
    })
    return row ? modelRefKey(row) : null
}

/**
 * Everything a request for a purpose needs; null when the user has picked no model. Throws a
 * ModelPurposeError when the picked connection can no longer serve the purpose.
 */
export async function resolveModelPurpose(db: ModelPurposeDb, ownerId: string, purpose: ModelPurposeName): Promise<ResolvedModelPurpose | null> {
    const row = await db.modelPurpose.findUnique({
        where: { ownerId_purpose: { ownerId, purpose } },
        include: { connection: true },
    })
    if (!row) return null
    const { connection } = row
    if (!canConnectionServePurpose(purpose, eligibility(connection))) {
        throw new ModelPurposeError(
            `Connection "${connection.name}" can no longer be used for ${PURPOSE_LABELS[purpose]}. Choose another model under Settings > Model usage.`,
        )
    }
    return {
        ...getConnectionEndpoint(connection),
        purpose,
        connectionId: connection.id,
        connectionName: connection.name,
        modelId: row.modelId,
        modelKey: modelRefKey(row),
        maxInputTokens: toSetting(purpose, row).maxInputTokens,
    }
}

/** Base URL, key and request format of a connection that can serve some purpose. */
function getConnectionEndpoint(connection: AgentConnection): ModelPurposeEndpoint {
    let baseUrl: string
    let format: ModelPurposeEndpoint['format']
    if (connection.providerType === 'custom') {
        baseUrl = connection.baseUrl?.trim() ?? ''
        format = connection.upstreamFormat === 'google-generative-ai' ? 'gemini' : 'openai'
    } else if (connection.providerType === 'openai') {
        baseUrl = OPENAI_BASE_URL
        format = 'openai'
    } else if (connection.providerType === 'google') {
        baseUrl = GOOGLE_BASE_URL
        format = 'gemini'
    } else {
        throw new ModelPurposeError(`Connection "${connection.name}" cannot be used for embedding, reranking or image generation.`)
    }
    if (!baseUrl) throw new ModelPurposeError(`Connection "${connection.name}" has no endpoint URL. Set one under Settings > Connections.`)
    if (!connection.encryptedApiKey) throw new ModelPurposeError(`Connection "${connection.name}" has no API key. Add one under Settings > Connections.`)
    return { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey: decryptApiKey(connection.encryptedApiKey), format }
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
