-- Prompt templates in the new syntax: the template engine became a strict Nunjucks subset with new names, and the
-- app no longer reads the old ones. SQL cannot convert templates, so this migration only leaves
-- "_PromptTemplateSyntax" behind; while it exists, `scripts/data-migration.cjs finish`
-- (scripts/prompt-template-syntax.cjs) converts the templates stored in "Prompt" once, and drops it. The launcher
-- backs up the database first.

CREATE TABLE "_PromptTemplateSyntax" (
    "id" INTEGER NOT NULL PRIMARY KEY
);
