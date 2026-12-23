import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { mergeTermState, type TermState } from './merge-term-state'
import type { TermEntry } from './types'
import { findDuplicateActiveTermTitle } from '@/lib/term-state'

const saved: TermState = {
    entries: [
        { id: 'lin', categoryId: 'characters', title: '林月', subtitle: '剑客', description: '原来的描述' },
        { id: 'shen', categoryId: 'characters', title: '沈舟', description: '沈舟的描述' },
    ],
    expandedCategoryIds: new Set(['characters']),
    customCategories: [],
    sortBy: 'name',
}

/** The terms after one of them was edited, as the terms list does it: only what changes is replaced. */
function edit(state: TermState, id: string, changes: Partial<TermEntry>): TermState {
    return { ...state, entries: state.entries.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry)) }
}

/** The terms as they come from the server: the same content in objects of its own. */
function fromServer(state: TermState): TermState {
    return structuredClone(state)
}

const byId = (state: TermState, id: string) => state.entries.find((entry) => entry.id === id)
const ids = (state: TermState) => state.entries.map((entry) => entry.id)
const titles = (state: TermState) => state.entries.map((entry) => entry.title)

describe('terms an Agent or another window wrote while the author was typing', () => {
    test('with nothing changed here, the server has it all and there is nothing to save', () => {
        const server = fromServer(edit(saved, 'lin', { description: 'Agent 写的' }))
        assert.equal(mergeTermState(saved, saved, server), server)
    })

    test('what was typed here stays, and what the Agent wrote is taken', () => {
        const latest = edit(saved, 'lin', { description: '原来的描述，刚打的字' })
        const server = fromServer(edit(edit(saved, 'lin', { subtitle: 'Agent 改的备注' }), 'shen', { description: 'Agent 改的沈舟' }))
        const merged = mergeTermState(saved, latest, server)
        assert.equal(byId(merged, 'lin')?.description, '原来的描述，刚打的字')
        assert.equal(byId(merged, 'lin')?.subtitle, 'Agent 改的备注')
        assert.equal(byId(merged, 'shen')?.description, 'Agent 改的沈舟')
    })

    test('a field cleared here stays empty', () => {
        const merged = mergeTermState(saved, edit(saved, 'lin', { subtitle: undefined }), fromServer(saved))
        assert.equal(byId(merged, 'lin')?.subtitle, undefined)
        assert.equal(byId(merged, 'lin')?.description, '原来的描述')
    })

    test('a term created here and one the Agent created are both there', () => {
        const mine: TermEntry = { id: 'mine', categoryId: 'characters', title: '我建的' }
        const theirs: TermEntry = { id: 'theirs', categoryId: 'characters', title: 'Agent 建的' }
        const merged = mergeTermState(
            saved,
            { ...saved, entries: [mine, ...saved.entries] },
            fromServer({ ...saved, entries: [theirs, ...saved.entries] })
        )
        assert.deepEqual(ids(merged), ['mine', 'theirs', 'lin', 'shen'])
    })

    test('a term deleted here does not come back', () => {
        const latest = { ...saved, entries: saved.entries.filter((entry) => entry.id !== 'shen') }
        assert.deepEqual(ids(mergeTermState(saved, latest, fromServer(saved))), ['lin'])
    })

    test('a term the Agent deleted goes, unless it was being edited here', () => {
        const latest = edit(saved, 'lin', { description: '刚打的字' })
        const without = (id: string) => fromServer({ ...saved, entries: saved.entries.filter((entry) => entry.id !== id) })
        assert.deepEqual(ids(mergeTermState(saved, latest, without('shen'))), ['lin'])
        assert.deepEqual(ids(mergeTermState(saved, latest, without('lin'))), ['lin', 'shen'])
        assert.equal(byId(mergeTermState(saved, latest, without('lin')), 'lin')?.description, '刚打的字')
    })

    test('a name given here that the Agent has used meanwhile gets a number', () => {
        const added = (title: string, id: string): TermEntry => ({ id, categoryId: 'characters', title })
        const server = fromServer({ ...saved, entries: [added('青石镇', 'theirs'), ...saved.entries] })

        const created = mergeTermState(saved, { ...saved, entries: [added('青石镇', 'mine'), ...saved.entries] }, server)
        assert.deepEqual(titles(created), ['青石镇 2', '青石镇', '林月', '沈舟'])

        const renamed = mergeTermState(saved, edit(saved, 'lin', { title: '青石镇' }), server)
        assert.deepEqual(titles(renamed), ['青石镇', '青石镇 2', '沈舟'])

        const archived = edit(saved, 'lin', { title: '青石镇', archived: true })
        const restored = mergeTermState(
            archived,
            edit(archived, 'lin', { archived: undefined }),
            fromServer({ ...saved, entries: [added('青石镇', 'theirs'), ...archived.entries] })
        )
        assert.deepEqual(titles(restored), ['青石镇', '青石镇 2', '沈舟'])

        for (const merged of [created, renamed, restored]) assert.equal(findDuplicateActiveTermTitle(merged), null)
    })

    test('a name that is free, or was freed here, is kept as it was given', () => {
        const swapped = edit(edit(saved, 'lin', { title: '沈舟' }), 'shen', { title: '林月' })
        assert.deepEqual(titles(mergeTermState(saved, swapped, fromServer(saved))), ['沈舟', '林月'])

        const archived = edit(saved, 'shen', { archived: true })
        assert.deepEqual(titles(mergeTermState(archived, edit(archived, 'lin', { title: '沈舟' }), fromServer(archived))), ['沈舟', '沈舟'])
    })

    test('the Agent may write several times before what was typed is saved', () => {
        const first = fromServer(edit(saved, 'shen', { description: '第一次' }))
        const once = mergeTermState(saved, edit(saved, 'lin', { description: '刚打的字' }), first)

        const second = fromServer(edit(first, 'shen', { description: '第二次' }))
        const twice = mergeTermState(first, once, second)
        assert.equal(byId(twice, 'lin')?.description, '刚打的字')
        assert.equal(byId(twice, 'shen')?.description, '第二次')

        const deleted = fromServer({ ...first, entries: first.entries.filter((entry) => entry.id !== 'shen') })
        assert.deepEqual(ids(mergeTermState(first, once, deleted)), ['lin'])
    })

    test('how the list is shown stays as it is here', () => {
        const server = fromServer({ ...saved, expandedCategoryIds: new Set(['items']), sortBy: 'priority' })
        const merged = mergeTermState(saved, edit(saved, 'lin', { description: '刚打的字' }), server)
        assert.deepEqual([...merged.expandedCategoryIds], ['characters'])
        assert.equal(merged.sortBy, 'name')
    })

    test('categories made on both sides are both there', () => {
        const [sect, town, rank] = [{ id: 'sect', label: '门派' }, { id: 'town', label: '城镇' }, { id: 'rank', label: '境界' }]
        const before = { ...saved, customCategories: [sect, town] }
        const here = { ...before, customCategories: [{ ...sect, label: '江湖门派' }] }
        const merged = mergeTermState(before, here, fromServer({ ...before, customCategories: [sect, town, rank] }))
        assert.deepEqual(merged.customCategories.map((category) => category.label), ['江湖门派', '境界'])
    })

    test('a category deleted on one side stays when the other one put a term in it', () => {
        const [sect, town] = [{ id: 'sect', label: '门派' }, { id: 'town', label: '城镇' }]
        const before = { ...saved, customCategories: [sect, town] }
        const without = { ...before, customCategories: [town] }
        const labels = (state: TermState) => state.customCategories.map((category) => category.label)
        assert.deepEqual(labels(mergeTermState(before, edit(before, 'lin', { categoryId: 'sect' }), fromServer(without))), ['城镇', '门派'])
        assert.deepEqual(labels(mergeTermState(before, without, fromServer(edit(before, 'lin', { categoryId: 'sect' })))), ['城镇', '门派'])
        assert.deepEqual(labels(mergeTermState(before, edit(before, 'lin', { subtitle: '改了' }), fromServer(without))), ['城镇'])
    })
})

