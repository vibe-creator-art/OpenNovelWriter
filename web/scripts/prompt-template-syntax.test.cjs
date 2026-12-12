/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/prompt-template-syntax.cjs: stored prompt templates converted from the old template syntax to the new one.

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const test = require('node:test')

const Database = require('better-sqlite3')
const nunjucks = require('nunjucks')

const { DATA_MIGRATIONS, PROMPT_TEMPLATE_SYNTAX } = require('./data-migration.cjs')
const {
    MARKER_TABLE, convertMessages, convertPromptTemplates, convertTemplate, finishPromptTemplateSyntax, indexInputs,
} = require('./prompt-template-syntax.cjs')
const { rewriteMessages } = require('./remove-scenes-prompts.cjs')
const { insert, migrate, openDatabase } = require('../src/lib/server/migration-test-db.cjs')

const custom = (name) => ({ id: `in_${name}`, type: 'custom', name, custom: { inputType: 'text' } })
const checkbox = (name, displayName = '') => ({ id: `in_${name}`, type: 'checkbox', name, checkbox: { displayName, defaultChecked: true } })
const content = (name, options = { outline: { enabled: true }, termTag: { enabled: true } }) => ({
    id: `in_${name}`, type: 'content_selection', name, contentSelection: { allowMultiple: true, displayName: '', options },
})
const EXTRA = content('额外信息')

const convert = (text, definitions = []) => convertTemplate(text, { types: indexInputs([definitions]) })
const converted = (text, definitions) => {
    const result = convert(text, definitions)
    assert.deepEqual(result.uncertain, [], `expected a conversion of ${text}`)
    assert.ok(result.changed, `expected ${text} to change`)
    return result.text
}
const leftAlone = (text, definitions) => {
    const result = convert(text, definitions)
    assert.equal(result.changed, false)
    assert.equal(result.text, text)
    assert.ok(result.uncertain.length > 0, `expected ${text} to be left for its owner`)
    return result.uncertain.map((item) => item.reason).join('; ')
}

test('context names become the new ones, in code only', () => {
    assert.equal(converted('{{ novel.outline }}|{{ novel.outline.storysofar }}|{{ novel.outline.full }}|{{ novel.language }}'),
        '{{ novel.storySoFar }}|{{ novel.storySoFar }}|{{ novel.fullSummary }}|{{ novel.language }}')
    assert.equal(converted('{% if chapter.hasPreviousText %}{{ chapter.previousText }}{% endif %}{% if chapter.hasFollowText %}{{ chapter.followText }}{% endif %}'),
        '{% if chapter.textBefore %}{{ chapter.textBefore }}{% endif %}{% if chapter.textAfter %}{{ chapter.textAfter }}{% endif %}')
    assert.equal(converted('{% if chapter.hasOutline %}{{ chapter.outline }}{% endif %}{% if chapter.hasActOutline %}{{ chapter.actOutline }}{% endif %}'),
        '{% if chapter.outline %}{{ chapter.outline }}{% endif %}{% if act.outline %}{{ act.outline }}{% endif %}')
    assert.equal(converted('{{ instruction.text }}{{ chapter["previousText"] | trim }}{% if not chapter.hasFollowText %}-{% endif %}'),
        '{{ instruction }}{{ chapter["textBefore"] | trim }}{% if not chapter.textAfter %}-{% endif %}')
    const kept = 'chapter.previousText {# {{ chapter.previousText }} #}{{ "chapter.previousText" }}{% raw %}{{ chapter.previousText }}{% endraw %}'
    assert.equal(converted(`${kept}{{ chapter.previousText }}`), `${kept}{{ chapter.textBefore }}`)
})

test('what has no equivalent, or tested what was always true, is left', () => {
    assert.match(leftAlone('{{ chapter.text }}{{ chapter.previousText }}'), /reads chapter\.text, which has no equivalent/)
    // The old outline was an object, true even when empty.
    assert.match(leftAlone('{% if novel.outline %}<Outline>{{ novel.outline }}</Outline>{% endif %}'), /would print something else \(everything empty\)/)
    assert.match(leftAlone('{{ chapter.hasPreviousText.length }}'), /reads chapter\.hasPreviousText\.length, which has no equivalent/)
    assert.match(leftAlone('{{ chapter.previousText }}{{ chapter.title }}'), /reads chapter\.title, which neither syntax has/)
})

test('local variables: reserved names are renamed where they are theirs, aliases followed', () => {
    assert.equal(converted('{{ chapter.previousText }}{% set chapter = "x" %}{{ chapter }}'), '{{ chapter.textBefore }}{% set chapterText = "x" %}{{ chapterText }}')
    assert.equal(converted('{% set terms = "a" %}{% set act = 1 %}{{ terms }}{{ act }}'), '{% set termsText = "a" %}{% set actText = 1 %}{{ termsText }}{{ actText }}')
    // A name nothing in the unit uses.
    assert.equal(converted('{% set termsText = 1 %}{% set terms = 2 %}{{ terms }}{{ termsText }}'), '{% set termsText = 1 %}{% set termsText2 = 2 %}{{ termsText2 }}{{ termsText }}')
    // `terms` and `act` meant nothing before, so a set inside a block is still the only thing they can be.
    assert.equal(converted('{% if x %}{% set terms = "a" %}{% endif %}{{ terms }}'), '{% if x %}{% set termsText = "a" %}{% endif %}{{ termsText }}')
    assert.match(leftAlone('{% if x %}{% set chapter = "a" %}{% endif %}{{ chapter.previousText }}'), /"chapter" may or may not be its own variable/)
    assert.equal(converted('{%- set additional = inputs["额外信息"] %}\n{{ additional.snippet.value }}', [EXTRA]),
        '{% set additional = inputs["额外信息"] %}\n{{ additional.snippets }}')
})

