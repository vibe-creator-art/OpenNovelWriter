import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { follow, headsFor, type Trace } from './aim'

/** The big set on the left of the shelf. */
const details = { left: 0, top: 100, right: 400, bottom: 700 }

/** A pointer going from one place to another, seen every 10 ms. */
function way(from: [number, number], to: [number, number], ms: number) {
    let traces: Trace[] = []
    for (let at = 0; at <= ms; at += 10) {
        const part = at / ms
        traces = follow(traces, { x: from[0] + (to[0] - from[0]) * part, y: from[1] + (to[1] - from[1]) * part, at })
    }
    return traces
}

describe('headsFor', () => {
    it('is true on a quick way straight to the box', () => {
        assert.equal(headsFor(way([900, 300], [600, 380], 200), details), true)
    })

    it('is false when the pointer goes slowly', () => {
        assert.equal(headsFor(way([900, 300], [860, 310], 400), details), false)
    })

    it('is false when it goes away, or past the box', () => {
        assert.equal(headsFor(way([600, 380], [900, 300], 200), details), false)
        assert.equal(headsFor(way([900, 300], [860, 20], 200), details), false)
    })

    it('judges only the last moments', () => {
        const traces = follow(way([900, 300], [600, 380], 200), { x: 600, y: 380, at: 5000 })
        assert.equal(headsFor(traces, details), false)
    })
})
