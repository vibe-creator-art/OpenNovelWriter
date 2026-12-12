-- A continuation panel keeps the reasoning of the model run that wrote its draft, next to the draft's
-- content and planning. It was only held by the open page before, so a reload lost it.
ALTER TABLE "SceneContinuationDraft" ADD COLUMN "reasoning" TEXT NOT NULL DEFAULT '';
