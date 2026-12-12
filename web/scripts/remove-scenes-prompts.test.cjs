/* eslint-disable @typescript-eslint/no-require-imports */
// scripts/remove-scenes-prompts.cjs: prompt templates, input definitions and draft snapshots rewritten from
// scenes to chapters.

const assert = require('node:assert/strict')
const test = require('node:test')

const Database = require('better-sqlite3')
const nunjucks = require('nunjucks')

const {
    analyzeTemplate,
    rewriteInputDefinition,
    rewriteMessages,
    rewritePromptData,
    rewriteSelections,
    rewriteSnapshot,
    rewriteTemplate,
} = require('./remove-scenes-prompts.cjs')

const rewritten = (text, options) => {
    const result = rewriteTemplate(text, options)
    assert.deepEqual(result.uncertain, [], `expected a rewrite of ${text}`)
    return result.text
}
const leftAlone = (text, options) => {
    const result = rewriteTemplate(text, options)
    assert.equal(result.changed, false)
    assert.equal(result.text, text)
    assert.ok(result.uncertain.length > 0, `expected ${text} to be left for review`)
    return result.uncertain.join('; ')
}

// The built-in preset's AdditionalInfo component, as stored before the change.
const ADDITIONAL_INFO = `{%- set additional = inputs["额外信息"] %}
{%- if additional.fullNovel.value or additional.act.value or additional.chapter.value or additional.scene.value %}

<AdditionalInfo>
以下是作者指定需要重点关注的补充正文或摘要。请结合本次写作要求或问题，关注其中的情节、背景和细节。
{%- if additional.fullNovel.value %}

{{ additional.fullNovel.value }}
{%- endif %}
{%- if additional.act.value %}

{{ additional.act.value }}
{%- endif %}
{%- if additional.chapter.value %}

{{ additional.chapter.value }}
{%- endif %}
{%- if additional.scene.value %}

{{ additional.scene.value }}
{%- endif %}
</AdditionalInfo>
{%- endif %}`

const RELEVANT_STORY = `{%- if inputs["额外信息"].chapter.count %}
<RelevantChapter>
{{ inputs["额外信息"].chapter.value }}
</RelevantChapter>
{%- endif %}

{%- if inputs["额外信息"].scene.count %}
<SelectedScenes>
{{ inputs["额外信息"].scene.text }}
</SelectedScenes>
{{ inputs["额外信息"].scene.value | trim }}
{%- endif %}
`

test('the context object scene becomes chapter, with the outline keys renamed', () => {
    assert.equal(rewritten('{{ scene.text }}|{{ scene.previousText }}|{{ scene.followText }}'), '{{ chapter.text }}|{{ chapter.previousText }}|{{ chapter.followText }}')
    assert.equal(
        rewritten('{% if scene.hasPreviousText and scene.hasFollowText %}x{% endif %}'),
        '{% if chapter.hasPreviousText and chapter.hasFollowText %}x{% endif %}',
    )
    assert.equal(
        rewritten('{% if scene.hasChapterOutline or scene.hasActOutline %}{{ scene.chapterOutline }}/{{ scene.actOutline }}{% endif %}'),
        '{% if chapter.hasOutline or chapter.hasActOutline %}{{ chapter.outline }}/{{ chapter.actOutline }}{% endif %}',
    )
    // A key `scene` never had keeps its name: it read nothing before and reads nothing now.
    assert.equal(rewritten('{% if scene.hasfollowText %}x{% endif %}'), '{% if chapter.hasfollowText %}x{% endif %}')
})

test('whitespace control, filters, bracket keys, not, and function arguments', () => {
    assert.equal(
        rewritten('a\n{%- if scene.hasPreviousText -%}\n{{- scene.previousText -}}\n{%- endif -%}\nb'),
        'a\n{%- if chapter.hasPreviousText -%}\n{{- chapter.previousText -}}\n{%- endif -%}\nb',
    )
    assert.equal(rewritten('{{ scene.text | trim | replace("a", "b") }}'), '{{ chapter.text | trim | replace("a", "b") }}')
    assert.equal(rewritten(`{{ scene["text"] }}{{ scene['chapterOutline'] }}{{ scene [ "hasChapterOutline" ] }}`), `{{ chapter["text"] }}{{ chapter['outline'] }}{{ chapter [ "hasOutline" ] }}`)
    assert.equal(rewritten('{% if not scene.hasPreviousText %}start{% endif %}'), '{% if not chapter.hasPreviousText %}start{% endif %}')
    assert.equal(
        rewritten('{%- set terms = termsfrom(scene.actOutline, scene.chapterOutline, inputs["额外信息"].chapterOutline) %}{{ terms.value }}'),
        '{%- set terms = termsfrom(chapter.actOutline, chapter.outline, inputs["额外信息"].chapterOutline) %}{{ terms.value }}',
    )
    assert.equal(rewritten('{{ scene.previousText if scene.hasPreviousText else "none" }}'), '{{ chapter.previousText if chapter.hasPreviousText else "none" }}')
})

