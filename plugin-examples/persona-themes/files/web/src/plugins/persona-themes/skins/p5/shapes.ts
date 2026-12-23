// Bursts and stars, worked out from a seed: the same seed gives the same shape on the server, in the
// browser and on every visit.

/** A number from a text, spread over 32 bits. */
export function hash(text: string) {
    let value = 2166136261
    for (let at = 0; at < text.length; at += 1) {
        value ^= text.charCodeAt(at)
        value = Math.imul(value, 16777619)
    }
    return value >>> 0
}

/** Numbers from 0 to 1, always the same run for the same seed. */
export function seeded(seed: string | number) {
    let state = typeof seed === 'string' ? hash(seed) : seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
    }
}

const round = (value: number) => Math.round(value * 10) / 10

/** The points of a star with uneven arms, for an SVG <polygon> round 0,0. */
export function burstPoints({ arms, outer, inner, seed, wild = 0.24, turn = -90 }: {
    arms: number
    outer: number
    inner: number
    seed: string
    /** How uneven the arms are, 0 to 1. */
    wild?: number
    /** Where the first arm points, in degrees. */
    turn?: number
}) {
    const next = seeded(seed)
    return Array.from({ length: arms * 2 }, (_, at) => {
        const angle = ((turn + (at * 180) / arms + (at % 2 ? (next() - 0.5) * 16 * wild : 0)) * Math.PI) / 180
        const reach = at % 2 ? inner * (1 - next() * wild * 0.5) : outer * (1 - next() * wild)
        return `${round(Math.cos(angle) * reach)},${round(Math.sin(angle) * reach)}`
    }).join(' ')
}

/** The points of a shouted word's ground: a slab with spikes all round, longer at its two ends. */
export function shoutPoints(spikes: number, seed: string) {
    const next = seeded(seed)
    const squared = (value: number) => Math.sign(value) * Math.abs(value) ** 0.42
    return Array.from({ length: spikes * 2 }, (_, at) => {
        const angle = ((at + (next() - 0.5) * 0.5) * Math.PI) / spikes
        const x = squared(Math.cos(angle))
        const y = squared(Math.sin(angle))
        const reach = at % 2 ? 0.86 + next() * 0.05 : 1.04 + next() * 0.3
        return `${round(x * reach * 100)},${round(y * reach * 100)}`
    }).join(' ')
}