test('inputs by the type of their definition, keeping the name as written', () => {
    const definitions = [custom('目标字数'), checkbox('启用planning'), checkbox('思考', '深度思考'), EXTRA]
    assert.equal(converted('{{ inputs["目标字数"].value }}字{{ inputs.目标字数.text }}', definitions), '{{ inputs["目标字数"] }}字{{ inputs.目标字数 }}')
    assert.equal(converted('{% if inputs["启用planning"].value %}A{% endif %}{{ inputs["启用planning"].value }}', definitions),
        '{% if inputs["启用planning"] %}A{% endif %}{{ "启用planning" if inputs["启用planning"] else "" }}')
    assert.equal(converted('{{ inputs.思考.value | trim }}{% if inputs.思考.value == "深度思考" %}!{% endif %}', definitions),
        '{{ ("深度思考" if inputs.思考 else "") | trim }}{% if ("深度思考" if inputs.思考 else "") == "深度思考" %}!{% endif %}')
    assert.equal(converted('{{ inputs["额外信息"].value }}{{ inputs["额外信息"].text }}', definitions), '{{ inputs["额外信息"].all }}{{ inputs["额外信息"].all }}')
    assert.equal(converted('{% if inputs["额外信息"].snippet.count %}{{ inputs["额外信息"].snippet }}{% endif %}{{ inputs["额外信息"].actOutline.value }}{{ inputs["额外信息"].chapterOutline }}', definitions),
        '{% if inputs["额外信息"].snippets %}{{ inputs["额外信息"].snippets }}{% endif %}{{ inputs["额外信息"].actOutlines }}{{ inputs["额外信息"].chapterOutlines }}')
    // Names match trimmed and in any case; an input no definition provides read as nothing.
    assert.equal(converted('{{ inputs.extra.value }}{{ inputs.无.value }}', [content(' Extra ')]), '{{ inputs.extra.all }}{{ inputs.无 }}')
})

test('manuscript parts print as one, so a template printing one part converts only when the others cannot hold anything', () => {
    const template = '{% if inputs.X.fullNovel.count %}{{ inputs.X.fullNovel.value }}{% endif %}'
    assert.equal(converted(template, [content('X', { act: { enabled: false }, chapter: { enabled: false } })]), '{% if inputs.X.manuscript %}{{ inputs.X.manuscript }}{% endif %}')
    assert.match(leftAlone(template, [content('X')]), /would print something else \(everything filled\)/)
    // Labels reach acts and chapters even when those are off.
    assert.match(leftAlone(template, [content('X', { act: { enabled: false }, chapter: { enabled: false }, label: { enabled: true } })]), /would print something else/)
})

test('input reads without an equivalent are left', () => {
    const definitions = [custom('目标字数'), EXTRA]
    assert.match(leftAlone('{{ inputs["额外信息"].snippet.count }}', definitions), /uses inputs\["额外信息"\]\.snippet\.count as a number/)
    assert.match(leftAlone('{{ inputs["额外信息"].chapter.text }}', definitions), /\(titles only\), which has no equivalent/)
    assert.match(leftAlone('{{ inputs["额外信息"].term.ids | length }}', definitions), /uses the term list inputs\["额外信息"\]\.term\.ids in a way terms\(\) cannot express/)
    assert.match(leftAlone('{{ inputs["目标字数"].snippet.value }}', definitions), /input "目标字数" is not a content selection/)
})

test('an input no definition provides converts as a new content selection (all on) once a part or term list of it is read', () => {
    const definitions = [custom('要求')]
    assert.equal(converted('{{ inputs.无.snippet.value }}{{ inputs.无.actOutline }}{% if inputs.无.chapterOutline.count %}{{ inputs.无.value }}{% endif %}', definitions),
        '{{ inputs.无.snippets }}{{ inputs.无.actOutlines }}{% if inputs.无.chapterOutlines %}{{ inputs.无.all }}{% endif %}')
    // Picked terms and term tags together, as terms() gives them.
    assert.equal(converted('{% set t = instruction.terms | union(inputs.无.term) | union(inputs.无.termTag) %}{% if t.count %}{{ t.value }}{% endif %}'),
        '{% set t = terms(instruction, inputs.无) %}{% if t %}{{ t }}{% endif %}')
    // Through an alias, in a condition, and given whole to termsfrom, which meant its value.
    assert.equal(converted('{% set a = inputs["无"] %}{% if a.actOutline.count %}{{ a.actOutline.value }}{% endif %}{{ termsfrom(inputs.无).value }}'),
        '{% set a = inputs["无"] %}{% if a.actOutlines %}{{ a.actOutlines }}{% endif %}{{ terms(inputs.无.all) }}')
    // Read only through .value / .text, or given whole to termsfrom: the input itself.
    assert.equal(converted('{{ inputs.无.value }}{{ inputs.无.text }}{{ termsfrom(inputs.无).value }}'), '{{ inputs.无 }}{{ inputs.无 }}{{ terms(inputs.无) }}')
})

