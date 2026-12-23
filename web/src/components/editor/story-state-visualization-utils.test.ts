import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
    storyFactHolds,
    storyFactPhase,
    type StoryStateEntity,
    type StoryStateFact,
    type StoryStateSnapshot,
} from '@/lib/story-state-model'
import {
    bundleStoryEdges,
    focusStoryGraph,
    indexStoryState,
    liftAroundEntity,
    liftSearch,
    searchStoryState,
    shortStoryValue,
    storyEntityFaces,
    storyEntityWeights,
    storyFocusLayout,
    storyForceLayout,
    storyIntervalWords,
    storyLegend,
    storyMomentActivity,
    storyMomentOrdinal,
    storyMomentScene,
    storyNeighbourhood,
    storyNodeChips,
    storyTimelineLanes,
    type StoryPoint,
} from '@/components/editor/story-state-visualization-utils'

function entity(id: string, name = id, extra: Partial<StoryStateEntity> = {}): StoryStateEntity {
    return { id, name, kind: 'CHARACTER', summary: null, termId: null, aliases: [], ...extra }
}

let factCount = 0
function fact(input: Partial<StoryStateFact> & { subjectEntityId: string }): StoryStateFact {
    factCount += 1
    return {
        id: `f${factCount}`,
        category: 'UNCATEGORIZED',
        objectEntityId: null,
        objectValue: null,
        factText: `fact ${factCount}`,
        validFromMomentId: null,
        validToMomentId: null,
        sourceIds: ['s1'],
        stale: false,
        ...input,
    }
}

/** Moments m0 … m(count-1), given out of order to check they are sorted. */
function snapshot(facts: StoryStateFact[], entities: StoryStateEntity[], momentCount = 4): StoryStateSnapshot {
    const moments = Array.from({ length: momentCount }, (_, order) => ({
        id: `m${order}`,
        label: `时间点${order}`,
        storyOrder: order,
        sourceChapter: null,
    })).reverse()
    return {
        moments,
        entities,
        facts,
        sources: [{
            id: 's1',
            kind: 'CHAPTER_SUMMARY',
            chapter: { id: 'c1', title: '第一章', number: 1 },
            content: '摘要',
            referenceMomentId: null,
            syncStatus: 'fresh',
            createdAt: '2026-12-12T00:00:00.000Z',
        }],
        pending: {
            outdatedSources: [],
            chapters: { withSummary: 1, recorded: 1 },
            unsourcedFactCount: 0,
            uncategorizedFactCount: 0,
            duplicateEntityGroups: [],
            embedding: null,
        },
    }
}

const ids = (facts: Array<{ id: string }>) => facts.map((item) => item.id).sort()

function boxesOverlap(positions: Map<string, StoryPoint>, size: (id: string) => { width: number; height: number }) {
    const entries = Array.from(positions)
    for (let i = 0; i < entries.length; i += 1) {
        for (let j = i + 1; j < entries.length; j += 1) {
            const [a, pa] = entries[i]
            const [b, pb] = entries[j]
            const sa = size(a)
            const sb = size(b)
            if (Math.abs(pa.x - pb.x) < (sa.width + sb.width) / 2 && Math.abs(pa.y - pb.y) < (sa.height + sb.height) / 2) {
                return `${a} and ${b}`
            }
        }
    }
    return null
}

