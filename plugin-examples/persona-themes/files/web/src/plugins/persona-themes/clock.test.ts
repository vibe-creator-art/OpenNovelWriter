import assert from 'node:assert/strict'
import test from 'node:test'
import { moonAt } from './clock'

test('the moon is full, half and new on known nights', () => {
    // 2026-12-24 01:28 UTC is a full moon; 2026-12-09 00:52 UTC a new one.
    const full = moonAt(new Date(Date.UTC(2026, 11, 24, 1, 28)))
    assert.ok(full.lit > 0.98)
    assert.ok(full.daysToFull <= 1)

    const fresh = moonAt(new Date(Date.UTC(2026, 11, 9, 0, 52)))
    assert.ok(fresh.lit < 0.02)

    const waxing = moonAt(new Date(Date.UTC(2026, 11, 17)))
    assert.equal(waxing.waxing, true)
    assert.ok(waxing.lit > 0.35 && waxing.lit < 0.75)
    assert.ok(waxing.daysToFull >= 6 && waxing.daysToFull <= 8)
})

test('the days to the next full moon never run past a month', () => {
    for (let day = 0; day < 60; day += 1) {
        const { daysToFull } = moonAt(new Date(Date.UTC(2026, 0, 1 + day)))
        assert.ok(daysToFull >= 0 && daysToFull < 30)
    }
})