test('an input no definition provides is left where the rewrite would print something else once it is defined', () => {
    // The three manuscript parts, each in its own wrapper: with a definition, .manuscript would print all three in each.
    const wrapped = (part, tag) => `{%- if inputs["额外信息"].${part}.count %}\n<${tag}>\n{{ inputs["额外信息"].${part}.value }}\n</${tag}>\n{%- endif %}`
    const relevantStory = [wrapped('fullNovel', 'FullNovel'), wrapped('act', 'RelevantAct'), wrapped('chapter', 'RelevantChapter')].join('\n\n')
    assert.equal(leftAlone(relevantStory), 'the rewrite would print something else (everything filled)')
    assert.equal(leftAlone('{{ inputs.无.chapter.value }}'), 'the rewrite would print something else (everything filled)')
    // A new input has term tags on: terms() would add them.
    assert.equal(leftAlone('{{ (instruction.terms | union(inputs.无.term)).value }}'),
        'terms() gives the picked terms and the term tags of input "无" together, and this list leaves out its .termTag')
    // What a content selection has no equivalent for stays too.
    assert.match(leftAlone('{{ inputs.无.chapter.text }}'), /^reads inputs\.无\.chapter\.text \(titles only\), which has no equivalent$/)
    assert.match(leftAlone('{{ inputs.无.snippet.count }}'), /^uses inputs\.无\.snippet\.count as a number, which has no equivalent$/)
    assert.match(leftAlone('{{ inputs.无.term.ids | length }}'), /^uses the term list inputs\.无\.term\.ids in a way terms\(\) cannot express$/)
})

test('term lists become one terms() call, in the order of their parts', () => {
    const definitions = [EXTRA, custom('要求')]
    assert.equal(converted('{{ instruction.terms }}|{{ instruction.terms.value | trim }}'), '{{ terms(instruction) }}|{{ terms(instruction) | trim }}')
    assert.equal(converted('{% set t = instruction.terms | union(inputs["额外信息"].term) | union(inputs["额外信息"].termTag) %}{% if t.count %}{{ t.value }}{% endif %}', definitions),
        '{% set t = terms(instruction, inputs["额外信息"]) %}{% if t %}{{ t }}{% endif %}')
    assert.equal(converted('{{ termsfrom(inputs["额外信息"], inputs["要求"], inputs["额外信息"].actOutline, chapter.outline).value }}', definitions),
        '{{ terms(inputs["额外信息"].all, inputs["要求"], inputs["额外信息"].actOutlines, chapter.outline) }}')
    assert.equal(converted('{{ (instruction.terms | union(termsfrom(chapter.actOutline))).value }}', definitions), '{{ terms(instruction, act.outline) }}')
    // A list only ever joined to others goes, its parts inlined; one used on its own keeps the finished text.
    assert.equal(converted('{%- set a = termsfrom(chapter.outline) %}\n{%- set b = instruction.terms | union(a) %}\n{{ b.value }}'),
        '{% set b = terms(instruction, chapter.outline) %}\n{{ b }}')
    // .term alone: terms() adds the tags too, so only where the definition offers no tags.
    assert.equal(converted('{% set a = instruction.terms %}{{ a }}{{ (a | union(inputs["额外信息"].term)).value }}', [content('额外信息', {})]),
        '{% set a = terms(instruction) %}{{ a }}{{ terms(instruction, inputs["额外信息"]) }}')
    // A list named terms: the variable is renamed, the call is the function.
    assert.equal(converted('{% set terms = instruction.terms %}{% if terms.count %}{{ terms.value }}{% endif %}'),
        '{% set termsText = terms(instruction) %}{% if termsText %}{{ termsText }}{% endif %}')
})

test('term lists used in other ways are left', () => {
    const definitions = [EXTRA, custom('要求')]
    // trim on the list itself threw in the old engine too.
    assert.match(leftAlone('{{ instruction.terms | trim }}'), /it cannot be rendered to check the rewrite \(TypeError: str\.replace is not a function\)/)
    assert.match(leftAlone('{{ instruction.terms.text }}'), /uses the term list instruction\.terms\.text in a way terms\(\) cannot express/)
    assert.match(leftAlone('{% if instruction.terms %}x{% endif %}'), /in a way terms\(\) cannot express/)
    assert.match(leftAlone('{{ instruction.terms.count }}'), /in a way terms\(\) cannot express/)
    assert.match(leftAlone('{{ "x" ~ instruction.terms }}'), /in a way terms\(\) cannot express/)
    assert.match(leftAlone('{% set t = instruction.terms %}{% set t = inputs["额外信息"].term %}{{ t.value }}', definitions), /the term list "t" is set more than once/)
    assert.match(leftAlone('{% if x %}{% set t = instruction.terms %}{% endif %}{{ t.value }}', definitions), /the term list "t" is set inside a block/)
    assert.match(leftAlone('{{ termsfrom(instruction.terms).value }}'), /termsfrom\(\) is given a term list/)
    assert.match(leftAlone('{{ inputs["要求"].term.value }}', definitions), /input "要求" is not a content selection, so its \.term has no equivalent/)
    assert.match(leftAlone('{{ (x | union(y)).value }}'), /uses the union filter on something that is not a term list/)
    assert.match(leftAlone('{% set t = instruction.terms | union(inputs["额外信息"].term) %}{{ t.value }}', definitions),
        /terms\(\) gives the picked terms and the term tags of input "额外信息" together, and this list leaves out its \.termTag/)
    assert.match(leftAlone('{{ inputs["额外信息"].termTag.value }}', definitions), /leaves out its \.term$/)
})

test('roll of one die written out becomes range | random; any other roll is left', () => {
    assert.equal(converted('{{ roll("1d6") }}'), '{{ range(1, 7) | random }}')
    assert.equal(converted("{{ roll('d20') + 1 }}"), '{{ (range(1, 21) | random) + 1 }}')
    for (const call of ['roll("2d6")', 'roll(n)', 'roll("1d1001")']) assert.match(leftAlone(`{{ ${call} }}`), /roll\(\.\.\.\) is not a single die/)
})

