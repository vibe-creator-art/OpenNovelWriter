// For the retrieval tests: a database built from the real migrations, an owner with an embedding model
// chosen, and a stand-in for the embedding and reranking provider on localhost.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'

import { PrismaClient } from '@/generated/prisma/client'
import { createPrismaSqliteAdapter } from '@/lib/server/prisma-sqlite.cjs'
import { encryptApiKey } from './ai-credentials'
import { migrate, openDatabase } from './migration-test-db.cjs'

process.env.AI_CREDENTIALS_SECRET ??= 'retrieval-test-secret'

/** A database file in a temporary folder with every migration applied; closed and removed after the test. */
export async function openTestDatabase(t: TestContext) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-retrieval-'))
    const file = path.join(folder, 'onw.db')
    const raw = openDatabase(file)
    migrate(raw)
    raw.close()
    const prisma = new PrismaClient({ adapter: createPrismaSqliteAdapter(`file:${file}`, process.cwd()) })
    t.after(async () => {
        await prisma.$disconnect()
        fs.rmSync(folder, { recursive: true, force: true })
    })
    return prisma
}

export type ModelRequest = { url: string; body: { input?: string[]; query?: string; documents?: string[] } }

/**
 * An OpenAI-style provider. By default an embedding is [1, n] for the n-th text of the request and a
 * rerank keeps the order it was given. `respond` may answer instead (return a status and body), or
 * wait before letting the default answer go (return nothing).
 */
export async function startModelServer(
    t: TestContext,
    respond?: (request: ModelRequest) => Promise<{ status: number; body: unknown } | void>
) {
    const requests: ModelRequest[] = []
    const server = http.createServer(async (request, response) => {
        const chunks: Buffer[] = []
        for await (const chunk of request) chunks.push(chunk as Buffer)
        const received: ModelRequest = { url: request.url ?? '', body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
        requests.push(received)
        const answer = await respond?.(received)
        response.setHeader('Content-Type', 'application/json')
        if (answer) {
            response.statusCode = answer.status
            response.end(JSON.stringify(answer.body))
            return
        }
        if (received.url.endsWith('/rerank')) {
            const documents = received.body.documents ?? []
            response.end(JSON.stringify({ results: documents.map((_, index) => ({ index, relevance_score: documents.length - index })) }))
            return
        }
        response.end(JSON.stringify({ data: (received.body.input ?? []).map((_, index) => ({ index, embedding: [1, index + 1] })) }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    t.after(() => new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
    }))
    return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, requests }
}

/**
 * A user and, with `baseUrl`, a connection to it with `bge-m3` chosen as the embedding model (and
 * `bge-reranker` as the reranker), as Settings > Model usage saves them.
 */
export async function createOwner(prisma: PrismaClient, baseUrl: string | null, username = 'writer') {
    const owner = await prisma.user.create({
        data: { username, email: `${username}@example.test`, password: 'not used' },
    })
    if (baseUrl) {
        const connection = await prisma.agentConnection.create({
            data: {
                ownerId: owner.id,
                name: 'Relay',
                providerType: 'custom',
                upstreamFormat: 'openai-completions',
                baseUrl,
                encryptedApiKey: encryptApiKey('test-key'),
            },
        })
        await prisma.modelPurpose.createMany({
            data: [
                { ownerId: owner.id, purpose: 'embedding', connectionId: connection.id, modelId: 'bge-m3', maxInputTokens: 512 },
                { ownerId: owner.id, purpose: 'reranker', connectionId: connection.id, modelId: 'bge-reranker', maxInputTokens: 512 },
            ],
        })
    }
    return owner.id
}

export async function createNovel(
    prisma: PrismaClient,
    ownerId: string,
    settings: { retrievalEmbeddingEnabled?: boolean; retrievalAutoEmbedding?: boolean; retrievalRerankerEnabled?: boolean } = {}
) {
    const novel = await prisma.novel.create({ data: { ownerId, title: '测试小说', ...settings } })
    return novel.id
}