describe('one term changed on both sides', () => {
    /** What `lin` is when the changes of both sides are put together. */
    const merge = (before: Partial<TermEntry>, here: Partial<TermEntry>, server: Partial<TermEntry>) => {
        const start = edit(saved, 'lin', before)
        return byId(mergeTermState(start, edit(start, 'lin', here), fromServer(edit(start, 'lin', server))), 'lin')
    }

    test('of a description and of notes, both sides\' paragraphs are there', () => {
        for (const field of ['description', 'researchNotes'] as const) {
            assert.equal(merge({ [field]: '一。\n\n二。' }, { [field]: '一，这里改的。\n\n二。' }, { [field]: '一。\n\n二，那里改的。' })?.[field], '一，这里改的。\n\n二，那里改的。')
            assert.equal(merge({ [field]: undefined }, { [field]: '这里写的。' }, { [field]: '那里写的。' })?.[field], '这里写的。\n\n那里写的。')
        }
    })

    test('a description that the editor wrote anew, for one changed word, has no line twice', () => {
        const before = '她是剑客。\r\n\r\n* __剑法__：出剑极快\r\n    * 只出一剑\r\n* 性格：孤高'
        const here = '她是剑客，左手使剑。\n\n- **剑法**：出剑极快\n  - 只出一剑\n- 性格：孤高'
        const server = '她是剑客。\r\n\r\n* __剑法__：出剑极快\r\n    * 从不出第二剑\r\n* 性格：孤高\r\n* 弱点：旧伤'
        assert.equal(
            merge({ description: before }, { description: here }, { description: server })?.description,
            '她是剑客，左手使剑。\n\n- **剑法**：出剑极快\n    * 从不出第二剑\n- 性格：孤高\n* 弱点：旧伤'
        )
    })

    test('an item added to a numbered list here and one changed on the server are both there once', () => {
        assert.equal(
            merge({ description: '1. 剑\n2. 刀\n3. 枪' }, { description: '1. 弓\n2. 剑\n3. 刀\n4. 枪' }, { description: '1. 剑\n2. 刀\n3. 长枪' })?.description,
            '1. 弓\n2. 剑\n3. 刀\n3. 长枪'
        )
    })

    test('a text is taken as it stands here when only this side changed it', () => {
        assert.equal(merge({ description: '一。' }, { description: '一。\n\n\n- \n' }, { subtitle: '那里改的' })?.description, '一。\n\n\n- \n')
        assert.equal(merge({ description: '一。' }, { description: undefined }, { subtitle: '那里改的' })?.description, undefined)
    })

    test('experiences added on both sides are both there', () => {
        assert.equal(merge({ experiences: '拜师' }, { experiences: '拜师\n下山' }, { experiences: '拜师\n受伤' })?.experiences, '拜师\n下山\n受伤')
    })

    test('relations, references and pictures are put together one by one', () => {
        const relation = (id: string, label: string) => ({ id, otherId: 'shen', direction: 'outgoing' as const, label })
        const before = [relation('a', '师妹'), relation('b', '旧识'), relation('c', '仇人')]
        const [a, b] = before
        assert.deepEqual(
            merge({ relations: before }, { relations: [{ ...a, label: '师姐' }, b, relation('here', '同门')] }, { relations: [a, { ...b, label: '故交' }, before[2], relation('there', '邻居')] })?.relations?.map((item) => item.label),
            ['师姐', '故交', '邻居', '同门']
        )
        const picture = (id: string) => ({ id, url: `/uploads/${id}.png` })
        assert.deepEqual(merge({ gallery: undefined }, { gallery: [picture('here')] }, { gallery: [picture('there')] })?.gallery?.map((item) => item.id), ['there', 'here'])
        assert.deepEqual(merge({ externalReferences: [picture('a')] }, { externalReferences: [] }, { externalReferences: [picture('a'), picture('there')] })?.externalReferences?.map((item) => item.id), ['there'])
    })

    test('tags and aliases added on both sides are there, and removed ones are not', () => {
        assert.deepEqual(merge({ tags: ['主角', '剑客'] }, { tags: ['剑客', '青石镇'] }, { tags: ['主角', '剑客', '师妹'] })?.tags, ['剑客', '师妹', '青石镇'])
        assert.equal(merge({ aliases: '月儿, 阿月' }, { aliases: '月儿, 阿月, 小月' }, { aliases: '阿月、林姑娘' })?.aliases, '阿月, 林姑娘, 小月')
    })

    test('an order given here stays while something else was written on the server', () => {
        const picture = (id: string) => ({ id, url: `/uploads/${id}.png` })
        const [a, b] = [picture('a'), picture('b')]
        assert.deepEqual(merge({ gallery: [a, b] }, { gallery: [b, a] }, { subtitle: '那里改的' })?.gallery, [b, a])
    })

    test('versions kept on both sides are in one history, the newest first', () => {
        const version = (id: string, ts: number) => ({ id, ts, value: id })
        const first = version('first', 1)
        assert.deepEqual(merge({ history: [first] }, { history: [version('here', 3), first] }, { history: [version('there', 2), first] })?.history?.map((item) => item.id), ['here', 'there', 'first'])
    })

    test('of a short field the version here stays', () => {
        assert.equal(merge({}, { subtitle: '这里改的' }, { subtitle: '那里改的' })?.subtitle, '这里改的')
    })
})
