-- Removes AI chat (its conversations and messages) and the AI chat and scene operation prompts with their default selections.
DELETE FROM "PromptDefault" WHERE "category" IN ('ai_chat', 'scene_action');
DELETE FROM "Prompt" WHERE "category" IN ('ai_chat', 'scene_action');

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "EditorChatMessage";
PRAGMA foreign_keys=on;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "EditorChatConversation";
PRAGMA foreign_keys=on;
