import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { loadNaiKey, removeNaiKey, saveNaiKey } from './key'

test('a key NovelAI accepts is kept encrypted, apart for each author', async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-novelai-'))
    const before = process.env.OPENNOVELWRITER_DATA_DIR
    process.env.OPENNOVELWRITER_DATA_DIR = dataDir
    t.after(() => {
        if (before === undefined) delete process.env.OPENNOVELWRITER_DATA_DIR
        else process.env.OPENNOVELWRITER_DATA_DIR = before
        fs.rmSync(dataDir, { recursive: true, force: true })
    })
    let status = 200
    t.mock.method(globalThis, 'fetch', async () => Response.json({ tier: 3, active: true }, { status }))

    assert.equal(await loadNaiKey('one'), null)
    assert.equal((await saveNaiKey('one', 'pst-secret')).plan, 'Opus')
    assert.equal(await loadNaiKey('one'), 'pst-secret')
    assert.equal(await loadNaiKey('two'), null)
    const file = path.join(dataDir, 'plugins', 'novelai', 'one.key')
    assert.ok(!fs.readFileSync(file, 'utf8').includes('pst-secret'))
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)

    // A key NovelAI refuses leaves the saved one alone.
    status = 401
    await assert.rejects(saveNaiKey('one', 'pst-wrong'), /does not accept/)
    assert.equal(await loadNaiKey('one'), 'pst-secret')

    await removeNaiKey('one')
    assert.equal(await loadNaiKey('one'), null)
})
