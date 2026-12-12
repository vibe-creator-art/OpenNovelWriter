-- Agent usage per novel and day, for the novel's review page: tool calls by tool, and model requests
-- with the tokens they used by model. Days are the server's local dates, like NovelWritingDay's.
-- CreateTable
CREATE TABLE "AgentToolUsageDay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AgentToolUsageDay_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentModelUsageDay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AgentModelUsageDay_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AgentToolUsageDay_novelId_dateKey_toolName_key" ON "AgentToolUsageDay"("novelId", "dateKey", "toolName");

-- CreateIndex
CREATE UNIQUE INDEX "AgentModelUsageDay_novelId_dateKey_modelId_key" ON "AgentModelUsageDay"("novelId", "dateKey", "modelId");
