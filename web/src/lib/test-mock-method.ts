import type { TestContext } from 'node:test'

/** Swap a method for the length of a test. Bun's node:test has no t.mock, so this does it by hand. */
export function mockMethod<T extends object, K extends keyof T>(t: TestContext, target: T, key: K, implementation: T[K]) {
    const original = target[key]
    target[key] = implementation
    t.after(() => {
        target[key] = original
    })
}