test('scene in text, comments, string literals, raw blocks and as a member stays', () => {
    const text = [
        'The scene.text of {{ scene.text }} ends here.',
        '{# scene.text is the prose #}',
        '{{ "scene.text" }}{{ \'scene\' }}',
        '{% raw %}{{ scene.text }}{% endraw %}',
        '{% set foo = { scene: { text: "x" } } %}{{ foo.scene.text }}{{ foo["scene"] }}',
        '{{ novel.scene }}{{ instruction.scene }}',
    ].join('\n')
    assert.equal(rewritten(text), text.replace('of {{ scene.text }}', 'of {{ chapter.text }}'))
})

test('local variables named scene are left alone', () => {
    assert.equal(rewritten('{% set scene = "mine" %}{{ scene }}'), '{% set scene = "mine" %}{{ scene }}')
    assert.equal(
        rewritten('{{ scene.text }}{% set scene = scene.text %}{{ scene }}'),
        '{{ chapter.text }}{% set scene = chapter.text %}{{ scene }}',
    )
    assert.equal(
        rewritten('{% for scene in [1, 2] %}{{ scene }}{% else %}{{ scene.text }}{% endfor %}{{ scene.text }}'),
        '{% for scene in [1, 2] %}{{ scene }}{% else %}{{ chapter.text }}{% endfor %}{{ chapter.text }}',
    )
    assert.equal(
        rewritten('{% macro show(scene, other=scene.text) %}{{ scene }}{% endmacro %}{{ show(1) }}'),
        '{% macro show(scene, other=chapter.text) %}{{ scene }}{% endmacro %}{{ show(1) }}',
    )
    assert.equal(rewritten('{{ f(scene=1) }}{{ scene.text }}'), '{{ f(scene=1) }}{{ chapter.text }}')
    // A set inside a branch may or may not have run.
    assert.match(leftAlone('{% if x %}{% set scene = 1 %}{% endif %}{{ scene.text }}'), /local variable/)
})

test('a template that already has a chapter of its own, or reads it, is left alone', () => {
    assert.match(leftAlone('{% for chapter in list %}{{ scene.text }}{% endfor %}'), /own variable "chapter"/)
    assert.match(leftAlone('{{ chapter.title }}{{ scene.text }}'), /already reads "chapter"/)
    assert.match(leftAlone('{{ scene.outline }}'), /would start reading "chapter.outline"/)
    // The object itself prints differently: its keys changed.
    assert.match(leftAlone('{{ scene | dump }}'), /change what the template prints/)
    // Already rewritten: nothing to do, nothing to report.
    assert.deepEqual(rewriteTemplate('{{ chapter.text }}{{ chapter.outline }}'), { text: '{{ chapter.text }}{{ chapter.outline }}', changed: false, uncertain: [] })
})

test('an input printing its chapters and scenes loses the scene part (AdditionalInfo)', () => {
    const next = rewritten(ADDITIONAL_INFO)
    assert.equal(next, ADDITIONAL_INFO
        .replace(' or additional.scene.value %}', ' %}')
        .replace('\n{%- if additional.scene.value %}\n\n{{ additional.scene.value }}\n{%- endif %}', ''))
    // With the scenes folded into the chapters, the new template prints what the old one printed.
    const env = new nunjucks.Environment(null, { autoescape: false })
    const list = (value) => ({ count: value ? 1 : 0, text: value, value })
    const context = (chapter, scene) => ({ inputs: { 额外信息: { fullNovel: list(''), act: list('ACT'), chapter: list(chapter), ...(scene === undefined ? {} : { scene: list(scene) }) } } })
    assert.equal(env.renderString(next, context('CH\n\nSC')), env.renderString(ADDITIONAL_INFO, context('CH', 'SC')))
    assert.equal(env.renderString(next, context('SC')), env.renderString(ADDITIONAL_INFO, context('', 'SC')))
    assert.equal(env.renderString(next, context('')), env.renderString(ADDITIONAL_INFO, context('', '')))
})

