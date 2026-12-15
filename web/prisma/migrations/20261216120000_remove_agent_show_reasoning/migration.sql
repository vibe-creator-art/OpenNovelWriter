-- The Agent conversation no longer shows the model's thoughts, so the switch for them goes.
ALTER TABLE "Novel" DROP COLUMN "agentShowReasoning";
