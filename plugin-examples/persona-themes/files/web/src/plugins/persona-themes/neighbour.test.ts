import assert from 'node:assert/strict'
import test from 'node:test'
import { neighbour } from './neighbour'

const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
})

test('walks a list row by row, however long each row is', () => {
    const list = [box(0, 0, 300, 20), box(0, 24, 60, 20), box(0, 48, 280, 20), box(0, 72, 90, 20)]
    assert.equal(neighbour(list, 0, 'down'), 1)
    assert.equal(neighbour(list, 1, 'down'), 2)
    assert.equal(neighbour(list, 3, 'up'), 2)
    assert.equal(neighbour(list, 3, 'down'), -1)
    assert.equal(neighbour(list, 1, 'right'), -1)
})

test('keeps to the column in a grid, and to the nearest one in a short last row', () => {
    const grid = [0, 1, 2, 3, 4].map((at) => box((at % 3) * 110, Math.floor(at / 3) * 160, 100, 150))
    assert.equal(neighbour(grid, 0, 'right'), 1)
    assert.equal(neighbour(grid, 1, 'down'), 4)
    assert.equal(neighbour(grid, 2, 'down'), 4)
    assert.equal(neighbour(grid, 4, 'up'), 1)
    assert.equal(neighbour(grid, 3, 'left'), -1)
})

test('follows a fan of overlapping entries, and skips the ones that are not on the page', () => {
    const fan = [box(40, 0, 200, 60), null, box(20, 45, 200, 60), box(60, 90, 200, 60)]
    assert.equal(neighbour(fan, 0, 'down'), 2)
    assert.equal(neighbour(fan, 2, 'down'), 3)
    assert.equal(neighbour(fan, 1, 'down'), -1)
})