test('an input read directly, with the scene block printing titles and prose (RelevantStory)', () => {
    assert.equal(rewritten(RELEVANT_STORY), `{%- if inputs["额外信息"].chapter.count %}
<RelevantChapter>
{{ inputs["额外信息"].chapter.value }}
</RelevantChapter>
{%- endif %}
`)
    // The chapter part prints titles only: the scene prose would have nowhere to go.
    assert.match(leftAlone(RELEVANT_STORY.replace('{{ inputs["额外信息"].chapter.value }}', '{{ inputs["额外信息"].chapter.text }}')), /cannot be removed cleanly/)
})

test('scene parts that cannot be removed cleanly leave the template alone', () => {
    const input = 'inputs["X"]'
    // Printed outside a block of its own.
    assert.match(leftAlone(`{{ ${input}.chapter.value }}{{ ${input}.scene.value }}`), /cannot be removed cleanly/)
    // The block has an else branch.
    assert.match(leftAlone(`{{ ${input}.chapter.value }}{% if ${input}.scene.count %}{{ ${input}.scene.value }}{% else %}none{% endif %}`), /cannot be removed cleanly/)
    // `count` can be true while `value` is empty, so `chapter.value` does not stand in for `scene.count`.
    assert.match(leftAlone(`{% if ${input}.chapter.value or ${input}.scene.count %}x{% endif %}{{ ${input}.chapter.value }}`), /cannot be removed cleanly/)
    // Removing the block would let the endif's `-%}` strip the newline after it.
    assert.match(
        leftAlone(`A{%- if ${input}.chapter.count -%}{{ ${input}.chapter.value }}{%- endif -%}\n{% if ${input}.scene.count %}{{ ${input}.scene.value }}{% endif %}\n   B`),
        /cannot be removed cleanly/,
    )
    // A disjunct next to a chapter disjunct goes, wherever it stands in the chain.
    assert.equal(
        rewritten(`{% if ${input}.scene.value or ${input}.chapter.count %}{{ ${input}.chapter.value }}{% elif ${input}.act.count or ${input}.scene.count or ${input}.chapter.text %}y{% endif %}`),
        `{% if ${input}.chapter.count %}{{ ${input}.chapter.value }}{% elif ${input}.act.count or ${input}.chapter.text %}y{% endif %}`,
    )
})

test('an input printing only its scenes prints its chapters', () => {
    assert.equal(
        rewritten('{% if inputs["X"].scene.count %}<S>{{ inputs.X.scene.text }}: {{ inputs["X"]["scene"].value }}</S>{% endif %}'),
        '{% if inputs["X"].chapter.count %}<S>{{ inputs.X.chapter.text }}: {{ inputs["X"]["chapter"].value }}</S>{% endif %}',
    )
    assert.equal(
        rewritten('{% set extra = inputs["X"] %}{% if not extra.scene.count %}none{% endif %}{{ extra.scene }}'),
        '{% set extra = inputs["X"] %}{% if not extra.chapter.count %}none{% endif %}{{ extra.chapter }}',
    )
    // Its whole value already holds the chapters: printing them again would double them.
    assert.match(leftAlone('{{ inputs["X"].value }}{{ inputs["X"].scene.value }}'), /printed twice/)
})

test('a scene read through an unknown name or a computed key is not guessed at', () => {
    assert.match(leftAlone('{{ foo.scene.text }}{{ scene.text }}'), /cannot be traced to one prompt input/)
    assert.match(leftAlone('{% for name, item in inputs %}{{ item.scene.value }}{% endfor %}'), /cannot be traced/)
    assert.match(leftAlone('{{ inputs["X"][key].value }}'), /computed name/)
    assert.match(leftAlone('{% set extra = inputs["X"] if a else inputs["Y"] %}{{ extra.scene.value }}'), /cannot be traced/)
})

test('templates rendered together: renaming a scene part must not double the chapters', () => {
    const component = '{%- if inputs["X"].scene.count %}{{ inputs["X"].scene.value }}{% endif %}'
    // Input names match the way the app matches them: trimmed, any case.
    assert.match(leftAlone(component, { others: [analyzeTemplate('{{ inputs["x "].chapter.value }}')] }), /printed twice/)
    assert.match(leftAlone(component, { others: [analyzeTemplate('{{ inputs.X.value }}')] }), /printed twice/)
    assert.match(leftAlone(component, { others: [analyzeTemplate('{{ extra.chapter.value }}')] }), /printed twice/)
    assert.equal(
        rewritten(component, { others: [analyzeTemplate('{{ inputs["Y"].chapter.value }}{{ inputs["X"].term.value }}')] }),
        '{%- if inputs["X"].chapter.count %}{{ inputs["X"].chapter.value }}{% endif %}',
    )
})