describe('a point of the story', () => {
    const people = [entity('a', '甲'), entity('b', '乙'), entity('c', '丙'), entity('d', '丁')]
    const whole = fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'RELATION' })
    const fromOne = fact({ subjectEntityId: 'a', category: 'LOCATION', objectValue: '东石谷', validFromMomentId: 'm1' })
    const oneToTwo = fact({ subjectEntityId: 'c', objectEntityId: 'a', category: 'POSSESSION', validFromMomentId: 'm1', validToMomentId: 'm2' })
    const event = fact({ subjectEntityId: 'd', objectEntityId: 'a', category: 'EVENT', validFromMomentId: 'm2' })
    const unsourced = fact({ subjectEntityId: 'd', category: 'CONDITION', sourceIds: [] })
    const index = indexStoryState(snapshot([whole, fromOne, oneToTwo, event, unsourced], people))

    test('moments are put in story order and facts get their orders', () => {
        assert.deepEqual(index.moments.map((moment) => moment.id), ['m0', 'm1', 'm2', 'm3'])
        assert.equal(index.moments[2].storyOrder, 2)
        const resolved = index.factById.get(oneToTwo.id)!
        assert.equal(resolved.fromOrder, 1)
        assert.equal(resolved.toOrder, 2)
        assert.equal(index.factById.get(unsourced.id)!.sourced, false)
        assert.equal(storyMomentOrdinal(index.moments[0]), 1)
    })

    test('only sourced states that hold are drawn; events and unsourced facts never are', () => {
        const scene = storyMomentScene(index, 1)
        assert.deepEqual(ids(scene.holding), ids([whole, fromOne, oneToTwo]))
        assert.deepEqual(ids(scene.starts), ids([fromOne, oneToTwo]))
        assert.deepEqual(scene.ends, [])
        assert.deepEqual(scene.happens, [])
        assert.deepEqual(Array.from(scene.presentEntityIds).sort(), ['a', 'b', 'c'])
    })

    test('a state no longer holds at its end moment, and shows under 结束 there', () => {
        const scene = storyMomentScene(index, 2)
        assert.deepEqual(ids(scene.holding), ids([whole, fromOne]))
        assert.deepEqual(ids(scene.ends), ids([oneToTwo]))
        assert.deepEqual(ids(scene.happens), ids([event]))
        assert.equal(scene.presentEntityIds.has('c'), false)
        assert.equal(scene.presentEntityIds.has('d'), false, 'an event does not make its subject present')
    })

    test('what the scene holds agrees with storyFactPhase', () => {
        for (let order = 0; order < 4; order += 1) {
            const expected = index.facts
                .filter((item) => item.sourced && item.category !== 'EVENT' && storyFactHolds(storyFactPhase(item, order)))
            assert.deepEqual(ids(storyMomentScene(index, order).holding), ids(expected))
        }
    })

    test('the last moment holds what holds now', () => {
        assert.deepEqual(ids(storyMomentScene(index, 3).holding), ids(storyMomentScene(index, null).holding))
    })

    test('with no moments the view shows now and nothing changes', () => {
        const noMoments = indexStoryState(snapshot([fact({ subjectEntityId: 'a', category: 'TRAIT' })], people, 0))
        assert.equal(noMoments.moments.length, 0)
        const scene = storyMomentScene(noMoments, null)
        assert.equal(scene.holding.length, 1)
        assert.equal(scene.starts.length + scene.ends.length + scene.happens.length, 0)
        assert.equal(scene.debutEntityIds.size, 0)
    })

    test('an entity enters (登场) where it first takes part in a holding state', () => {
        assert.deepEqual(Array.from(storyMomentScene(index, 0).debutEntityIds), [], 'a and b hold since before the story')
        assert.deepEqual(Array.from(storyMomentScene(index, 1).debutEntityIds), ['c'])
        assert.deepEqual(Array.from(storyMomentScene(index, 2).debutEntityIds), [])
    })

    test('the scrubber activity counts the same changes as the scene', () => {
        const activity = storyMomentActivity(index)
        activity.forEach((counts, order) => {
            const scene = storyMomentScene(index, order)
            assert.deepEqual(counts, { happens: scene.happens.length, starts: scene.starts.length, ends: scene.ends.length })
        })
    })
})

