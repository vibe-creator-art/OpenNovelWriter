const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')

const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })
const { OPTIONAL_BUILTIN_SKILLS, isSkillAvailableInSession } = jiti('@/lib/skills')
const skills = [
    { id: 'chat', name: 'Chat writer', category: 'ai_chat', enabled: true },
    { id: 'continuation', name: 'Panel writer', category: 'chapter_continuation', enabled: true },
    { id: 'action', name: 'Chapter action', category: 'chapter_action', enabled: true },
    { id: 'disabled', name: 'Disabled writer', category: 'ai_chat', enabled: false },
]
const sessionCategories = { general: 'chat', chapter_continuation: 'continuation', chapter_operation: 'action' }

function load(relative, mocks) {
    const output = ts.transpileModule(fs.readFileSync(path.join(src, relative), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', output)((name) => {
        if (Object.hasOwn(mocks, name)) return mocks[name]
        if (name === '@/lib/server/continuation-handoff') return {}
        if (name === '@/lib/server/novel-workspace') return { getNovelWorkspacePath: () => '/novel-workspace' }
        return name.startsWith('@/') ? jiti(name) : require(name)
    }, module, module.exports)
    return module.exports
}

const skillStorage = (root = '/library') => ({
    getUserSkillsRoot: (owner) => path.join(root, owner),
    listSkills: async () => skills,
    readSkill: async (owner, id) => {
        const skill = skills.find((skill) => skill.id === id)
        if (owner !== 'owner' || !skill) throw new Error('Not found')
        return skill
    },
})

function fixture(root) {
    return load('lib/server/agent-session-skills.ts', { '@/lib/server/skill-storage': skillStorage(root) })
}

test('each session category gives the agent only its own user skills', async () => {
    const resources = load('lib/server/agent/resources.ts', {
        '@/lib/server/skill-storage': skillStorage(),
        '@/lib/server/agent-storage': { getUserAgentsRoot: () => '/agents', listAgents: async () => [] },
    })
    const builtins = path.join(await resources.resolveCoreAgentRoot(), 'skills')
    const alwaysOn = fs.readdirSync(builtins).filter((name) => !OPTIONAL_BUILTIN_SKILLS.includes(name)).sort()
    assert.ok(alwaysOn.length > 0)
    for (const [category, expected] of Object.entries(sessionCategories)) {
        assert.deepEqual(skills.filter((skill) => isSkillAvailableInSession(skill, category)).map((skill) => skill.id), [expected])
        const paths = await resources.getAgentSkillPaths('owner', category, [])
        assert.deepEqual(paths, [...alwaysOn.map((name) => path.join(builtins, name)), path.join('/library', 'owner', expected)])
    }
    assert.equal(isSkillAvailableInSession(skills[0], 'unknown'), false)
})

test('optional built-in skills load only when the user turned them on', async () => {
    const { parseOptionalSkills } = load('lib/server/agent/optional-skills.ts', { '@/lib/db': { prisma: {} } })
    assert.deepEqual(parseOptionalSkills('["onw-pet-studio","unknown","edit-prompts","edit-prompts"]'), ['edit-prompts', 'onw-pet-studio'])
    assert.deepEqual(parseOptionalSkills('not json'), [])
    assert.deepEqual(parseOptionalSkills(null), [])

    const resources = load('lib/server/agent/resources.ts', {
        '@/lib/server/skill-storage': skillStorage(),
        '@/lib/server/agent-storage': { getUserAgentsRoot: () => '/agents', listAgents: async () => [] },
    })
    const core = await resources.resolveCoreAgentRoot()
    const builtins = path.join(core, 'skills')
    const loaded = (await resources.getAgentSkillPaths('owner', 'general', ['edit-skills']))
        .filter((skillPath) => path.dirname(skillPath) === builtins)
        .map((skillPath) => path.basename(skillPath))
    assert.ok(loaded.includes('edit-skills'))
    assert.ok(!loaded.includes('edit-prompts') && !loaded.includes('onw-pet-studio'))
    // All built-in skills sit in one folder, so every location the agent is given reads alike.
    // A model that copies the pattern of the others instead of the text still finds the file.
    for (const name of OPTIONAL_BUILTIN_SKILLS) assert.ok(fs.existsSync(path.join(builtins, name, 'SKILL.md')), name)
    assert.ok(!fs.existsSync(path.join(core, 'optional-skills')))
})