test('or-chains keep one of the operands that became the same; neighbouring blocks merge only for the manuscript', () => {
    assert.equal(converted('{% if chapter.hasPreviousText or chapter.previousText %}{{ chapter.previousText }}{% endif %}'), '{% if chapter.textBefore %}{{ chapter.textBefore }}{% endif %}')
    // The author printed it twice; it stays twice.
    assert.equal(converted('{% if chapter.hasPreviousText %}A{% endif %}{% if chapter.previousText %}A{% endif %}'), '{% if chapter.textBefore %}A{% endif %}{% if chapter.textBefore %}A{% endif %}')
    // .manuscript prints the novel first, then acts, then chapters.
    const reversed = '{% if inputs.X.chapter.value %}{{ inputs.X.chapter.value }}{% endif %}{% if inputs.X.fullNovel.value %}{{ inputs.X.fullNovel.value }}{% endif %}'
    assert.match(leftAlone(reversed, [content('X', { act: { enabled: false } })]), /would print something else \(everything filled\)/)
})

// The built-in preset's AdditionalInfo component, as stored before the change (after the scene removal).
const ADDITIONAL_INFO = `{%- set additional = inputs["额外信息"] %}
{%- if additional.fullNovel.value or additional.act.value or additional.chapter.value %}

<AdditionalInfo>
补充正文或摘要。
{%- if additional.fullNovel.value %}

{{ additional.fullNovel.value }}
{%- endif %}
{%- if additional.act.value %}

{{ additional.act.value }}
{%- endif %}
{%- if additional.chapter.value %}

{{ additional.chapter.value }}
{%- endif %}
</AdditionalInfo>
{%- endif %}`

test('AdditionalInfo: the three manuscript parts become one .manuscript', () => {
    // Without a definition too: a new content selection has all three on.
    assert.equal(converted(ADDITIONAL_INFO), converted(ADDITIONAL_INFO, [EXTRA]))
    assert.equal(converted(ADDITIONAL_INFO, [EXTRA]), `{% set additional = inputs["额外信息"] %}
{% if additional.manuscript %}

<AdditionalInfo>
补充正文或摘要。
{% if additional.manuscript %}

{{ additional.manuscript }}
{% endif %}
</AdditionalInfo>
{% endif %}`)
})

test('minus signs go from lines that hold only tags, where the engine drops the whitespace anyway', () => {
    assert.equal(converted('前文\n\t{%- if chapter.hasPreviousText -%}\n{{- chapter.previousText }}\n{%- endif %}'), '前文\n\t{% if chapter.textBefore %}\n{{ chapter.textBefore }}\n{% endif %}')
    // Inline, or between two tags with whitespace between them, a minus still strips something.
    assert.equal(converted('前文：{{- chapter.previousText }}'), '前文：{{- chapter.textBefore }}')
    assert.equal(converted('{{ chapter.previousText }} {{- chapter.followText }}'), '{{ chapter.textBefore }} {{- chapter.textAfter }}')
    assert.equal(converted('{{ roll("1d6") }}{%- include "Identity" %}'), '{{ range(1, 7) | random }}{% include "Identity" %}')
    // Nothing else to convert: nothing changes.
    assert.deepEqual(convert('{%- if x %}\ny\n{%- endif %}'), { text: '{%- if x %}\ny\n{%- endif %}', changed: false, uncertain: [] })
})

test('the messages of a prompt are one template, in order', () => {
    assert.deepEqual(convertMessages(['{% set t = instruction.terms %}', '{{ t.value }}']), { texts: ['{% set t = terms(instruction) %}', '{{ t }}'], changed: true, uncertain: [] })
    assert.deepEqual(convertMessages(['{%- if chapter.hasPreviousText %}', '{{ chapter.previousText }}{% endif %}']).texts, ['{% if chapter.textBefore %}', '{{ chapter.textBefore }}{% endif %}'])
    const left = convertMessages(['{{ instruction.text }}', '{{ chapter.text }}'])
    assert.equal(left.changed, false)
    assert.deepEqual(left.texts, ['{{ instruction.text }}', '{{ chapter.text }}'])
})

test('a template Nunjucks rejects is left, and named only when it shows old syntax', () => {
    assert.match(leftAlone('{{ novel.outline. }}'), /Nunjucks cannot read it \(a syntax error\)/)
    assert.match(leftAlone('{{ chapter.previousText }}{% if %}'), /a syntax error/)
    assert.deepEqual(convert('{{ foo. }}'), { text: '{{ foo. }}', changed: false, uncertain: [] })
})

// ---------------------------------------------------------------------------
// The database step.

function createDatabase() {
    const db = new Database(':memory:')
    db.exec(`
        CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "username" TEXT NOT NULL);
        CREATE TABLE "Prompt" (
            "id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "category" TEXT NOT NULL,
            "messagesJson" TEXT NOT NULL DEFAULT '[]', "inputsJson" TEXT NOT NULL DEFAULT '[]',
            "historyJson" TEXT NOT NULL DEFAULT '[]', "ownerId" TEXT NOT NULL, "updatedAt" DATETIME NOT NULL
        );
        CREATE TABLE "${MARKER_TABLE}" ("id" INTEGER NOT NULL PRIMARY KEY);
        INSERT INTO "User" VALUES ('u1', 'writer'), ('u2', 'other');
    `)
    return db
}

function addPrompt(db, row) {
    db.prepare('INSERT INTO "Prompt" (id, name, category, messagesJson, inputsJson, historyJson, ownerId, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        row.id, row.name, row.category ?? 'component',
        JSON.stringify((row.messages ?? []).map((content, index) => ({ id: `${row.id}-m${index}`, role: index === 0 ? 'system' : 'user', content }))),
        JSON.stringify(row.inputs ?? []),
        JSON.stringify((row.history ?? []).map((value, index) => ({ id: `${row.id}-h${index}`, ts: Date.UTC(2026, 2, 13, 7, index), ...(typeof value === 'string' ? { value } : value) }))),
        row.ownerId ?? 'u1', '2026-12-01 00:00:00',
    )
}