describe('edges and nodes', () => {
    const people = [entity('a'), entity('b'), entity('c')]

    test('facts between the same two entities share one edge whatever their direction', () => {
        const teaches = fact({ subjectEntityId: 'b', objectEntityId: 'a', category: 'RELATION', objectValue: '师徒' })
        const studies = fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'RELATION' })
        const unfiled = fact({ subjectEntityId: 'a', objectEntityId: 'b' })
        const knows = fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'KNOWLEDGE', validFromMomentId: 'm1' })
        const other = fact({ subjectEntityId: 'c', objectEntityId: 'a', category: 'LOCATION' })
        const self = fact({ subjectEntityId: 'c', objectEntityId: 'c', category: 'TRAIT' })
        const index = indexStoryState(snapshot([teaches, studies, unfiled, knows, other, self], people))
        const bundles = bundleStoryEdges(storyMomentScene(index, 1).holding, 1)
        assert.equal(bundles.length, 2, 'the self-referencing fact stays on its node')
        const ab = bundles.find((bundle) => bundle.id === 'a|b')!
        assert.equal(ab.facts.length, 4)
        assert.deepEqual([ab.sourceId, ab.targetId], ['a', 'b'])
        assert.equal(ab.forward, true)
        assert.equal(ab.backward, true)
        assert.deepEqual(ab.categories, ['RELATION', 'KNOWLEDGE', 'UNCATEGORIZED'])
        assert.equal(ab.leadCategory, 'RELATION')
        assert.equal(ab.starts, true)
        const ac = bundles.find((bundle) => bundle.id === 'a|c')!
        assert.equal(ac.forward, false, 'c is the subject, and c sorts after a')
        assert.equal(ac.backward, true)
        assert.equal(ac.starts, false)
    })

    test('an edge of unfiled facts only is coloured as unfiled; one filed fact wins', () => {
        const index = indexStoryState(snapshot([
            fact({ subjectEntityId: 'a', objectEntityId: 'b' }),
            fact({ subjectEntityId: 'a', objectEntityId: 'b' }),
            fact({ subjectEntityId: 'a', objectEntityId: 'c' }),
            fact({ subjectEntityId: 'c', objectEntityId: 'a', category: 'INTENT' }),
        ], people))
        const bundles = bundleStoryEdges(index.facts, null)
        assert.equal(bundles.find((bundle) => bundle.id === 'a|b')!.leadCategory, 'UNCATEGORIZED')
        assert.equal(bundles.find((bundle) => bundle.id === 'a|c')!.leadCategory, 'INTENT')
    })

    test('states with no object entity become chips: one per category, a value only when short and alone', () => {
        const index = indexStoryState(snapshot([
            fact({ subjectEntityId: 'a', category: 'CONDITION', objectValue: ' 重伤 ' }),
            fact({ subjectEntityId: 'a', category: 'POSSESSION', objectValue: '锈剑' }),
            fact({ subjectEntityId: 'a', category: 'POSSESSION', objectValue: '玉瓶' }),
            fact({ subjectEntityId: 'a', category: 'LOCATION', objectValue: '正与云依、倪旭欣一同前往武陵城的路上' }),
            fact({ subjectEntityId: 'a', objectValue: '短' }),
            fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'RELATION' }),
            fact({ subjectEntityId: 'a', category: 'EVENT', validFromMomentId: 'm1' }),
        ], people))
        const chips = storyNodeChips(index.facts).get('a')!
        assert.deepEqual(chips.map((chip) => [chip.category, chip.factIds.length, chip.value]), [
            ['LOCATION', 1, null],
            ['POSSESSION', 2, null],
            ['CONDITION', 1, '重伤'],
            ['UNCATEGORIZED', 1, '短'],
        ])
        assert.equal(storyNodeChips(index.facts).has('b'), false)
    })

    test('「只看选中」 keeps the entity, its direct neighbours, and only the edges to them', () => {
        const index = indexStoryState(snapshot([
            fact({ subjectEntityId: 'a', objectEntityId: 'b' }),
            fact({ subjectEntityId: 'b', objectEntityId: 'c' }),
        ], [...people, entity('d')]))
        const bundles = bundleStoryEdges(index.facts, null)
        assert.deepEqual(Array.from(storyNeighbourhood(bundles, 'a')).sort(), ['a', 'b'])
        const focused = focusStoryGraph(bundles, 'b')
        assert.deepEqual(Array.from(focused.entityIds).sort(), ['a', 'b', 'c'])
        assert.deepEqual(focused.bundles.map((bundle) => bundle.id), ['a|b', 'b|c'])
        assert.deepEqual(Array.from(focusStoryGraph(bundles, 'd').entityIds), ['d'], 'an entity with no edge stays alone')
        const lift = liftAroundEntity(bundles, 'a')
        assert.deepEqual(Array.from(lift.entityIds).sort(), ['a', 'b'])
        assert.deepEqual(Array.from(lift.bundleIds), ['a|b'])
    })

    test('an entity weighs as many sourced facts as it takes part in, as subject or object', () => {
        const index = indexStoryState(snapshot([
            fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'RELATION' }),
            fact({ subjectEntityId: 'a', category: 'CONDITION', objectValue: '重伤' }),
            fact({ subjectEntityId: 'b', objectEntityId: 'a', category: 'EVENT' }),
            fact({ subjectEntityId: 'a', objectEntityId: 'a', category: 'BELIEF' }),
            fact({ subjectEntityId: 'c', category: 'TRAIT', sourceIds: [] }),
        ], [entity('a', '甲'), entity('b', '乙'), entity('c', '丙')]))
        assert.deepEqual(Array.from(storyEntityWeights(index)).sort(), [['a', 4], ['b', 2]])
    })

    test('an entity takes the picture of its bound term, or of a term with its name', () => {
        const terms = [
            { id: 't1', title: '沈青禾', avatar: '/a/shen.png', avatarCrop: '{"x":0,"y":0,"w":1,"h":1}' },
            { id: 't2', title: ' Night Watch ', avatar: '/a/watch.png' },
            { id: 't3', title: '顾南星' },
            { id: 't4', title: '顾南星', avatar: '/a/gu.png' },
            { id: 't5', title: '白芷', avatar: '/a/bai.png', archived: true },
            { id: 't6', title: '陆惊蛰' },
        ]
        const faces = storyEntityFaces([
            entity('same', '沈青禾'),
            entity('loose', 'night-watch'),
            entity('second', '顾南星'),
            entity('archived', '白芷'),
            entity('bound', '无名客', { termId: 't1' }),
            entity('boundBare', '沈青禾', { termId: 't6' }),
            entity('boundGone', '沈青禾', { termId: 'missing' }),
            entity('none', '谢长庚'),
        ], terms)
        assert.deepEqual(Array.from(faces).sort(([a], [b]) => a.localeCompare(b)), [
            ['bound', { src: '/a/shen.png', crop: '{"x":0,"y":0,"w":1,"h":1}' }],
            ['boundGone', { src: '/a/shen.png', crop: '{"x":0,"y":0,"w":1,"h":1}' }],
            ['loose', { src: '/a/watch.png', crop: null }],
            ['same', { src: '/a/shen.png', crop: '{"x":0,"y":0,"w":1,"h":1}' }],
            ['second', { src: '/a/gu.png', crop: null }],
        ])
        assert.equal(storyEntityFaces([entity('same', '沈青禾')], []).size, 0)
    })

    test('the legend lists the categories present with their counts, in category order', () => {
        const index = indexStoryState(snapshot([
            fact({ subjectEntityId: 'a' }),
            fact({ subjectEntityId: 'a', category: 'RELATION', objectEntityId: 'b' }),
            fact({ subjectEntityId: 'b', category: 'LOCATION' }),
            fact({ subjectEntityId: 'c', category: 'LOCATION' }),
        ], people))
        assert.deepEqual(storyLegend(index.facts), [
            { category: 'LOCATION', count: 2 },
            { category: 'RELATION', count: 1 },
            { category: 'UNCATEGORIZED', count: 1 },
        ])
    })

    test('a value is short up to ten characters', () => {
        assert.equal(shortStoryValue('  练气期 '), '练气期')
        assert.equal(shortStoryValue('一二三四五六七八九十'), '一二三四五六七八九十')
        assert.equal(shortStoryValue('一二三四五六七八九十一'), null)
        assert.equal(shortStoryValue('   '), null)
        assert.equal(shortStoryValue(null), null)
    })
})