test('references reject other categories, disabled skills and unavailable owner-scoped IDs', async () => {
    const service = fixture()
    for (const [category, allowedId] of Object.entries(sessionCategories)) {
        for (const id of [...skills.map((skill) => skill.id), 'foreign']) {
            const request = { ownerId: 'owner', sessionCategory: category, content: `[Any label](skill:${id})`, skillIds: [id] }
            if (id === allowedId) {
                const refs = await service.resolveAgentSessionSkillReferences(request)
                assert.equal(refs.length, 1)
                assert.equal(refs[0].path, path.join('/library', 'owner', id, 'SKILL.md'))
            } else {
                await assert.rejects(service.resolveAgentSessionSkillReferences(request), service.AgentSkillUnavailableError)
            }
        }
    }
    await assert.rejects(service.resolveAgentSessionSkillReferences({ ownerId: 'other', sessionCategory: 'general', content: '', skillIds: ['chat'] }), service.AgentSkillUnavailableError)
    assert.deepEqual(await service.resolveAgentSessionSkillReferences({ ownerId: 'owner', sessionCategory: 'general', content: 'No skill selected' }), [])
})

test('referenced skills are expanded into the message without their frontmatter', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-skill-refs-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    fs.mkdirSync(path.join(root, 'owner', 'continuation'), { recursive: true })
    fs.writeFileSync(path.join(root, 'owner', 'continuation', 'SKILL.md'), '---\nname: Panel writer\n---\nWrite the next beat.\n')
    const service = fixture(root)
    const resources = load('lib/server/agent/resources.ts', {})
    const content = '[Panel writer](skill:continuation) Revise the draft'
    const refs = await service.resolveAgentSessionSkillReferences({ ownerId: 'owner', sessionCategory: 'chapter_continuation', content })
    const expanded = await resources.expandAgentSkillReferences(content, refs)
    const skillPath = path.join(root, 'owner', 'continuation', 'SKILL.md')
    assert.equal(expanded, `<skill name="Panel writer" location="${skillPath}">\nReferences are relative to ${path.dirname(skillPath)}.\n\nWrite the next beat.\n</skill>\n\n/skill:Panel writer Revise the draft`)
    assert.equal(await resources.expandAgentSkillReferences('Plain text', []), 'Plain text')
})

for (const endpoint of ['messages', 'steer']) {
    test(`${endpoint} rejects cross-category references before starting or steering a turn`, async () => {
        const service = fixture()
        let calls = 0
        const route = load(`app/api/agent/sessions/[id]/${endpoint}/route.ts`, {
            '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
            '@/lib/db': { getPrismaClient: () => ({ agentSession: { findFirst: async () => ({
                id: 'session', category: 'chapter_continuation', status: 'running',
            }) } }) },
            '@/lib/server/agent-session-skills': service,
            '@/lib/server/agent/runtime': {
                AgentRunStoppedError: class extends Error {},
                reserveAgentRun: () => { calls++; throw new Error('Should not start') },
                runAgentPrompt: async () => { calls++ },
                finishAgentRun: () => {},
                steerAgentRun: async () => { calls++; return true },
            },
            '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: () => '/unused' },
        })
        for (const body of [
            { content: '[Chat](skill:chat)' },
            { content: 'Continue', skillIds: ['chat'] },
            { content: '[Panel](skill:continuation)', skillIds: ['action'] },
        ]) {
            const response = await route.POST(new Request('http://localhost/test', {
                method: 'POST', body: JSON.stringify({ messageId: 'message', ...body }),
            }), { params: Promise.resolve({ id: 'session' }) })
            assert.equal(response.status, 400)
            assert.match((await response.json()).detail, /not available in this session/)
        }
        assert.equal(calls, 0)
    })
}
