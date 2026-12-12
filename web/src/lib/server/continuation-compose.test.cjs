const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')

const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })

function load(relative, mocks) {
    const output = ts.transpileModule(fs.readFileSync(path.join(src, relative), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', output)((name) => mocks[name] ?? (name.startsWith('@/') ? jiti(name) : require(name)), module, module.exports)
    return module.exports
}

function fixture({ messages, components = [] } = {}) {
    const chapters = [
        { id: 'first', title: 'One', actNumber: 1, order: 1, summary: 'FIRST SUMMARY', content: '<p>FIRST PROSE</p>', labelIdsJson: '[]' },
        { id: 'second', title: 'Two', actNumber: 1, order: 2, summary: 'SECOND SUMMARY', content: '<p>OPENING</p><hr><p>MIDDLE</p><p>ENDING</p>', labelIdsJson: '[]' },
    ]
    const prompt = {
        id: 'p', name: 'Writer', category: 'chapter_continuation', inputs: [], modelRefs: [],
        messages: messages ?? [{ role: 'user', content: '[{{ chapter.textBefore }}]|[{{ chapter.textAfter }}]|{{ novel.storySoFar }}' }],
    }
    const component = (name, content) => ({ id: name, name, category: 'component', inputs: [], modelRefs: [], messages: [{ role: 'assistant', content }] })
    let models = 0
    const service = load('lib/server/continuation-compose.ts', {
        '@/lib/db': { prisma: {
            prompt: { findMany: async () => [prompt, ...components.map(([name, content]) => component(name, content))] },
            chapter: { findFirst: async ({ where }) => chapters.find((chapter) => chapter.id === where.id) ?? null },
            novel: { findFirst: async () => ({ language: 'en', labels: [], acts: [], chapters, outlineActSummaryCollapsesChapters: true, termContextIncludesRelations: false, termContextIncludesExperiences: false }) },
            novelTermState: { findUnique: async () => null },
            outline: { findMany: async () => [] },
            snippet: { findMany: async () => [] },
        } },
        '@/lib/server/prompt-helpers': { toPromptDto: (value) => value },
        '@/lib/server/model-runner': { describeBoundModels: async () => { models++; return [] } },
    })
    const compose = (chapterId, afterParagraph) => service.composeContinuation({ ownerId: 'owner', novelId: 'novel', chapterId, promptName: 'Writer', instruction: 'Write', afterParagraph })
    compose.modelLookups = () => models
    return compose
}

test('the chapter prose is split at the insertion point; a section break reaches the model as * * *', async () => {
    const compose = fixture()
    const { result } = await compose('second', 'MIDDLE')
    assert.match(result.markdown, /\[OPENING\n\* \* \*\n\s*MIDDLE\]\|\[\s*ENDING\]\|/)
})

test('with nothing before the insertion point the previous chapter stands in, as in the panel', async () => {
    const compose = fixture()
    const { result } = await compose('second', '')
    assert.match(result.markdown, /\[FIRST PROSE\]\|\[OPENING\n\* \* \*\n\s*MIDDLE\n\s*ENDING\]\|/)
    const first = await compose('first', '')
    assert.match(first.result.markdown, /\[\]\|\[FIRST PROSE\]\|/)
})

test('the story so far ends before the current chapter', async () => {
    const compose = fixture()
    const { result } = await compose('second', 'ENDING')
    assert.match(result.markdown, /Chapter 1 One\nFIRST SUMMARY/)
    assert.doesNotMatch(result.markdown, /SECOND SUMMARY/)
})

test('an unknown chapter or an anchor not in the chapter composes nothing', async () => {
    const compose = fixture()
    assert.deepEqual(await compose('missing', ''), { ok: false, detail: 'Chapter missing was not found in novel novel.' })
    await assert.rejects(compose('second', 'NOT THERE'), /afterParagraph was not found in the chapter prose/)
})

test('a template with errors composes nothing, and the detail lists every issue with its place', async () => {
    const compose = fixture({
        messages: [
            { role: 'system', content: 'Intro\n{{ chapter.previousText }}' },
            { role: 'user', content: '{% include "Broken" %}\n{% for item in items %}{{ item }}{% endfor %}' },
        ],
        components: [['Broken', 'Fine\n\n{{ novel.outline }}']],
    })
    const composed = await compose('second', 'ENDING')
    assert.equal(composed.ok, false)
    assert.equal(compose.modelLookups(), 0)
    const lines = composed.detail.split('\n')
    assert.match(lines[0], /^Nothing was composed: the template of prompt "Writer" has 3 errors\./)
    assert.deepEqual(lines.slice(1).sort(), [
        '- Prompt "Writer", component "Broken", line 3: invalid_member: novel.outline',
        '- Prompt "Writer", messages[0], line 2: invalid_member: chapter.previousText',
        '- Prompt "Writer", messages[1], line 2: unsupported_syntax: for',
    ])
})

test('template warnings come back with the composed conversation', async () => {
    const compose = fixture({ messages: [{ role: 'user', content: 'Text\n{{ inputs.Tone }}' }] })
    const { ok, result } = await compose('second', 'ENDING')
    assert.equal(ok, true)
    assert.equal(result.markdown, '## user\n\nText\n')
    assert.deepEqual(result.warnings, ['Prompt "Writer", messages[0], line 2: missing_input: Tone'])
})