describe('search', () => {
    const people = [
        entity('a', '洛海瑶', { aliases: [{ id: 'al', alias: '海瑶' }] }),
        entity('b', '魏无极', { summary: '寄居锈剑的残魂' }),
        entity('c', '东石谷', { kind: 'LOCATION' }),
    ]
    const relation = fact({ subjectEntityId: 'a', objectEntityId: 'b', category: 'RELATION', factText: '洛海瑶拜魏无极为师。' })
    const place = fact({ subjectEntityId: 'a', objectEntityId: 'c', category: 'LOCATION', factText: '洛海瑶在东石谷。' })
    const hidden = fact({ subjectEntityId: 'c', factText: '东石谷里有拜师台。', sourceIds: [] })
    const index = indexStoryState(snapshot([relation, place, hidden], people))
    const names: Record<string, string> = { RELATION: '关系', LOCATION: '位置' }
    const categoryName = (category: string) => names[category] ?? category

    test('an empty query finds nothing to filter by', () => {
        assert.equal(searchStoryState(index, '  ', categoryName), null)
    })

    test('names, aliases and summaries find entities', () => {
        assert.deepEqual(Array.from(searchStoryState(index, '海瑶', categoryName)!.directEntityIds), ['a'])
        assert.deepEqual(Array.from(searchStoryState(index, '残魂', categoryName)!.directEntityIds), ['b'])
    })

    test('a sentence or a category name finds facts and both their ends; unsourced facts are not searched', () => {
        const bySentence = searchStoryState(index, '拜', categoryName)!
        assert.deepEqual(Array.from(bySentence.factIds), [relation.id])
        assert.deepEqual(Array.from(bySentence.entityIds).sort(), ['a', 'b'])
        const byCategory = searchStoryState(index, '位置', categoryName)!
        assert.deepEqual(Array.from(byCategory.factIds), [place.id])
    })

    test('a found entity lifts its edges', () => {
        const bundles = bundleStoryEdges(index.facts.filter((item) => item.sourced), null)
        const lift = liftSearch(bundles, searchStoryState(index, '魏无极', categoryName)!)
        assert.deepEqual(Array.from(lift.bundleIds), ['a|b'])
        assert.deepEqual(Array.from(lift.entityIds).sort(), ['a', 'b'])
    })
})

