-- P5 of the Codex -> Pi migration (WorkingPlan/pi-migration-2026-12-02.md, §6.1 / §6.3).
-- The launcher backs up the database first (scripts/codex-to-agent.cjs backup).
-- Codex sessions end here: their Codex threads cannot be resumed by Pi. They are removed the way
-- deleting a session works: pending scene edits are kept (accepted), continuation drafts are unlinked.
-- Tables and fields are renamed Codex -> Agent with their data copied over.

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

-- Old Codex sessions (sessions Pi created never have a Codex thread).
UPDATE "SceneEdit" SET "status" = 'accepted'
WHERE "status" = 'pending' AND "sessionId" IN (SELECT "id" FROM "CodexSession" WHERE "codexThreadId" IS NOT NULL);
UPDATE "SceneContinuationDraft" SET "codexSessionId" = NULL
WHERE "codexSessionId" IN (SELECT "id" FROM "CodexSession" WHERE "codexThreadId" IS NOT NULL);
DELETE FROM "CodexSession" WHERE "codexThreadId" IS NOT NULL;

CREATE TABLE "AgentConnection" (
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
    CONSTRAINT "AgentConnection_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "AgentConnection" ("accountEmail", "accountPlan", "authStatus", "autoCompaction", "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat")
SELECT "accountEmail", "accountPlan", "authStatus", "autoCompaction", "baseUrl", "createdAt", "defaultModelId", "encryptedApiKey", "id", "lastAuthError", "modelsJson", "name", "note", "ownerId", "providerType", "updatedAt", "upstreamFormat"
FROM "CodexConnection";
DROP TABLE "CodexConnection";

CREATE TABLE "AgentSession" (
    "continuationPanelId" TEXT,
    "id" TEXT NOT NULL PRIMARY KEY,
    "category" TEXT NOT NULL,
    "title" TEXT,
    "titleManuallyEdited" BOOLEAN NOT NULL DEFAULT false,
    "modelId" TEXT NOT NULL DEFAULT '',
    "reasoningEffort" TEXT NOT NULL DEFAULT 'medium',
    "connectionId" TEXT,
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
    CONSTRAINT "AgentSession_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AgentConnection" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AgentSession_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AgentSession_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- The connection id gets a foreign key: a connection that no longer exists becomes NULL.
INSERT INTO "AgentSession" ("category", "connectionId", "continuationPanelId", "createdAt", "draftArtifactsJson", "draftAttachmentsJson", "draftContent", "id", "lastError", "messagesJson", "modelId", "novelId", "ownerId", "reasoningEffort", "status", "title", "titleManuallyEdited", "unreadCompletionAt", "updatedAt")
SELECT "category",
    CASE WHEN "codexConnectionId" IN (SELECT "id" FROM "AgentConnection") THEN "codexConnectionId" END,
    "continuationPanelId", "createdAt", "draftArtifactsJson", "draftAttachmentsJson", "draftContent", "id", "lastError", "messagesJson", "modelId", "novelId", "ownerId", "reasoningEffort", "status", "title", "titleManuallyEdited", "unreadCompletionAt", "updatedAt"
FROM "CodexSession";
DROP TABLE "CodexSession";

-- Novel settings: codex* -> agent*; the third-party Fast mode switch is gone.
CREATE TABLE "new_Novel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT,
    "coverImage" TEXT,
    "coverCrop" TEXT,
    "authorName" TEXT,
    "series" TEXT,
    "seriesIndex" INTEGER,
    "language" TEXT DEFAULT 'en',
    "outlineActSummaryCollapsesChapters" BOOLEAN NOT NULL DEFAULT true,
    "termContextIncludesRelations" BOOLEAN NOT NULL DEFAULT true,
    "termContextIncludesExperiences" BOOLEAN NOT NULL DEFAULT true,
    "retrievalEmbeddingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "retrievalEmbeddingGroupId" TEXT,
    "retrievalRerankerEnabled" BOOLEAN NOT NULL DEFAULT false,
    "retrievalRerankerGroupId" TEXT,
    "retrievalTopK" INTEGER NOT NULL DEFAULT 10,
    "agentSessionAutoCleanup" BOOLEAN NOT NULL DEFAULT false,
    "agentSessionRetentionLimit" INTEGER NOT NULL DEFAULT 10,
    "agentUserInputEnabled" BOOLEAN NOT NULL DEFAULT true,
    "agentShowReasoning" BOOLEAN NOT NULL DEFAULT false,
    "agentPetEnabled" BOOLEAN NOT NULL DEFAULT false,
    "agentPetId" TEXT NOT NULL DEFAULT 'xixi',
    "ownerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Novel_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Novel" ("agentPetEnabled", "agentPetId", "agentSessionAutoCleanup", "agentSessionRetentionLimit", "agentShowReasoning", "agentUserInputEnabled", "authorName", "category", "coverCrop", "coverImage", "createdAt", "description", "id", "language", "outlineActSummaryCollapsesChapters", "ownerId", "retrievalEmbeddingEnabled", "retrievalEmbeddingGroupId", "retrievalRerankerEnabled", "retrievalRerankerGroupId", "retrievalTopK", "series", "seriesIndex", "termContextIncludesExperiences", "termContextIncludesRelations", "title", "updatedAt")
SELECT "codexPetEnabled", "codexPetId", "codexSessionAutoCleanup", "codexSessionRetentionLimit", "codexShowReasoning", "codexUserInputEnabled", "authorName", "category", "coverCrop", "coverImage", "createdAt", "description", "id", "language", "outlineActSummaryCollapsesChapters", "ownerId", "retrievalEmbeddingEnabled", "retrievalEmbeddingGroupId", "retrievalRerankerEnabled", "retrievalRerankerGroupId", "retrievalTopK", "series", "seriesIndex", "termContextIncludesExperiences", "termContextIncludesRelations", "title", "updatedAt"
FROM "Novel";
DROP TABLE "Novel";
ALTER TABLE "new_Novel" RENAME TO "Novel";

CREATE TABLE "new_SceneContinuationDraft" (
    "panelId" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "chapterId" TEXT NOT NULL,
    "agentSessionId" TEXT,
    "promptSnapshotJson" TEXT,
    "content" TEXT NOT NULL DEFAULT '',
    "planning" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SceneContinuationDraft_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SceneContinuationDraft" ("agentSessionId", "chapterId", "content", "createdAt", "novelId", "panelId", "planning", "promptSnapshotJson", "sceneId", "updatedAt", "updatedBy")
SELECT "codexSessionId", "chapterId", "content", "createdAt", "novelId", "panelId", "planning", "promptSnapshotJson", "sceneId", "updatedAt",
    CASE "updatedBy" WHEN 'codex' THEN 'agent' ELSE "updatedBy" END
FROM "SceneContinuationDraft";
DROP TABLE "SceneContinuationDraft";
ALTER TABLE "new_SceneContinuationDraft" RENAME TO "SceneContinuationDraft";
CREATE INDEX "SceneContinuationDraft_novelId_idx" ON "SceneContinuationDraft"("novelId");
CREATE INDEX "SceneContinuationDraft_sceneId_idx" ON "SceneContinuationDraft"("sceneId");
CREATE INDEX "SceneContinuationDraft_agentSessionId_idx" ON "SceneContinuationDraft"("agentSessionId");

-- Users: the default connection now points at AgentConnection; optional built-in skills start off.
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
    "agentOptionalSkillsJson" TEXT NOT NULL DEFAULT '[]',
    CONSTRAINT "User_agentDefaultConnectionId_fkey" FOREIGN KEY ("agentDefaultConnectionId") REFERENCES "AgentConnection" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_User" ("agentDefaultConnectionId", "agentDefaultModelId", "agentDefaultThinkingLevel", "createdAt", "email", "id", "isActive", "password", "username")
SELECT "agentDefaultConnectionId", "agentDefaultModelId", "agentDefaultThinkingLevel", "createdAt", "email", "id", "isActive", "password", "username"
FROM "User";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE INDEX "AgentConnection_ownerId_idx" ON "AgentConnection"("ownerId");
CREATE INDEX "AgentConnection_ownerId_authStatus_idx" ON "AgentConnection"("ownerId", "authStatus");
CREATE UNIQUE INDEX "AgentConnection_ownerId_name_key" ON "AgentConnection"("ownerId", "name");
CREATE INDEX "AgentSession_novelId_category_updatedAt_idx" ON "AgentSession"("novelId", "category", "updatedAt");
CREATE INDEX "AgentSession_ownerId_idx" ON "AgentSession"("ownerId");
CREATE INDEX "AgentSession_connectionId_idx" ON "AgentSession"("connectionId");

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
