import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import {
    applyMentionBindings,
    clearMentionBindings,
    composerTextFromMessage,
    getMentionBindings,
    recordMentionBinding,
    resetMentionBindingsCache,
    setMentionBindings,
} from './agent-mention-bindings'

function installStorage() {
    const values = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => { values.set(key, value) },
            removeItem: (key: string) => { values.delete(key) },
        },
    })
    return values
}

describe('agent mention bindings', () => {
    beforeEach(() => {
        installStorage()
        resetMentionBindingsCache()
    })

    test('a picked chapter keeps its id when its label would now match another chapter', () => {
        // The author picked chapter c5 when it was "第 5 章"; a chapter was then added before it.
        const text = applyMentionBindings('看看 @第 5 章 山雨 的结尾', [{ name: '第 5 章 山雨', target: 'chapter:c5' }])
        assert.equal(text, '看看 [第 5 章 山雨](chapter:c5) 的结尾')
    })

    test('names typed by hand are left for the lookup at send', () => {
        assert.equal(applyMentionBindings('@林羽 和 @苏晚', [{ name: '林羽', target: 'term:t1' }]), '[林羽](term:t1) 和 @苏晚')
    })

    test('a longer name is not clipped by a shorter one, and punctuation ends a name', () => {
        const text = applyMentionBindings('@第 5 章 细纲，再看 @第 5 章。', [
            { name: '第 5 章', target: 'chapter:c5' },
            { name: '第 5 章 细纲', target: 'outlineChapter:c5' },
        ])
        assert.equal(text, '[第 5 章 细纲](outlineChapter:c5)，再看 [第 5 章](chapter:c5)。')
    })

    test('one name picked for two items takes them in order; a repeat reuses the last pick', () => {
        const bindings = [{ name: '旧宅', target: 'term:a' }, { name: '旧宅', target: 'snippet:b' }]
        assert.equal(applyMentionBindings('@旧宅 @旧宅 @旧宅', bindings), '[旧宅](term:a) [旧宅](snippet:b) [旧宅](snippet:b)')
    })

    test('an address inside a word is not a mention', () => {
        assert.equal(applyMentionBindings('mail@林羽', [{ name: '林羽', target: 'term:t1' }]), 'mail@林羽')
    })

    test('square brackets in a name cannot end the token early', () => {
        assert.equal(applyMentionBindings('@模型 [快]', [{ name: '模型 [快]', target: 'model:m' }]), '[模型 ［快］](model:m)')
    })

    test('recording drops picks the author has deleted from the draft', () => {
        recordMentionBinding('s1', { name: '林羽', target: 'term:t1' }, '@林羽 ')
        recordMentionBinding('s1', { name: '苏晚', target: 'term:t2' }, '@苏晚 ')
        assert.deepEqual(getMentionBindings('s1'), [{ name: '苏晚', target: 'term:t2' }])
    })

    test('picks survive a reload and go away when cleared', () => {
        const values = installStorage()
        resetMentionBindingsCache()
        recordMentionBinding('s1', { name: '林羽', target: 'term:t1' }, '@林羽 ')
        resetMentionBindingsCache()
        assert.deepEqual(getMentionBindings('s1'), [{ name: '林羽', target: 'term:t1' }])
        clearMentionBindings('s1')
        assert.equal(values.size, 0)
        resetMentionBindingsCache()
        assert.deepEqual(getMentionBindings('s1'), [])
    })

    test('unreadable storage starts empty', () => {
        installStorage().set('onw-agent-mention-bindings', '{not json')
        resetMentionBindingsCache()
        assert.deepEqual(getMentionBindings('s1'), [])
        setMentionBindings('s1', [{ name: '林羽', target: 'term:t1' }])
        assert.deepEqual(getMentionBindings('s1'), [{ name: '林羽', target: 'term:t1' }])
    })

    test('a sent message returns to the composer with its picks', () => {
        const { text, bindings } = composerTextFromMessage('[润色](skill:sk1) [第 5 章 山雨](chapter:c5) 和 [林羽](term:t1)，参考 [续写](continuation:c5:p1)')
        assert.equal(text, '/润色 @第 5 章 山雨 和 @林羽，参考 [续写](continuation:c5:p1)')
        assert.deepEqual(bindings, [{ name: '第 5 章 山雨', target: 'chapter:c5' }, { name: '林羽', target: 'term:t1' }])
        assert.equal(applyMentionBindings(text, bindings), '/润色 [第 5 章 山雨](chapter:c5) 和 [林羽](term:t1)，参考 [续写](continuation:c5:p1)')
    })
})