test('the messages of a prompt are read as one template, in order, as the app renders them', () => {
    const together = (texts) => {
        const result = rewriteMessages(texts)
        assert.deepEqual(result.uncertain, [], `expected a rewrite of ${texts.join(' | ')}`)
        return result.texts
    }
    const leftTogether = (texts) => {
        const result = rewriteMessages(texts)
        assert.equal(result.changed, false)
        assert.deepEqual(result.texts, texts)
        return result.uncertain.join('; ')
    }
    // A variable set in one message is seen in the next.
    assert.match(leftTogether(['{% set chapter = "X" %}', '{{ scene.text }}']), /own variable "chapter"/)
    // `scene` here is the first message's variable, holding the input's chapters: it stays as it is.
    assert.equal(leftTogether(['{% set scene = inputs["I"].chapter %}', '{{ scene.value }}']), '')
    // A variable of another name, or a `chapter` set only after the read, is no reason to stop.
    assert.deepEqual(
        together(['{% set other = "X" %}{{ other }}', '{{ scene.text }}', '{% set chapter = "Y" %}{{ chapter }}']),
        ['{% set other = "X" %}{{ other }}', '{{ chapter.text }}', '{% set chapter = "Y" %}{{ chapter }}'],
    )
    assert.deepEqual(together(['{% for scene in list %}', '{{ scene }}{% endfor %}{{ scene.text }}']), ['{% for scene in list %}', '{{ scene }}{% endfor %}{{ chapter.text }}'])
    // The render comparison sees the whole prompt: the second message prints the first one's alias of scene.
    assert.match(leftTogether(['{% set s = scene %}', '{{ s.chapterOutline }}']), /change what the template prints/)
    // Two messages reading the same input's scenes: renamed together, nothing is printed twice.
    assert.deepEqual(together(['{{ inputs.X.scene.value }}', '{{ inputs.X.scene.text }}']), ['{{ inputs.X.chapter.value }}', '{{ inputs.X.chapter.text }}'])
    // A block running from one message into the next is not cut in two.
    assert.match(
        leftTogether(['{{ inputs.X.chapter.value }}{% if inputs.X.scene.count %}', '{{ inputs.X.scene.value }}{% endif %}']),
        /from one message into another/,
    )
})

test('a component sees the variables of what includes it', () => {
    assert.match(leftAlone('{{ scene.text }}', { outer: new Set(['chapter']) }), /includes it has its own variable "chapter"/)
    assert.match(leftAlone('{{ scene.text }}', { outer: new Set(['scene']) }), /variable of a template that includes it/)
    assert.match(leftAlone('{{ scene.text }}{% if %}', { outer: new Set(['chapter']) }), /syntax error/)
    assert.equal(rewritten('{{ scene.text }}{{ inputs.X.scene.value }}', { outer: new Set(['other']) }), '{{ chapter.text }}{{ inputs.X.chapter.value }}')
})

test('a template Nunjucks rejects only has scene itself renamed', () => {
    assert.equal(rewritten('{%- if scene.hasPreviousText %}\n{{ scene.previousText }}\n{% if x %}'), '{%- if chapter.hasPreviousText %}\n{{ chapter.previousText }}\n{% if x %}')
    assert.match(leftAlone('{{ inputs["X"].scene.value }}{% if x %}'), /syntax error/)
    assert.match(leftAlone('{% for scene in x %}{{ scene.text }}{% if %}'), /syntax error/)
    assert.match(leftAlone('{{ scene.text }} #} {% raw %}'), /syntax error/)
})

