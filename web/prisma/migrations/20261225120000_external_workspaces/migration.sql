-- A folder on this machine in which another agent (Claude Code, Codex, Grok Build, Antigravity) works on one novel,
-- with the token it sends to /api/mcp, a list of the files OpenNovelWriter wrote there, and how often the agent has
-- changed the novel. It goes with its novel.
-- CreateTable
CREATE TABLE "ExternalWorkspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "novelId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "files" TEXT NOT NULL DEFAULT '[]',
    "writes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalWorkspace_novelId_fkey" FOREIGN KEY ("novelId") REFERENCES "Novel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalWorkspace_novelId_key" ON "ExternalWorkspace"("novelId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalWorkspace_path_key" ON "ExternalWorkspace"("path");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalWorkspace_token_key" ON "ExternalWorkspace"("token");
