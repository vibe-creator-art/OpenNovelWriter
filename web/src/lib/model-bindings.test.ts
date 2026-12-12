import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
    attachModelRefSelection,
    attachModelSetSelection,
    buildModelSetMembersById,
    detachModelRefSelection,
    detachModelSetSelection,
    getBindableModelSetIds,
    setPrimaryModelRefSelection,
    syncModelBindingSelection,
} from './model-bindings'
import { modelRefKey, type ModelRef } from './model-refs'

const setA = 'set-reasoning'
const modelA: ModelRef = { connectionId: 'zenmux', modelId: 'google/gemini-3.8-pro' }
const modelB: ModelRef = { connectionId: 'ds', modelId: 'deepseek-v4' }
const modelC: ModelRef = { connectionId: 'zenmux', modelId: 'glm-5:free' }
const extra: ModelRef = { connectionId: 'ds', modelId: 'manual-extra' }
const keys = (...refs: ModelRef[]) => new Set(refs.map(modelRefKey))

describe('syncModelBindingSelection', () => {
    test('adds new members of a bound model set', () => {
        const next = syncModelBindingSelection({
            selection: { modelRefs: [modelA, modelB, extra], modelSetIds: [setA] },
            setMembersById: new Map([[setA, [modelA, modelB, modelC]]]),
            previousSetMembersById: new Map([[setA, [modelA, modelB]]]),
            allowedKeys: keys(modelA, modelB, modelC, extra),
        })
        assert.equal(next.changed, true)
        assert.deepEqual(next.modelRefs, [modelA, modelB, extra, modelC])
        assert.deepEqual(next.modelSetIds, [setA])
    })

    test('removes members that left a bound model set and keeps extras', () => {
        const next = syncModelBindingSelection({
            selection: { modelRefs: [modelA, modelB, modelC, extra], modelSetIds: [setA] },
            setMembersById: new Map([[setA, [modelA, modelC]]]),
            previousSetMembersById: new Map([[setA, [modelA, modelB, modelC]]]),
            allowedKeys: keys(modelA, modelB, modelC, extra),
        })
        assert.deepEqual(next.modelRefs, [modelA, modelC, extra])
        assert.deepEqual(next.modelSetIds, [setA])
    })

    test('drops models that no longer exist and keeps the set tag', () => {
        const next = syncModelBindingSelection({
            selection: { modelRefs: [modelA, modelB, modelC], modelSetIds: [setA] },
            setMembersById: new Map([[setA, [modelA, modelC]]]),
            allowedKeys: keys(modelA, modelC),
        })
        assert.equal(next.changed, true)
        assert.deepEqual(next.modelRefs, [modelA, modelC])
        assert.deepEqual(next.modelSetIds, [setA])
    })

    test('unbinds a deleted model set and removes members not kept by another set', () => {
        const next = syncModelBindingSelection({
            selection: { modelRefs: [modelA, modelB, modelC, extra], modelSetIds: [setA, 'set-fast'] },
            setMembersById: new Map([['set-fast', [modelC]]]),
            previousSetMembersById: new Map([[setA, [modelA, modelB]], ['set-fast', [modelC]]]),
            allowedKeys: keys(modelA, modelB, modelC, extra),
        })
        assert.deepEqual(next.modelRefs, [modelC, extra])
        assert.deepEqual(next.modelSetIds, ['set-fast'])
    })

    test('keeps a bound set tag even when it has no members left', () => {
        const next = syncModelBindingSelection({
            selection: { modelRefs: [modelA, extra], modelSetIds: [setA] },
            setMembersById: new Map([[setA, []]]),
            previousSetMembersById: new Map([[setA, [modelA]]]),
            allowedKeys: keys(modelA, extra),
        })
        assert.deepEqual(next.modelRefs, [extra])
        assert.deepEqual(next.modelSetIds, [setA])
    })

    test('reports no change when nothing moves, whatever the stored key order', () => {
        const stored = [{ modelId: modelA.modelId, connectionId: modelA.connectionId }] as ModelRef[]
        const next = syncModelBindingSelection({
            selection: { modelRefs: stored, modelSetIds: [] },
            setMembersById: new Map(),
            allowedKeys: keys(modelA),
        })
        assert.equal(next.changed, false)
        assert.equal(JSON.stringify(next.modelRefs), JSON.stringify([modelA]))
    })
})

describe('editing bindings', () => {
    const sets = [{ id: setA, members: [modelA, modelB] }]
    const setMembersById = buildModelSetMembersById(sets)

    test('attaching a model appends it and tags a set whose members are now all bound', () => {
        const next = attachModelRefSelection({ selection: { modelRefs: [modelA] }, ref: modelB, modelSets: sets, setMembersById })
        assert.deepEqual(next.modelRefs, [modelA, modelB])
        assert.deepEqual(next.modelSetIds, [setA])
        assert.equal(attachModelRefSelection({ selection: next, ref: { ...modelB }, modelSets: sets, setMembersById }).changed, false)
        assert.equal(attachModelRefSelection({ selection: {}, ref: modelC, modelSets: sets, setMembersById, allowedKeys: keys(modelA) }).changed, false)
    })

    test('attaching a set appends its unbound members in member order', () => {
        const next = attachModelSetSelection({ selection: { modelRefs: [modelB, extra] }, setId: setA, setMembersById })
        assert.deepEqual(next.modelRefs, [modelB, extra, modelA])
        assert.deepEqual(next.modelSetIds, [setA])
    })

    test('detaching a set removes its members unless another tagged set has them', () => {
        const members = buildModelSetMembersById([...sets, { id: 'other', members: [modelB] }])
        const next = detachModelSetSelection({ selection: { modelRefs: [modelA, modelB, extra], modelSetIds: [setA, 'other'] }, setId: setA, setMembersById: members })
        assert.deepEqual(next.modelRefs, [modelB, extra])
        assert.deepEqual(next.modelSetIds, ['other'])
    })

    test('detaching a model untags the sets that have it', () => {
        const next = detachModelRefSelection({ selection: { modelRefs: [modelA, modelB], modelSetIds: [setA] }, ref: modelA, setMembersById })
        assert.deepEqual(next.modelRefs, [modelB])
        assert.deepEqual(next.modelSetIds, [])
    })

    test('the current model moves to the front', () => {
        const next = setPrimaryModelRefSelection({ selection: { modelRefs: [modelA, modelB, modelC] }, ref: modelC })
        assert.deepEqual(next.modelRefs, [modelC, modelA, modelB])
        assert.equal(setPrimaryModelRefSelection({ selection: next, ref: modelC }).changed, false)
    })

    test('a set is bindable when one of its members is', () => {
        assert.deepEqual([...getBindableModelSetIds([...sets, { id: 'gone', members: [modelC] }], keys(modelB))], [setA])
        assert.deepEqual(buildModelSetMembersById(sets, keys(modelB)).get(setA), [modelB])
    })
})