const allPrompts = (db) => db.prepare('SELECT * FROM "Prompt" ORDER BY id').all()
const messagesOf = (db, id) => JSON.parse(db.prepare('SELECT messagesJson FROM "Prompt" WHERE id = ?').get(id).messagesJson).map((message) => message.content)
const historyOf = (db, id) => JSON.parse(db.prepare('SELECT historyJson FROM "Prompt" WHERE id = ?').get(id).historyJson).map((version) => version.value)
const left = (list) => `left ${list.length} template(s) as they were, for their owners to fix: ${list.join(' | ')}.`

test('components take the input types of the prompts that include them', () => {
    const db = createDatabase()
    const entry = (id, name, messages, inputs, ownerId) => addPrompt(db, { id, name, category: 'chapter_continuation', messages, inputs, ownerId })
    // Two entries disagree on X: the component they share is left; their own reads follow their own definitions.
    entry('a', 'A', ['{{ inputs.X.value }}{% include "Shared" %}'], [custom('X')])
    entry('b', 'B', ['{{ inputs.X.value }}{% include "Shared" %}'], [content('X')])
    addPrompt(db, { id: 'shared', name: 'Shared', messages: ['{{ inputs.X.value }}'] })
    // The entry's definition wins over the component's; then the first component in include order.
    entry('d', 'D', ['{% include "E" %}'], [custom('Y')])
    addPrompt(db, { id: 'e', name: 'E', messages: ['{{ inputs.Y.value }}'], inputs: [content('Y')] })
    entry('f', 'F', ['{% include "G" %}{% include "H" %}'], [])
    addPrompt(db, { id: 'g', name: 'G', messages: ['G'], inputs: [checkbox('Z')] })
    addPrompt(db, { id: 'h', name: 'H', messages: ['{% if inputs.Z.value %}Z{% endif %}{{ inputs.Z.value }}'], inputs: [custom('Z')] })
    // A component sees the variables of what includes it.
    entry('host', 'Host', ['{% set chapter = "x" %}{% include "Inner" %}{{ chapter }}'], [])
    addPrompt(db, { id: 'inner', name: 'Inner', messages: ['{{ chapter.previousText }}'] })
    // Included by nothing: read with its own definitions only, here none.
    addPrompt(db, { id: 'orphan', name: 'Orphan', messages: ['{{ inputs.额外信息.snippet.value }}'], ownerId: 'u2' })
    const before = allPrompts(db)

    assert.equal(convertPromptTemplates(db), `Prompt templates: converted 5 prompt(s) to the new template syntax (5 message(s), 0 history version(s)); ${left([
        'user "writer", prompt "Shared", message 1 (system): the prompts it is rendered in define input "x" as different types',
        'user "writer", prompt "Host", message 1 (system): a component it includes reads its variable "chapter"',
        'user "writer", prompt "Inner", message 1 (system): a template that includes it has its own variable "chapter"',
    ])}`)
    assert.deepEqual(messagesOf(db, 'a'), ['{{ inputs.X }}{% include "Shared" %}'])
    assert.deepEqual(messagesOf(db, 'b'), ['{{ inputs.X.all }}{% include "Shared" %}'])
    assert.deepEqual(messagesOf(db, 'e'), ['{{ inputs.Y }}'])
    assert.deepEqual(messagesOf(db, 'h'), ['{% if inputs.Z %}Z{% endif %}{{ "Z" if inputs.Z else "" }}'])
    assert.deepEqual(messagesOf(db, 'orphan'), ['{{ inputs.额外信息.snippets }}'])
    const after = allPrompts(db)
    for (const id of ['shared', 'host', 'inner', 'd', 'f', 'g']) assert.deepEqual(after.find((row) => row.id === id), before.find((row) => row.id === id), id)
})

test('history versions are converted in their place, with the prompt\'s other messages as they will be', () => {
    const db = createDatabase()
    addPrompt(db, { id: 'p', name: '续写', category: 'chapter_continuation', messages: ['{{ instruction.text }}', '{{ chapter.previousText }}'], history: [
        '{%- if chapter.hasPreviousText %}{{ instruction.text }}{% endif %}',
        '{{ chapter.text }}',
        '{{ novel.language }}',
        '{{ chapter.text | trim }}',
    ] })
    // Its second message reads the variable chapter, renamed; restored, this version leaves chapter to the context.
    addPrompt(db, { id: 'q', name: 'Shadow', category: 'chapter_continuation', messages: ['{% set chapter = 1 %}{{ chapter }}', '{{ chapter.previousText }}'], history: ['{{ instruction.text }}'] })
    addPrompt(db, { id: 'r', name: 'Minute', category: 'chapter_continuation', messages: ['{{ novel.language }}'], history: [
        { value: '{{ chapter.text }}', ts: Date.UTC(2026, 2, 13, 8, 0, 1) }, { value: '{{ chapter.text }}!', ts: Date.UTC(2026, 2, 13, 8, 0, 40) },
    ] })
    // Versions of one prompt left for the same reasons are named together.
    assert.equal(convertPromptTemplates(db), 'Prompt templates: converted 2 prompt(s) to the new template syntax (4 message(s), 1 history version(s)); '
        + 'left 5 template(s) as they were, for their owners to fix: '
        + 'user "writer", prompt "续写", 2 history versions from 2026-03-13 07:01 UTC to 2026-03-13 07:03 UTC: reads chapter.text, which has no equivalent | '
        + 'user "writer", prompt "Shadow", history version of 2026-03-13 07:00 UTC: restored, it would not render the same with the prompt\'s other messages as they are converted | '
        + 'user "writer", prompt "Minute", 2 history versions of 2026-03-13 08:00 UTC: reads chapter.text, which has no equivalent.')
    assert.deepEqual(messagesOf(db, 'p'), ['{{ instruction }}', '{{ chapter.textBefore }}'])
    assert.deepEqual(historyOf(db, 'p'), ['{% if chapter.textBefore %}{{ instruction }}{% endif %}', '{{ chapter.text }}', '{{ novel.language }}', '{{ chapter.text | trim }}'])
    assert.deepEqual(messagesOf(db, 'q'), ['{% set chapterText = 1 %}{{ chapterText }}', '{{ chapterText.previousText }}'])
    assert.deepEqual(historyOf(db, 'q'), ['{{ instruction.text }}'])
})

