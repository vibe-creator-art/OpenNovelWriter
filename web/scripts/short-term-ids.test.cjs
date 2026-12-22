/* eslint-disable @typescript-eslint/no-require-imports */
// The finish step that clears term files with full ids from the Agent's workspace (scripts/short-term-ids.cjs).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const { finishShortTermIds } = require('./short-term-ids.cjs')

const FULL_ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const markdown = (id, body = '') => `<!-- 由 OpenNovelWriter 生成。请勿直接编辑此文件。 -->\n\n<!-- term_id: ${id} -->\n<!-- category_id: items -->\n# 锈剑\n${body}`

function dataFolder(t) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-short-terms-'))
    t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }))
    const write = (relative, text) => {
        const file = path.join(dataDir, 'agent', 'novels', relative)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, text, { mode: 0o444 })
        return file
    }
    return { dataDir, write }
}

test('only term files with a full id go, of every user and novel, and a second run does nothing', (t) => {
    const { dataDir, write } = dataFolder(t)
    const old = [
        write('u1/n1/terms/锈剑.md', markdown(FULL_ID)),
        write('u1/n2/terms/锈剑.md', markdown('term_mfx3k2ab_k3j9x0q7plm')),
        write('u2/n3/terms/锈剑.md', markdown(FULL_ID).replaceAll('\n', '\r\n')),
    ]
    const kept = [
        write('u1/n1/terms/新的.md', markdown('28950e')),
        // The id is the header's, whatever the text below it says.
        write('u1/n1/terms/引文.md', markdown('1aaaaaa', `<!-- term_id: ${FULL_ID} -->\n`)),
        write('u1/n1/terms/notes.txt', markdown(FULL_ID)),
        write('u1/n1/chapters/9b7cr5.md', markdown(FULL_ID)),
        write('u1/n1/outline.md', '# 书\n'),
    ]
    assert.match(finishShortTermIds(dataDir), /^Short ids: removed 3 of the Agent's term file\(s\)[^\n]*$/)
    for (const file of old) assert.ok(!fs.existsSync(file), file)
    for (const file of kept) assert.ok(fs.existsSync(file), file)
    assert.equal(finishShortTermIds(dataDir), null)
})

test('a file that cannot be removed is named, the others still go, and the next run tries again', (t) => {
    const { dataDir, write } = dataFolder(t)
    const stuck = write('u1/n1/terms/a.md', markdown(FULL_ID))
    const other = write('u1/n1/terms/b.md', markdown(FULL_ID))
    const summary = finishShortTermIds(dataDir, { removeFile: (file) => {
        if (file === stuck) throw new Error('EBUSY')
        fs.rmSync(file)
    } })
    assert.match(summary, /removed 1 of/)
    assert.ok(summary.includes(`${stuck} (EBUSY)`))
    assert.ok(!fs.existsSync(other))
    assert.match(finishShortTermIds(dataDir), /removed 1 of/)
    assert.ok(!fs.existsSync(stuck))
})

test('without any workspace there is nothing to do', (t) => {
    assert.equal(finishShortTermIds(dataFolder(t).dataDir), null)
})
