import assert from 'node:assert/strict'
import test from 'node:test'
import { PERSONA_STORAGE_KEY, personaBootScript } from './apply'

/** Runs the boot script against a page that has only what it touches. */
function boot(stored: string | null) {
    const root = { dataset: {} as Record<string, string>, classes: new Set<string>() }
    const page = {
        localStorage: { getItem: (key: string) => (key === PERSONA_STORAGE_KEY ? stored : null) },
        document: {
            documentElement: {
                dataset: root.dataset,
                classList: { toggle: (name: string, on: boolean) => (on ? root.classes.add(name) : root.classes.delete(name)) },
            },
        },
    }
    new Function('localStorage', 'document', personaBootScript)(page.localStorage, page.document)
    return { dataset: root.dataset, dark: root.classes.has('dark') }
}

const saved = (state: object) => JSON.stringify({ state, version: 0 })

test('puts the saved theme on before the first paint, on its own paper', () => {
    assert.deepEqual(boot(saved({ skin: 'p3', papers: {} })), {
        dataset: { persona: 'p3', personaPaper: 'dark', colorTheme: 'dark' },
        dark: true,
    })
    assert.equal(boot(saved({ skin: 'p5', papers: { p5: 'dark' } })).dataset.personaPaper, 'dark')
    assert.equal(boot(saved({ skin: 'p4', papers: { p4: 'sepia' } })).dataset.personaPaper, 'light')
})

test('leaves the app as it is without a theme, or with one it does not know', () => {
    for (const stored of [null, '', '{', saved({ skin: null }), saved({ skin: 'constructor' }), saved({ skin: 'p2' })]) {
        assert.deepEqual(boot(stored), { dataset: {}, dark: false })
    }
})