test('the step converts once, keeps the bytes of what needs nothing, and drops its marker', () => {
    const db = createDatabase()
    addPrompt(db, { id: 'root', name: '续写', category: 'chapter_continuation', messages: ['{{ instruction.text }}', '{% include "Info" %}'], inputs: [EXTRA], history: ['{{ instruction.text }}'] })
    addPrompt(db, { id: 'info', name: 'Info', messages: ['{%- if inputs["额外信息"].snippet.count %}\n{{ inputs["额外信息"].snippet.value }}\n{%- endif %}'] })
    addPrompt(db, { id: 'bad', name: 'Bad', messages: ['{{ chapter.text }}'], ownerId: 'u2' })
    // Already in the new syntax, or with nothing to convert but minus signs.
    addPrompt(db, { id: 'new', name: 'New', messages: ['{% if chapter.textBefore %}{{ terms(instruction) }}{% endif %}'] })
    addPrompt(db, { id: 'plain', name: 'Plain', messages: ['{%- if x %}\n{{ novel.language }}\n{%- endif %}'] })
    // Not JSON: not read.
    db.prepare('INSERT INTO "Prompt" VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('broken', 'Broken', 'component', 'not json', '[]', '[]', 'u1', '2026-12-01 00:00:00')
    const before = allPrompts(db)

    const summary = finishPromptTemplateSyntax(db)
    assert.equal(summary, `Prompt templates: converted 2 prompt(s) to the new template syntax (2 message(s), 1 history version(s)); ${left([
        'user "other", prompt "Bad", message 1 (system): reads chapter.text, which has no equivalent',
    ])}`)
    assert.deepEqual(messagesOf(db, 'root'), ['{{ instruction }}', '{% include "Info" %}'])
    assert.deepEqual(historyOf(db, 'root'), ['{{ instruction }}'])
    assert.deepEqual(messagesOf(db, 'info'), ['{% if inputs["额外信息"].snippets %}\n{{ inputs["额外信息"].snippets }}\n{% endif %}'])
    const after = allPrompts(db)
    for (const id of ['bad', 'new', 'plain', 'broken']) assert.deepEqual(after.find((row) => row.id === id), before.find((row) => row.id === id), id)
    for (const row of after) {
        assert.equal(row.updatedAt, '2026-12-01 00:00:00')
        assert.equal(row.inputsJson, before.find((item) => item.id === row.id).inputsJson)
    }
    // The other fields of a message stay as they were.
    assert.deepEqual(JSON.parse(after.find((row) => row.id === 'root').messagesJson).map(({ id, role }) => ({ id, role })), [{ id: 'root-m0', role: 'system' }, { id: 'root-m1', role: 'user' }])

    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(MARKER_TABLE), undefined)
    assert.equal(finishPromptTemplateSyntax(db), null)
    assert.deepEqual(allPrompts(db), after)
    // Converting again finds only what it left.
    assert.equal(convertPromptTemplates(db), `Prompt templates: ${left(['user "other", prompt "Bad", message 1 (system): reads chapter.text, which has no equivalent'])}`)
    assert.deepEqual(allPrompts(db), after)
})

