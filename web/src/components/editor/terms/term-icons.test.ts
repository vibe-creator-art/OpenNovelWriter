import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { iconNames } from 'lucide-react/dynamic.mjs'

import { TERM_ICON_GROUPS, searchTermIcons, termIconLabel } from './term-icons'

const names = (query: string) => searchTermIcons(query, (id) => ({ places: '地点', items: '物品' } as Record<string, string>)[id] ?? id)
    .flatMap((group) => group.icons.map((icon) => icon.name))

describe('term icons', () => {
    const icons = TERM_ICON_GROUPS.flatMap((group) => group.icons)

    it('offers each icon once, and only ones Lucide has', () => {
        assert.equal(new Set(icons.map((icon) => icon.name)).size, icons.length)
        assert.deepEqual(icons.filter((icon) => !iconNames.includes(icon.name)), [])
    })

    it('finds an icon by a Chinese word, an English word or its own name', () => {
        assert.deepEqual(names('剑'), ['sword', 'swords'])
        assert.deepEqual(names(' Fire '), ['flame'])
        assert.deepEqual(names('map pin'), ['map-pin'])
        assert.deepEqual(names('没有这个'), [])
    })

    it('finds a whole group by its name, and everything with no query', () => {
        assert.deepEqual(names('物品'), TERM_ICON_GROUPS.find((group) => group.id === 'items')!.icons.map((icon) => icon.name))
        assert.equal(names('').length, icons.length)
    })

    it('names an icon in the language of the app', () => {
        const pin = icons.find((icon) => icon.name === 'map-pin')!
        assert.equal(termIconLabel(pin, 'zh'), '地点')
        assert.equal(termIconLabel(pin, 'en'), 'map pin')
    })
})