describe('words', () => {
    const index = indexStoryState(snapshot([], [entity('a')]))

    test('an interval is said in words, never as a range', () => {
        const words = (input: Partial<StoryStateFact>) => storyIntervalWords(fact({ subjectEntityId: 'a', ...input }), index.momentById)
        assert.deepEqual(words({ validFromMomentId: 'm1' }), { key: 'since', from: '时间点1' })
        assert.deepEqual(words({ validFromMomentId: 'm1', validToMomentId: 'm3' }), { key: 'between', from: '时间点1', to: '时间点3' })
        assert.deepEqual(words({ validToMomentId: 'm3' }), { key: 'until', to: '时间点3' })
        assert.deepEqual(words({}), { key: 'always' })
        assert.deepEqual(words({ category: 'EVENT', validFromMomentId: 'm2' }), { key: 'at', at: '时间点2' })
        assert.deepEqual(words({ category: 'EVENT' }), { key: 'atUnknown' })
    })
})

describe('timeline lanes', () => {
    test('states pack into rows that never overlap; a state ending where the next begins shares its row', () => {
        const people = [entity('a', '甲'), entity('b', '乙')]
        const first = fact({ subjectEntityId: 'a', category: 'LOCATION', validFromMomentId: 'm0', validToMomentId: 'm2' })
        const second = fact({ subjectEntityId: 'a', category: 'LOCATION', validFromMomentId: 'm2' })
        const always = fact({ subjectEntityId: 'a', category: 'POSSESSION' })
        const overlapping = fact({ subjectEntityId: 'a', category: 'POSSESSION', validFromMomentId: 'm1' })
        const eventOne = fact({ subjectEntityId: 'a', category: 'EVENT', validFromMomentId: 'm1' })
        const eventTwo = fact({ subjectEntityId: 'a', category: 'EVENT', validFromMomentId: 'm1' })
        const unplaced = fact({ subjectEntityId: 'a', category: 'EVENT' })
        const later = fact({ subjectEntityId: 'b', category: 'CONDITION', validFromMomentId: 'm3' })
        const index = indexStoryState(snapshot([later, first, second, always, overlapping, eventOne, eventTwo, unplaced], people))
        const lanes = storyTimelineLanes(index, index.facts)
        assert.deepEqual(lanes.map((lane) => lane.entity.id), ['a', 'b'], 'the entity that appears first comes first')
        const [lane] = lanes
        assert.deepEqual(lane.rows.map((row) => row.map((item) => item.id)), [
            [first.id, second.id],
            [always.id],
            [overlapping.id],
        ])
        assert.deepEqual(lane.eventGroups.map((group) => [group.order, ids(group.facts)]), [[1, ids([eventOne, eventTwo])]])
        assert.deepEqual(ids(lane.unplacedEvents), [unplaced.id])
        assert.equal(lane.factCount, 7)
    })
})