test('a line that only includes a component opening with a blank line gets one before it, so included sections stay apart', () => {
    const db = createDatabase()
    // Components: opening with a blank line inside their if (the preset's way), converted or already new; or not.
    addPrompt(db, { id: 'first', name: 'First', messages: ['{%- if instruction.text %}\n\n<First>\n{{ instruction.text }}\n</First>\n{%- endif %}'] })
    addPrompt(db, { id: 'second', name: ' second ', messages: ['{% if chapter.textBefore %}\n\n<Second>\n{{ chapter.textBefore }}\n</Second>\n{% endif %}'] })
    addPrompt(db, { id: 'plain', name: 'Plain', messages: ['<Plain>\n{% if chapter.textBefore %}\n\n{{ chapter.textBefore }}\n{% endif %}\n</Plain>'] })
    // The blank line must come right before the first line of text; here a line of tags stands between.
    addPrompt(db, { id: 'tight', name: 'Tight', messages: ['{% if chapter.textBefore %}\n\n{% set x = 1 %}\n<Tight>{{ x }}</Tight>\n{% endif %}'] })
    // Another owner's component of a name this owner does not have.
    addPrompt(db, { id: 'theirs', name: 'Theirs', messages: ['{% if chapter.textBefore %}\n\n<Theirs>\n{% endif %}'], ownerId: 'u2' })
    // The preset's idiom: includes listed on neighbouring lines, the entry converted.
    addPrompt(db, { id: 'entry', name: '续写', category: 'chapter_continuation', messages: [
        '<Instruction>\n{{ instruction.text }}\n</Instruction>\n{%- include "First" %}',
        '{%- include "First" %}\n{%- include "Second" %}\n{%- include "Plain" %}\n{%- include "First" %}\n{%- include "Tight" %}\n{%- include "Theirs" %}\n{%- if chapter.hasPreviousText %}\n\n{{ chapter.previousText }}\n{%- endif %}',
    ], history: ['{{ instruction.text }}\n{%- include "First" %}', '前文\n{% include "Second" %}\n\n{% include "First" %}'] })
    // Nothing else to convert: only the blank lines change, and the minus signs of those includes.
    addPrompt(db, { id: 'same', name: 'Same', category: 'chapter_continuation', messages: [
        '{%- if chapter.textBefore %}\n{{ chapter.textBefore }}\n{%- endif %}\n\t{%- include "first" -%}\n前文{% include "First" %}\n{% include "First" %}{# 注 #}\n{% include "First" ignore missing %}\n{% include "Missing" %}\n{% include "First" %}',
    ] })
    // Left for its owner: untouched.
    addPrompt(db, { id: 'bad', name: 'Bad', category: 'chapter_continuation', messages: ['{{ chapter.text }}\n{% include "First" %}'] })

    assert.equal(convertPromptTemplates(db), `Prompt templates: converted 3 prompt(s) to the new template syntax (4 message(s), 2 history version(s)); ${left([
        'user "writer", prompt "Bad", message 1 (system): reads chapter.text, which has no equivalent',
    ])}`)
    assert.deepEqual(messagesOf(db, 'first'), ['{% if instruction %}\n\n<First>\n{{ instruction }}\n</First>\n{% endif %}'])
    assert.deepEqual(messagesOf(db, 'entry'), [
        '<Instruction>\n{{ instruction }}\n</Instruction>\n\n{% include "First" %}',
        '{% include "First" %}\n\n{% include "Second" %}\n{% include "Plain" %}\n\n{% include "First" %}\n{% include "Tight" %}\n{% include "Theirs" %}\n{% if chapter.textBefore %}\n\n{{ chapter.textBefore }}\n{% endif %}',
    ])
    assert.deepEqual(historyOf(db, 'entry'), ['{{ instruction }}\n\n{% include "First" %}', '前文\n\n{% include "Second" %}\n\n{% include "First" %}'])
    assert.deepEqual(messagesOf(db, 'same'), [
        '{%- if chapter.textBefore %}\n{{ chapter.textBefore }}\n{%- endif %}\n\n\t{% include "first" %}\n前文{% include "First" %}\n{% include "First" %}{# 注 #}\n{% include "First" ignore missing %}\n{% include "Missing" %}\n\n{% include "First" %}',
    ])
    assert.deepEqual(messagesOf(db, 'bad'), ['{{ chapter.text }}\n{% include "First" %}'])

    // A second run changes nothing.
    const after = allPrompts(db)
    assert.equal(convertPromptTemplates(db), `Prompt templates: ${left(['user "writer", prompt "Bad", message 1 (system): reads chapter.text, which has no equivalent'])}`)
    assert.deepEqual(allPrompts(db), after)
})

test('the migration leaves the marker, data-migration.cjs backs up first and runs the step', () => {
    assert.ok(DATA_MIGRATIONS.includes(PROMPT_TEMPLATE_SYNTAX))
    const db = openDatabase()
    migrate(db)
    insert(db, 'User', { id: 'u1', username: 'writer', email: 'u1@example.com', password: 'x' })
    insert(db, 'Prompt', { id: 'p', name: 'P', category: 'chapter_continuation', ownerId: 'u1', messagesJson: JSON.stringify([{ role: 'user', content: '{{ chapter.previousText }}' }]), updatedAt: 1 })
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(MARKER_TABLE))
    assert.match(finishPromptTemplateSyntax(db), /^Prompt templates: converted 1 prompt\(s\)/)
    assert.equal(JSON.parse(db.prepare('SELECT messagesJson FROM "Prompt"').get().messagesJson)[0].content, '{{ chapter.textBefore }}')
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(MARKER_TABLE), undefined)
    db.close()
})

// ---------------------------------------------------------------------------
// The built-in preset, as users have it installed: every revision converts completely.

const REPO_ROOT = path.resolve(__dirname, '..', '..')
const PRESET_PATH = 'web/src/presets/assets/preset-50l0ku.json'

