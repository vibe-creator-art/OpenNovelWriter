/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

const ref = (connectionId, modelId) => ({ connectionId, modelId })
const m1 = ref('relay', 'm1')
const m2 = ref('relay', 'vendor/m2:free')
const m3 = ref('relay', 'm3')
const d1 = ref('ds', 'd1')

function setup() {
    const state = {
        connections: [
            { id: 'relay', ownerId: 'owner', providerType: 'custom', models: ['m1', 'vendor/m2:free', 'm3'] },
            { id: 'ds', ownerId: 'owner', providerType: 'custom', models: ['d1'] },
            { id: 'theirs', ownerId: 'other', providerType: 'custom', models: ['x'] },
        ],
        members: [
            { setId: 'setA', ownerId: 'owner', ...m1, sortOrder: 0 },
            { setId: 'setA', ownerId: 'owner', ...m2, sortOrder: 1 },
            { setId: 'setB', ownerId: 'owner', ...m2, sortOrder: 1 },
            { setId: 'setB', ownerId: 'owner', ...d1, sortOrder: 0 },
        ],
        prompts: [
            { id: 'p1', ownerId: 'owner', modelRefsJson: JSON.stringify([m1, m2, d1]), modelSetIdsJson: '["setA","setB"]' },
            { id: 'p2', ownerId: 'owner', modelRefsJson: JSON.stringify([m3, m2]), modelSetIdsJson: '[]' },
            { id: 'p3', ownerId: 'owner', modelRefsJson: JSON.stringify([d1, m2]), modelSetIdsJson: '["setB"]' },
            { id: 'p4', ownerId: 'owner', modelRefsJson: JSON.stringify([m3]), modelSetIdsJson: '[]' },
        ],
        updates: [],
    }
    const db = {
        agentConnection: {
            findMany: async ({ where }) => state.connections
                .filter((item) => item.ownerId === where.ownerId && (!where.id || where.id.in.includes(item.id)))
                .map((item) => ({ id: item.id, providerType: item.providerType, modelsJson: JSON.stringify({ models: item.models.map((id) => ({ id })) }) })),
        },
        aiModelSet: {
            findMany: async () => ['setA', 'setB'].map((id) => ({
                id,
                members: state.members.filter((item) => item.setId === id).sort((a, b) => a.sortOrder - b.sortOrder).map((item) => ref(item.connectionId, item.modelId)),
            })),
        },
        aiModelSetMember: {
            deleteMany: async ({ where }) => {
                state.members = state.members.filter((item) => !(item.ownerId === where.ownerId && item.connectionId === where.connectionId
                    && (!where.modelId || where.modelId.in.includes(item.modelId))))
            },
        },
        prompt: {
            findMany: async ({ where }) => state.prompts.filter((item) => item.ownerId === where.ownerId),
            update: async ({ where, data }) => {
                state.updates.push(where.id)
                Object.assign(state.prompts.find((item) => item.id === where.id), data)
            },
        },
    }
    const load = createLoader({
        mocks: {
            '@/lib/db': { prisma: db },
            '@/lib/server/agent/connections': { getConnectionModelIds: (connection) => JSON.parse(connection.modelsJson).models.map((model) => model.id) },
        },
        real: ['@/lib/model-bindings', '@/lib/model-refs'],
    })
    const sync = load('lib/server/prompt-model-binding-sync.ts')
    const bindings = (id) => {
        const prompt = state.prompts.find((item) => item.id === id)
        return { modelRefs: JSON.parse(prompt.modelRefsJson), modelSetIds: JSON.parse(prompt.modelSetIdsJson) }
    }
    return { sync, state, db, bindings }
}

test('a model removed from a connection leaves prompts and sets; set tags stay', async () => {
    const { sync, state, db, bindings } = setup()
    await sync.removeModelsFromBindings(db, 'owner', { connectionId: 'relay', modelIds: ['vendor/m2:free'] })
    assert.deepEqual(bindings('p1'), { modelRefs: [m1, d1], modelSetIds: ['setA', 'setB'] })
    assert.deepEqual(bindings('p2'), { modelRefs: [m3], modelSetIds: [] })
    assert.deepEqual(bindings('p3'), { modelRefs: [d1], modelSetIds: ['setB'] })
    assert.deepEqual(state.updates, ['p1', 'p2', 'p3'], 'untouched prompts are not written')
    assert.deepEqual(state.members.map((item) => `${item.setId}/${item.modelId}`), ['setA/m1', 'setB/d1'])
})

test('a deleted connection takes all its models out of prompts and sets', async () => {
    const { sync, state, db, bindings } = setup()
    await sync.removeModelsFromBindings(db, 'owner', { connectionId: 'ds' })
    assert.deepEqual(bindings('p1'), { modelRefs: [m1, m2], modelSetIds: ['setA', 'setB'] })
    assert.deepEqual(bindings('p3'), { modelRefs: [m2], modelSetIds: ['setB'] })
    assert.deepEqual(state.members.map((item) => `${item.setId}/${item.modelId}`), ['setA/m1', 'setA/vendor/m2:free', 'setB/vendor/m2:free'])

    await sync.removeModelsFromBindings(db, 'owner', { connectionId: 'relay', modelIds: [] })
    assert.deepEqual(state.updates, ['p1', 'p3'], 'an empty removal changes nothing')
})

test('new set members reach the prompts tagged with the set; departed ones leave', async () => {
    const { sync, bindings, db } = setup()
    const previous = await sync.loadPromptModelBindingCatalog('owner')
    const current = sync.catalogAfterUpdatingSetMembers(previous, 'setA', [m1, m3, ref('relay', 'not-a-model')])
    assert.deepEqual(current.setMembersById.get('setA'), [m1, m3], 'members that are not models of the owner are skipped')
    const updates = await sync.collectPromptModelBindingUpdates({ ownerId: 'owner', previousSetMembersById: previous.setMembersById, catalog: current })
    assert.deepEqual(updates.map((item) => item.id), ['p1'])
    await sync.applyPromptBindingUpdates(db, updates)
    assert.deepEqual(bindings('p1'), { modelRefs: [m1, m2, d1, m3], modelSetIds: ['setA', 'setB'] }, 'm2 stays: setB still has it')

    const deleted = sync.catalogAfterDeletingSet(current, 'setB')
    const afterDelete = await sync.collectPromptModelBindingUpdates({ ownerId: 'owner', previousSetMembersById: current.setMembersById, catalog: deleted })
    assert.deepEqual(afterDelete.map((item) => [item.id, JSON.parse(item.modelRefsJson), JSON.parse(item.modelSetIdsJson)]), [
        ['p1', [m1, m3], ['setA']],
        ['p3', [], []],
    ])
})

test('prompt writes keep only models on the owner\'s connections', async () => {
    const { sync } = setup()
    assert.deepEqual(await sync.keepOwnedModelRefs('owner', [m3, ref('theirs', 'x'), ref('relay', 'gone'), d1]), [m3, d1])
    assert.deepEqual(await sync.keepOwnedModelRefs('owner', []), [])
})