test('content-selection definitions merge the scene option into chapter', () => {
    const definition = (options) => ({ id: 'in_1', type: 'content_selection', name: 'X', description: null, required: false, collapsed: false, contentSelection: { allowMultiple: true, displayName: '', options } })
    const options = (chapter, scene, label = { enabled: true, actTreatAs: 'summary', sceneTreatAs: 'summary' }) => ({
        fullNovel: { enabled: true, treatAs: 'summary' }, act: { enabled: true, treatAs: 'summary' }, chapter, scene, snippet: { enabled: true }, label, termTag: { enabled: false },
    })
    const merged = (chapter, scene) => rewriteInputDefinition(definition(options(chapter, scene))).contentSelection.options

    const result = merged({ enabled: true, treatAs: 'full_text' }, { enabled: true, treatAs: 'summary' })
    assert.deepEqual(Object.keys(result), ['fullNovel', 'act', 'chapter', 'snippet', 'label', 'termTag'])
    assert.deepEqual(result.chapter, { enabled: true, treatAs: 'full_text' })
    assert.deepEqual(result.label, { enabled: true, actTreatAs: 'summary', chapterTreatAs: 'summary' })
    assert.deepEqual(merged({ enabled: false, treatAs: 'full_text' }, { enabled: true, treatAs: 'summary' }).chapter, { enabled: true, treatAs: 'summary' })
    assert.deepEqual(merged({ enabled: false, treatAs: 'full_text' }, { enabled: false, treatAs: 'summary' }).chapter, { enabled: false, treatAs: 'full_text' })
    assert.deepEqual(merged({ enabled: true, treatAs: 'summary' }, { enabled: false, treatAs: 'full_text' }).chapter, { enabled: true, treatAs: 'summary' })
    // Missing values read as the editor reads them.
    assert.deepEqual(merged({ enabled: false }, {}).chapter, { enabled: true, treatAs: 'full_text' })
    const noChapter = options(undefined, { enabled: false, treatAs: 'summary' })
    delete noChapter.chapter
    assert.deepEqual(rewriteInputDefinition(definition(noChapter)).contentSelection.options.chapter, { enabled: true, treatAs: 'full_text' })

    // Done already, or not a content selection: the same object.
    const done = rewriteInputDefinition(definition(options({ enabled: true, treatAs: 'full_text' }, { enabled: true, treatAs: 'full_text' })))
    assert.equal(rewriteInputDefinition(done), done)
    const custom = { id: 'in_2', type: 'custom', name: 'Y', custom: {} }
    assert.equal(rewriteInputDefinition(custom), custom)
})

test('selected scenes become their chapters, once', () => {
    const map = new Map([['s1', 'c1'], ['s2', 'c1'], ['s3', 'c2'], ['s4', 'c3']])
    const stats = {}
    const next = rewriteSelections([
        { kind: 'scene', sceneId: 's1' },
        { kind: 'term', termId: 't1' },
        { kind: 'scene', sceneId: 's2' },
        { kind: 'scene', sceneId: 's3' },
        { kind: 'chapter', chapterId: 'c2' },
        { kind: 'scene', sceneId: 'gone' },
        { kind: 'chapter_outline', chapterId: 'c1' },
    ], map, stats)
    assert.deepEqual(next, [
        { kind: 'chapter', chapterId: 'c1' },
        { kind: 'term', termId: 't1' },
        { kind: 'chapter', chapterId: 'c2' },
        { kind: 'chapter_outline', chapterId: 'c1' },
    ])
    assert.deepEqual(stats, { moved: 1, merged: 2, dropped: 1 })
    const none = [{ kind: 'chapter', chapterId: 'c1' }]
    assert.equal(rewriteSelections(none, map), none)
})