/** The preset at a commit, or null when the git history is not there. */
function presetAt(commit) {
    try {
        return JSON.parse(execFileSync('git', ['show', `${commit}:${PRESET_PATH}`], { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
    } catch {
        return null
    }
}

/** 2.2 was never committed: it is 2.1 with the <Format> condition moved above its first line. */
function preset22(preset21) {
    const copy = structuredClone(preset21)
    const entry = copy.bundle.prompts[0].messages[0]
    const lines = entry.content.split('\n')
    const at = lines.indexOf('\t\t你的planning输出必须用如下的标签进行包裹：')
    assert.equal(lines[at + 1], '\t\t{%- if inputs["启用planning"].value %}')
    entry.content = [...lines.slice(0, at), lines[at + 1], lines[at], ...lines.slice(at + 2)].join('\n')
    return copy
}

const NEW_INPUT_FIELDS = new Set(['all', 'manuscript', 'snippets', 'actOutlines', 'chapterOutlines'])
const ALLOWED = { novel: new Set(['language', 'storySoFar', 'fullSummary']), chapter: new Set(['textBefore', 'textAfter', 'outline']), act: new Set(['outline']) }
const OLD_MEMBERS = new Set(['value', 'text', 'term', 'termTag', 'snippet', 'fullNovel', 'act', 'chapter', 'actOutline', 'chapterOutline', 'count', 'ids'])
const RESERVED = new Set(['novel', 'chapter', 'act', 'instruction', 'inputs', 'terms', 'range'])
const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'if', 'else', 'true', 'false', 'none'])

/** The code tokens of every tag of a template, without whitespace. */
function tagCode(text) {
    const tokens = nunjucks.lexer.lex(text)
    const tags = []
    let tag = null
    for (let token = tokens.nextToken(); token; token = tokens.nextToken()) {
        if (token.type === 'block-start' || token.type === 'variable-start') tag = { block: token.type === 'block-start', code: [] }
        else if (token.type === 'block-end' || token.type === 'variable-end') {
            tags.push(tag)
            tag = null
        } else if (tag && token.type !== 'whitespace') {
            tag.code.push(token)
        }
    }
    return tags
}

/** What in the templates of a prompt (its messages and components) spec section 2 does not allow. */
function namesOutsideTheSpec(templates) {
    const problems = []
    const tags = templates.flatMap((text) => {
        nunjucks.parser.parse(text)
        return tagCode(text)
    })
    const locals = new Set()
    for (const { block, code } of tags) {
        if (!block || code[0]?.value !== 'set') continue
        for (const token of code.slice(1)) {
            if (token.type === 'operator' && token.value === '=') break
            if (token.type === 'symbol') locals.add(token.value)
        }
    }
    for (const name of locals) if (RESERVED.has(name)) problems.push(`sets ${name}`)
    for (const { block, code } of tags) {
        code.forEach((token, index) => {
            const previous = code[index - 1]
            if (token.type !== 'symbol' || KEYWORDS.has(token.value) || (block && index === 0)) return
            if (previous?.type === 'pipe') {
                if (token.value === 'union') problems.push('union')
                return
            }
            if (previous?.type === 'operator' && previous.value === '.') return
            const members = []
            let i = index + 1
            for (;;) {
                const dot = code[i]?.type === 'operator' && code[i].value === '.' && code[i + 1]?.type === 'symbol'
                const literal = code[i]?.type === 'left-bracket' && code[i + 1]?.type === 'string' && code[i + 2]?.type === 'right-bracket'
                if (!dot && !literal) break
                members.push(code[i + 1].value)
                i += dot ? 2 : 3
            }
            const name = token.value
            const shown = [name, ...members].join('.')
            const call = code[index + 1]?.type === 'left-paren'
            if (ALLOWED[name]) {
                if (members.length !== 1 || !ALLOWED[name].has(members[0])) problems.push(shown)
            } else if (name === 'instruction') {
                if (members.length > 0) problems.push(shown)
            } else if (name === 'inputs') {
                if (members.length === 0 || members.length > 2 || (members.length === 2 && !NEW_INPUT_FIELDS.has(members[1]))) problems.push(shown)
            } else if (name === 'terms' || name === 'range') {
                if (!call) problems.push(shown)
            } else if (!locals.has(name) || members.some((member) => OLD_MEMBERS.has(member))) {
                problems.push(shown)
            }
        })
    }
    return problems
}

/** The preset installed for one user, converted; its prompts' texts after the scene removal and after this step. */
function convertPreset(preset) {
    const db = createDatabase()
    preset.bundle.prompts.forEach((prompt, index) => {
        let texts = prompt.messages.map((message) => message.content)
        const scenes = rewriteMessages(texts)
        assert.deepEqual(scenes.uncertain, [], `${prompt.name}: the scene removal left it`)
        if (scenes.changed) texts = scenes.texts
        addPrompt(db, { id: `p${index}`, name: prompt.name, category: prompt.category, messages: texts, inputs: prompt.inputs })
    })
    const summary = convertPromptTemplates(db)
    return { summary, prompts: preset.bundle.prompts.map((prompt, index) => ({ name: prompt.name, texts: messagesOf(db, `p${index}`) })) }
}

test('every revision of the built-in preset converts completely, to names spec section 2 allows', (t) => {
    const revisions = { '1.0 (5b5fc3e)': '5b5fc3e', '1.5 (58794d4)': '58794d4', '2.0 (e15aed7)': 'e15aed7', '2.1 (2875183)': '2875183' }
    const presets = Object.fromEntries(Object.entries(revisions).map(([label, commit]) => [label, presetAt(commit)]))
    if (Object.values(presets).some((preset) => !preset)) {
        t.skip('the git history of the preset is not available')
        return
    }
    presets['2.2'] = preset22(presets['2.1 (2875183)'])
    for (const [label, preset] of Object.entries(presets)) {
        const { summary, prompts } = convertPreset(preset)
        assert.match(summary, /^Prompt templates: converted \d+ prompt\(s\) to the new template syntax \(\d+ message\(s\), 0 history version\(s\)\)\.$/, label)
        assert.deepEqual(namesOutsideTheSpec(prompts.flatMap((prompt) => prompt.texts)), [], label)
    }

    const { prompts } = convertPreset(presets['2.2'])
    const text = (name) => prompts.find((prompt) => prompt.name === name).texts.join('\n---\n')
    assert.equal(text('TermKnowledge'), `{% set termsText = terms(instruction, inputs["额外信息"], act.outline, chapter.outline, inputs["额外信息"].actOutlines, inputs["额外信息"].chapterOutlines) %}
{% if termsText %}

<TermKnowledge>
{{ termsText }}
</TermKnowledge>
{% endif %}`)
    assert.equal(text('DetailedOutline').split('\n').slice(0, 2).join('\n'), `{% set actOutlineText = act.outline or inputs["额外信息"].actOutlines %}
{% set chapterOutlineText = chapter.outline or inputs["额外信息"].chapterOutlines %}`)
    assert.ok(text('预设-通用续写').includes('{% if chapter.outline or act.outline or inputs["额外信息"].chapterOutlines or inputs["额外信息"].actOutlines %}'))
    assert.ok(text('预设-通用续写').includes('{% if inputs["启用planning"] %}\n\t\t你的planning输出'))
    // The components open with a blank line, which the new engine trims where they are included.
    const second = prompts.find((prompt) => prompt.name === '预设-通用续写').texts[1]
    assert.ok(second.startsWith('{% include "TermKnowledge" %}\n\n{% include "SnippetInfo" %}\n\n{% include "AdditionalInfo" %}\n\n{% include "Outline" %}\n\n{% include "DetailedOutline" %}\n{% if chapter.textBefore %}\n\n<PreviousText>'), second)
})