describe('layout', () => {
    const size = { width: 196, height: 96 }

    /** A protagonist joined to most of the cast, a few side links, and some loners. */
    function castGraph() {
        const nodes = Array.from({ length: 70 }, (_, index) => ({ id: `e${String(index).padStart(2, '0')}`, ...size }))
        const links = nodes.slice(1, 61).map((node) => ({ source: 'e00', target: node.id, weight: 1 + (node.id.charCodeAt(2) % 3) }))
        links.push({ source: 'e01', target: 'e02', weight: 1 }, { source: 'e03', target: 'e04', weight: 2 }, { source: 'e05', target: 'e01', weight: 1 })
        return { nodes, links }
    }

    test('the whole graph is laid out the same way every time, with no two nodes overlapping', () => {
        const { nodes, links } = castGraph()
        const first = storyForceLayout(nodes, links)
        const second = storyForceLayout(nodes.slice().reverse(), links)
        assert.equal(first.size, nodes.length)
        assert.deepEqual(Array.from(first).sort(), Array.from(second).sort())
        for (const point of first.values()) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y))
        assert.equal(boxesOverlap(first, () => size), null)
    })

    test('a single node sits at the origin', () => {
        assert.deepEqual(Array.from(storyForceLayout([{ id: 'only', ...size }], [])), [['only', { x: 0, y: 0 }]])
    })

    test('「只看选中」 puts the selected entity in the middle and its neighbours around it without overlap', () => {
        const others = Array.from({ length: 60 }, (_, index) => `n${index}`)
        const positions = storyFocusLayout('center', others, size)
        assert.deepEqual(positions.get('center'), { x: 0, y: 0 })
        assert.equal(positions.size, 61)
        assert.equal(positions.get('n0')!.x, 0, 'the first neighbour is straight above')
        assert.ok(positions.get('n0')!.y < 0)
        assert.equal(boxesOverlap(positions, () => size), null)
        const ringSizes = new Map<number, number>()
        for (const [id, point] of positions) {
            if (id === 'center') continue
            const radius = Math.round(Math.hypot(point.x / 1.55, point.y) / 10)
            ringSizes.set(radius, (ringSizes.get(radius) ?? 0) + 1)
        }
        const sizes = Array.from(ringSizes).sort(([a], [b]) => a - b).map(([, count]) => count)
        assert.ok(sizes.length > 1 && sizes.at(-1)! >= sizes[0], `the outer ring is not left with a lonely few: ${sizes.join(', ')}`)
        const few = storyFocusLayout('center', ['x', 'y', 'z'], size)
        const distances = ['x', 'y', 'z'].map((id) => Math.hypot(few.get(id)!.x / 1.55, few.get(id)!.y))
        assert.ok(Math.max(...distances) - Math.min(...distances) < 2, 'a few neighbours share one ring')
    })

    test('the round shape, for a phone, reaches about as far down as across, still without overlap', () => {
        const box = { width: 104, height: 92 }
        const { nodes, links } = castGraph()
        const small = nodes.map((node) => ({ ...node, ...box }))
        const others = Array.from({ length: 24 }, (_, index) => `n${index}`)
        /** How many times as wide as tall the space is that the nodes take. */
        const stretch = (positions: Map<string, { x: number; y: number }>) => {
            const reach = (values: number[]) => Math.max(...values) - Math.min(...values)
            const points = Array.from(positions.values())
            return reach(points.map((point) => point.x)) / reach(points.map((point) => point.y))
        }
        for (const [wide, round] of [
            [storyForceLayout(small, links), storyForceLayout(small, links, 'round')],
            [storyFocusLayout('center', others, box), storyFocusLayout('center', others, box, 'round')],
        ]) {
            assert.equal(boxesOverlap(round, () => box), null)
            assert.ok(stretch(round) > 0.7 && stretch(round) < 1.3, `round: ${stretch(round)}`)
            assert.ok(stretch(wide) > 1.3, `wide: ${stretch(wide)}`)
        }
    })
})
