-- P4 of the Codex -> Pi migration (WorkingPlan/pi-migration-2026-12-02.md, §6.1 / §6.3).
-- The launcher backs up the database first (scripts/codex-to-agent.cjs backup).
-- Connections: explicit types, no "active" connection, per-connection auto-compaction.
-- Users: new-session default model (connection + model + thinking level).

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "agentDefaultConnectionId" TEXT,
    "agentDefaultModelId" TEXT,
    "agentDefaultThinkingLevel" TEXT NOT NULL DEFAULT 'medium',
    CONSTRAINT "User_agentDefaultConnectionId_fkey" FOREIGN KEY ("agentDefaultConnectionId") REFERENCES "CodexConnection" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
-- The active connection becomes the user's new-session default model.
INSERT INTO "new_User" ("createdAt", "email", "id", "isActive", "password", "username", "agentDefaultConnectionId", "agentDefaultModelId", "agentDefaultThinkingLevel")
SELECT u."createdAt", u."email", u."id", u."isActive", u."password", u."username",
    c."id",
    CASE WHEN c."providerType" = 'openai-official' THEN 'gpt-6.2-astra' ELSE c."defaultModelId" END,
    CASE WHEN c."id" IS NULL OR c."providerType" = 'openai-official' THEN 'medium' ELSE 'high' END
FROM "User" u
LEFT JOIN "CodexConnection" c ON c."id" = (
    SELECT a."id" FROM "CodexConnection" a WHERE a."ownerId" = u."id" AND a."isActive" = true ORDER BY a."createdAt" ASC LIMIT 1
);
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE TABLE "new_CodexConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "upstreamFormat" TEXT,
    "baseUrl" TEXT,
    "encryptedApiKey" TEXT,
    "defaultModelId" TEXT,
    "modelsJson" TEXT NOT NULL DEFAULT '{"models":[],"overrides":[]}',
    "autoCompaction" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "authStatus" TEXT NOT NULL DEFAULT 'unauthenticated',
    "accountEmail" TEXT,
    "accountPlan" TEXT,
    "lastAuthError" TEXT,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CodexConnection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- ChatGPT connections get their own type; custom protocols take Pi's API names. Logins in progress are not kept.
-- modelsJson keeps the old array here: scripts/codex-to-agent.cjs finish converts it, and turns custom
-- connections on the official DeepSeek / OpenCode Go endpoints into built-in types (it needs Pi's model catalog).
INSERT INTO "new_CodexConnection" ("accountEmail", "accountPlan", "authStatus", "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat")
SELECT "accountEmail", "accountPlan",
    CASE WHEN "authStatus" = 'authorizing' THEN 'unauthenticated' ELSE "authStatus" END,
    "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId",
    CASE WHEN "providerType" = 'openai-official' THEN 'chatgpt' ELSE "providerType" END,
    "updatedAt",
    CASE "upstreamFormat"
        WHEN 'responses' THEN 'openai-responses'
        WHEN 'chat-completions' THEN 'openai-completions'
        ELSE "upstreamFormat"
    END
FROM "CodexConnection";
DROP TABLE "CodexConnection";
ALTER TABLE "new_CodexConnection" RENAME TO "CodexConnection";
CREATE INDEX "CodexConnection_ownerId_idx" ON "CodexConnection"("ownerId");
CREATE INDEX "CodexConnection_ownerId_authStatus_idx" ON "CodexConnection"("ownerId", "authStatus");
CREATE UNIQUE INDEX "CodexConnection_ownerId_name_key" ON "CodexConnection"("ownerId", "name");
CREATE TABLE "new_CodexSession" (
    "continuationPanelId" TEXT,
    "id" TEXT NOT NULL PRIMARY KEY,
    "category" TEXT NOT NULL,
    "title" TEXT,
    "titleManuallyEdited" BOOLEAN NOT NULL DEFAULT false,
    "reviewLevel" TEXT NOT NULL DEFAULT 'user_review',
    "modelId" TEXT NOT NULL DEFAULT 'gpt-6.2-sol',
    "reasoningEffort" TEXT NOT NULL DEFAULT 'high',
    "serviceTier" TEXT NOT NULL DEFAULT 'standard',
    "composerMode" TEXT NOT NULL DEFAULT 'default',
    "goalJson" TEXT,
    "codexThreadId" TEXT,
    "codexConnectionId" TEXT,
    "draftContent" TEXT NOT NULL DEFAULT '',
    "draftAttachmentsJson" TEXT NOT NULL DEFAULT '[]',
    "draftArtifactsJson" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'idle',
    "lastError" TEXT,
    "unreadCompletionAt" DATETIME,
    "messagesJson" TEXT NOT NULL DEFAULT '[]',
    "novelId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CodexSession_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CodexSession_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- Reasoning effort becomes a Pi thinking level: none -> off, ultra -> max.
INSERT INTO "new_CodexSession" ("category", "codexConnectionId", "codexThreadId", "composerMode", "continuationPanelId", "createdAt", "draftArtifactsJson", "draftAttachmentsJson", "draftContent", "goalJson", "id", "lastError", "messagesJson", "modelId", "novelId", "ownerId", "reasoningEffort", "reviewLevel", "serviceTier", "status", "title", "titleManuallyEdited", "unreadCompletionAt", "updatedAt")
SELECT "category", "codexConnectionId", "codexThreadId", "composerMode", "continuationPanelId", "createdAt", "draftArtifactsJson", "draftAttachmentsJson", "draftContent", "goalJson", "id", "lastError", "messagesJson", "modelId", "novelId", "ownerId", CASE "reasoningEffort" WHEN 'none' THEN 'off' WHEN 'ultra' THEN 'max' ELSE "reasoningEffort" END, "reviewLevel", "serviceTier", "status", "title", "titleManuallyEdited", "unreadCompletionAt", "updatedAt" FROM "CodexSession";
DROP TABLE "CodexSession";
ALTER TABLE "new_CodexSession" RENAME TO "CodexSession";
CREATE INDEX "CodexSession_novelId_category_updatedAt_idx" ON "CodexSession"("novelId", "category", "updatedAt");
CREATE INDEX "CodexSession_ownerId_idx" ON "CodexSession"("ownerId");
CREATE INDEX "CodexSession_codexThreadId_idx" ON "CodexSession"("codexThreadId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