test('draft snapshots: definitions, values and the inputs handed to Agent', () => {
    const map = new Map([['s1', 'c1']])
    const definition = { id: 'in_1', type: 'content_selection', name: '额外信息', contentSelection: { options: { chapter: { enabled: false, treatAs: 'full_text' }, scene: { enabled: true, treatAs: 'summary' } } } }
    const snapshot = {
        promptId: 'p', promptName: 'P', instruction: 'write the scene', termIds: [], missingInputs: [], modelRefs: [],
        inputs: { custom: { 字数: { dropdownOptionIds: [], text: '2000' } }, checkbox: {}, contentSelection: { 额外信息: [{ kind: 'scene', sceneId: 's1' }] } },
        inputDefinitions: [definition],
        inputValues: { 额外信息: { kind: 'content_selection', selections: [{ kind: 'scene', sceneId: 's1' }] }, 字数: { kind: 'custom', dropdownOptionIds: [], text: '2000' } },
        messages: [{ role: 'user', content: 'Rendered {{ scene.text }} stays as it was sent.' }],
    }
    const next = rewriteSnapshot(snapshot, map)
    assert.deepEqual(next, {
        ...snapshot,
        inputs: { ...snapshot.inputs, contentSelection: { 额外信息: [{ kind: 'chapter', chapterId: 'c1' }] } },
        inputDefinitions: [{ ...definition, contentSelection: { options: { chapter: { enabled: true, treatAs: 'summary' } } } }],
        inputValues: { ...snapshot.inputValues, 额外信息: { kind: 'content_selection', selections: [{ kind: 'chapter', chapterId: 'c1' }] } },
    })
    assert.equal(next.inputValues.字数, snapshot.inputValues.字数)
    assert.equal(rewriteSnapshot(next, map), next)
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
            "modelRefsJson" TEXT NOT NULL DEFAULT '[]', "description" TEXT, "historyJson" TEXT NOT NULL DEFAULT '[]',
            "ownerId" TEXT NOT NULL, "updatedAt" DATETIME NOT NULL
        );
        CREATE TABLE "ContinuationDraft" (
            "panelId" TEXT NOT NULL PRIMARY KEY, "novelId" TEXT NOT NULL, "chapterId" TEXT NOT NULL,
            "promptSnapshotJson" TEXT, "content" TEXT NOT NULL DEFAULT '', "updatedAt" DATETIME NOT NULL
        );
        CREATE TABLE "_SceneChapterMap" ("sceneId" TEXT PRIMARY KEY, "chapterId" TEXT NOT NULL);
        INSERT INTO "User" VALUES ('u1', 'writer'), ('u2', 'other');
        INSERT INTO "_SceneChapterMap" VALUES ('s1', 'c1'), ('s2', 'c1');
    `)
    return db
}

const contentSelection = (name) => ({
    id: `in_${name}`, type: 'content_selection', name, description: null, required: false, collapsed: false,
    contentSelection: { allowMultiple: true, displayName: '', options: {
        chapter: { enabled: true, treatAs: 'full_text' }, scene: { enabled: true, treatAs: 'full_text' },
        label: { enabled: false, actTreatAs: 'summary', sceneTreatAs: 'full_text' },
    } },
})

function addPrompt(db, row) {
    db.prepare('INSERT INTO "Prompt" (id, name, category, messagesJson, inputsJson, historyJson, ownerId, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        row.id, row.name, row.category ?? 'component',
        JSON.stringify((row.messages ?? []).map((content, index) => ({ id: `${row.id}-m${index}`, role: index === 0 ? 'system' : 'user', content }))),
        JSON.stringify(row.inputs ?? []),
        JSON.stringify((row.history ?? []).map((value, index) => ({ id: `${row.id}-h${index}`, ts: Date.UTC(2026, 2, 13, 7, index), value }))),
        row.ownerId ?? 'u1', '2026-12-01 00:00:00',
    )
}

const allRows = (db) => ({
    Prompt: db.prepare('SELECT * FROM "Prompt" ORDER BY id').all(),
    ContinuationDraft: db.prepare('SELECT * FROM "ContinuationDraft" ORDER BY panelId').all(),
})

test('the step rewrites prompts, history and drafts once, and names what it left', () => {
    const db = createDatabase()
    const continuation = '{%- include "AdditionalInfo" %}\n{%- include "SceneOnly" %}\n{% if scene.hasPreviousText %}{{ scene.previousText }}{% endif %}'
    addPrompt(db, { id: 'root', name: '续写', category: 'chapter_continuation', messages: ['{{ instruction.text }}', continuation], inputs: [contentSelection('额外信息')] })
    const block = (collection) => `{% if inputs["额外信息"].${collection}.count %}{{ inputs["额外信息"].${collection}.value }}{% endif %}`
    addPrompt(db, { id: 'info', name: 'AdditionalInfo', messages: [ADDITIONAL_INFO], history: [
        block('chapter') + block('scene'),
        // Printed outside a block of its own.
        '{{ inputs["额外信息"].scene.value }}{{ inputs["额外信息"].chapter.value }}',
        '{{ scene.text }}',
    ] })
    // Rendered with AdditionalInfo, which prints the chapters of the same input.
    addPrompt(db, { id: 'only', name: 'SceneOnly', messages: ['{%- if inputs["额外信息"].scene.count %}{{ inputs["额外信息"].scene.value }}{% endif %}'] })
    // Rendered with nothing: its scenes become chapters.
    addPrompt(db, { id: 'orphan', name: 'Orphan', ownerId: 'u2', messages: ['{%- if inputs["额外信息"].scene.count %}{{ inputs["额外信息"].scene.value }}{% endif %}'] })
    addPrompt(db, { id: 'plain', name: 'Plain', messages: ['{{ novel.outline }} with a scene in prose'], history: ['{{ novel.language }}'], inputs: [{ id: 'in_c', type: 'checkbox', name: 'C', checkbox: { displayName: 'C', defaultChecked: true } }] })
    const snapshot = { promptId: 'root', inputs: { contentSelection: { 额外信息: [{ kind: 'scene', sceneId: 's1' }, { kind: 'scene', sceneId: 's2' }] } }, inputDefinitions: [contentSelection('额外信息')], inputValues: { 额外信息: { kind: 'content_selection', selections: [{ kind: 'scene', sceneId: 's1' }, { kind: 'scene', sceneId: 's9' }] } }, messages: [] }
    db.prepare('INSERT INTO "ContinuationDraft" VALUES (?, ?, ?, ?, ?, ?)').run('panel', 'n', 'c1', JSON.stringify(snapshot), 'draft', '2026-12-01 00:00:00')
    db.prepare('INSERT INTO "ContinuationDraft" VALUES (?, ?, ?, ?, ?, ?)').run('empty', 'n', 'c1', null, '', '2026-12-01 00:00:00')
    const before = allRows(db)

    const left = 'left 2 template(s) as they were, to fix by hand: '
        + 'user "writer", prompt "AdditionalInfo", history version of 2026-03-13 07:01 UTC: the "额外信息" scene part cannot be removed cleanly | '
        + 'user "writer", prompt "SceneOnly", message 1 (system): "额外信息" scenes would be printed twice once they are chapters.'
    assert.equal(rewritePromptData(db), 'Prompts: rewrote scene macros in 3 prompt(s) (3 message(s), 2 history version(s)); '
        + 'merged the scene option into chapter in 1 input definition(s) of 1 prompt(s); '
        + 'updated the prompt snapshot of 1 continuation draft(s) (selected scenes: 1 became their chapter, 1 had no chapter and were dropped); '
        + left)

    const after = allRows(db)
    const prompt = (id) => after.Prompt.find((row) => row.id === id)
    const messages = (id) => JSON.parse(prompt(id).messagesJson).map((message) => message.content)
    assert.deepEqual(messages('root'), ['{{ instruction.text }}', continuation.replace('if scene.hasPreviousText %}{{ scene.previousText', 'if chapter.hasPreviousText %}{{ chapter.previousText')])
    assert.ok(!messages('info')[0].includes('scene'))
    assert.deepEqual(JSON.parse(prompt('info').historyJson), JSON.parse(before.Prompt.find((row) => row.id === 'info').historyJson).map((version, index) => ({
        ...version, value: [block('chapter'), version.value, '{{ chapter.text }}'][index],
    })))
    assert.deepEqual(messages('orphan'), ['{%- if inputs["额外信息"].chapter.count %}{{ inputs["额外信息"].chapter.value }}{% endif %}'])
    assert.deepEqual(JSON.parse(prompt('root').inputsJson)[0].contentSelection.options, {
        chapter: { enabled: true, treatAs: 'full_text' }, label: { enabled: false, actTreatAs: 'summary', chapterTreatAs: 'full_text' },
    })
    const draft = JSON.parse(after.ContinuationDraft.find((row) => row.panelId === 'panel').promptSnapshotJson)
    assert.deepEqual(draft.inputs.contentSelection.额外信息, [{ kind: 'chapter', chapterId: 'c1' }])
    assert.deepEqual(draft.inputValues.额外信息.selections, [{ kind: 'chapter', chapterId: 'c1' }])
    assert.equal(draft.inputDefinitions[0].contentSelection.options.scene, undefined)

    // Rows with nothing to change keep their bytes; nothing touches updatedAt.
    const unchanged = (table, key, id) => assert.deepEqual(after[table].find((row) => row[key] === id), before[table].find((row) => row[key] === id))
    unchanged('Prompt', 'id', 'only')
    unchanged('Prompt', 'id', 'plain')
    unchanged('ContinuationDraft', 'panelId', 'empty')
    for (const row of after.Prompt) assert.equal(row.updatedAt, '2026-12-01 00:00:00')
    assert.equal(prompt('info').inputsJson, '[]')

    // Again: only the templates left for review are named; nothing changes.
    assert.equal(rewritePromptData(db), `Prompts: ${left}`)
    assert.deepEqual(allRows(db), after)
})

test('the step reads a prompt as it renders: messages together, versions in their place, components where included', () => {
    const db = createDatabase()
    const run = (id, name, messages, history) => addPrompt(db, { id, name, category: 'chapter_continuation', messages, history })
    run('a', 'SetChapter', ['{% set chapter = "X" %}{{ chapter }}', '{{ scene.text }}'])
    run('b', 'SetScene', ['{% set scene = inputs["I"].chapter %}', '{{ scene.value }}'])
    run('ok', 'Sibling', ['{% set other = "X" %}{{ other }}', '{{ scene.text }}', '{% set chapter = "Y" %}{{ chapter }}'], [
        // Restored, it sets chapter before the second message reads scene.
        '{% set chapter = "old" %}{{ chapter }}',
        '{{ scene.previousText }}',
    ])
    // Its messages stay as they are, so a version can only be restored with the second one unchanged.
    run('fit', 'Fit', ['{% set chapter = 1 %}{{ chapter }}', '{{ scene.followText }}'], ['{{ instruction.text }}'])
    // Included where chapter is set; the other user's component of the same name is not.
    addPrompt(db, { id: 'inner', name: 'Inner', messages: ['{{ scene.text }}'] })
    run('host', 'Host', ['{% set chapter = "X" %}{% include "Inner" %}'])
    addPrompt(db, { id: 'inner2', name: 'Inner', messages: ['{{ scene.text }}'], ownerId: 'u2' })
    addPrompt(db, { id: 'host2', name: 'Host', category: 'chapter_continuation', messages: ['{% set other = 1 %}{% include "Inner" %}'], ownerId: 'u2' })
    const before = allRows(db)

    const named = [
        'user "writer", prompt "SetChapter", message 2 (user): the template has its own variable "chapter"',
        'user "writer", prompt "Sibling", history version of 2026-03-13 07:00 UTC: the template has its own variable "chapter"',
        'user "writer", prompt "Fit", message 2 (user): the template has its own variable "chapter"',
        'user "writer", prompt "Fit", history version of 2026-03-13 07:00 UTC: restored, it would not render the same with the prompt\'s other messages as they are rewritten',
        'user "writer", prompt "Inner", message 1 (system): a template that includes it has its own variable "chapter"',
    ]
    const left = (list) => `left ${list.length} template(s) as they were, to fix by hand: ${list.join(' | ')}.`
    assert.equal(rewritePromptData(db), `Prompts: rewrote scene macros in 2 prompt(s) (2 message(s), 1 history version(s)); ${left(named)}`)

    const after = allRows(db)
    const row = (id) => after.Prompt.find((item) => item.id === id)
    const messages = (id) => JSON.parse(row(id).messagesJson).map((message) => message.content)
    assert.deepEqual(messages('ok'), ['{% set other = "X" %}{{ other }}', '{{ chapter.text }}', '{% set chapter = "Y" %}{{ chapter }}'])
    assert.deepEqual(JSON.parse(row('ok').historyJson).map((version) => version.value), ['{% set chapter = "old" %}{{ chapter }}', '{{ chapter.previousText }}'])
    assert.deepEqual(messages('inner2'), ['{{ chapter.text }}'])
    for (const id of ['a', 'b', 'fit', 'inner', 'host', 'host2']) assert.deepEqual(row(id), before.Prompt.find((item) => item.id === id), id)

    // Again nothing changes. Sibling's version is not named again: the message it clashes with no
    // longer reads scene, so the clash cannot be told any more (the first run named it).
    assert.equal(rewritePromptData(db), `Prompts: ${left(named.filter((entry) => !entry.includes('"Sibling"')))}`)
    assert.deepEqual(allRows(db), after)
})

test('the step does nothing once the scene map is gone, and nothing on clean data', () => {
    const db = createDatabase()
    addPrompt(db, { id: 'root', name: '续写', category: 'chapter_continuation', messages: ['{{ scene.text }}'], history: ['{{ scene.text }}'] })
    db.exec('DROP TABLE "_SceneChapterMap"')
    const before = allRows(db)
    assert.equal(rewritePromptData(db), null)
    assert.deepEqual(allRows(db), before)

    const clean = createDatabase()
    addPrompt(clean, { id: 'root', name: '续写', category: 'chapter_continuation', messages: ['{{ chapter.text }}'], inputs: [{ id: 'in_x', type: 'content_selection', name: 'X', contentSelection: { options: { chapter: { enabled: true, treatAs: 'full_text' } } } }] })
    assert.equal(rewritePromptData(clean), null)
})
