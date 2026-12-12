const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { createJiti } = require('jiti')
const src = path.resolve(__dirname, '../..')
const jiti = createJiti(__filename, { alias: { '@': src } })

function route(name, mocks) {
    const source = fs.readFileSync(path.join(src, `app/api/agent/sessions/[id]/${name}/route.ts`), 'utf8')
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', code)((id) => Object.hasOwn(mocks, id) ? mocks[id] : id.startsWith('@/') ? jiti(id) : require(id), module, module.exports)
    return module.exports.POST
}

test('document uploads preserve bytes, names, drafts, and history within the owning session', async (t) => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-documents-'))
    t.after(() => fs.rmSync(workspace, { recursive: true, force: true }))
    let user = { userId: 'owner' }
    let exists = true
    const mocks = {
        '@/lib/auth': { getCurrentUser: async () => user },
        '@/lib/db': { getPrismaClient: () => ({ agentSession: { findFirst: async ({ where }) => {
            assert.deepEqual(where, { id: 'session', ownerId: 'owner' })
            return exists ? { id: 'session', status: 'running' } : null
        } } }) },
        '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: (owner, id) => {
            assert.equal(owner, 'owner'); assert.equal(id, 'session'); return workspace
        } },
    }
    const post = route('artifacts', mocks)
    const params = { params: Promise.resolve({ id: 'session' }) }
    const upload = (name, bytes) => {
        const form = new FormData()
        form.set('file', new File([bytes], name))
        return post(new Request('http://localhost/artifacts', { method: 'POST', body: form }), params)
    }
    const { parseAgentDraftArtifacts, parseAgentSessionMessages } = jiti('./agent-session.ts')
    const artifacts = []
    for (const [name, bytes] of [
        ['University Form.PDF', Buffer.from('%PDF-1.7\n\x00\xff', 'latin1')],
        ['说明.txt', Buffer.from('Reference text\n')],
        ['notes.md', Buffer.from('# Reference\n')],
        ['form.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0])],
        ['form.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 255])],
        ['preset.json', Buffer.from('{"messages":[]}')],
    ]) {
        const response = await upload(name, bytes)
        assert.equal(response.status, 200, await response.clone().text())
        const { artifact } = await response.json()
        assert.equal(artifact.originalName, name)
        assert.deepEqual(fs.readFileSync(path.join(workspace, 'artifacts', artifact.fileName)), bytes)
        artifacts.push(artifact)
    }
    assert.deepEqual(parseAgentDraftArtifacts(JSON.stringify(artifacts)), artifacts)
    const files = artifacts.map((artifact) => artifact.fileName)
    assert.deepEqual(parseAgentSessionMessages(JSON.stringify([{ id: 'message', role: 'user', content: '', jsonArtifacts: files }]))[0].jsonArtifacts, files)
    const duplicate = await (await upload('University Form.PDF', 'second file')).json()
    assert.equal(duplicate.artifact.fileName, 'University-Form-2.pdf')
    assert.equal((await upload('script.js', 'alert(1)')).status, 400)
    assert.equal((await upload('bad.json', '{')).status, 400)
    assert.equal((await upload('empty.txt', '')).status, 400)
    assert.equal((await upload('large.pdf', new Uint8Array(20 * 1024 * 1024 + 1))).status, 400)
    exists = false
    assert.equal((await upload('private.pdf', 'private')).status, 404)
    user = null
    assert.equal((await upload('private.pdf', 'private')).status, 401)

    user = { userId: 'owner' }; exists = true
    const calls = []
    const steer = route('steer', { ...mocks, '@/lib/server/agent/runtime': { steerAgentRun: async (input) => { calls.push(input); return true } } })
    const send = (artifactFiles) => steer(new Request('http://localhost/steer', { method: 'POST', body: JSON.stringify({ content: '', artifactFiles }) }), params)
    assert.equal((await send(files)).status, 200)
    assert.deepEqual(calls[0].event.jsonArtifacts, files)
    for (const invalid of [['../outside.pdf'], ['missing.pdf'], ['form.docx', 'form.docx'], 'form.docx']) {
        assert.equal((await send(invalid)).status, 400)
    }
    fs.symlinkSync(path.join(workspace, 'artifacts', files[0]), path.join(workspace, 'artifacts', 'link.pdf'))
    assert.equal((await send(['link.pdf'])).status, 400)
    assert.equal(calls.length, 1)
})

test('images attached to a message are copied into artifacts/ and named to the Agent', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'onw-attached-images-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const workspace = path.join(root, 'workspace')
    const uploads = path.join(root, 'uploads')
    fs.mkdirSync(uploads)
    fs.writeFileSync(path.join(uploads, 'a1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]))
    fs.writeFileSync(path.join(uploads, 'b2.WEBP'), Buffer.from('RIFF....WEBP'))
    const calls = []
    const steer = route('steer', {
        '@/lib/auth': { getCurrentUser: async () => ({ userId: 'owner' }) },
        '@/lib/db': { getPrismaClient: () => ({ agentSession: { findFirst: async () => ({ id: 'session', status: 'running', category: 'general' }) } }) },
        '@/lib/server/agent-session-workspace': { getAgentSessionWorkspacePath: () => workspace },
        '@/lib/server/storage': {
            normalizeManagedAttachmentUrls: (value) => Array.isArray(value) ? value : [],
            resolveManagedUploadPath: (url) => path.join(uploads, path.basename(url)),
        },
        '@/lib/server/agent/runtime': { steerAgentRun: async (input) => { calls.push(input); return true } },
    })
    const params = { params: Promise.resolve({ id: 'session' }) }
    const send = (attachments) => steer(new Request('http://localhost/steer', { method: 'POST', body: JSON.stringify({ content: '照这张改', attachments }) }), params)

    assert.equal((await send(['/uploads/a1.png', '/uploads/b2.WEBP'])).status, 200)
    assert.equal((await send(['/uploads/a1.png'])).status, 200)
    const artifacts = path.join(workspace, 'artifacts')
    assert.deepEqual(fs.readdirSync(artifacts).sort(), ['attached-image-2.png', 'attached-image.png', 'attached-image.webp'])
    assert.deepEqual(fs.readFileSync(path.join(artifacts, 'attached-image-2.png')), fs.readFileSync(path.join(uploads, 'a1.png')))
    assert.deepEqual(calls[0].imageUrls, ['/uploads/a1.png', '/uploads/b2.WEBP'])
    assert.match(calls[0].text, /^照这张改\n\n\[OpenNovelWriter\] The images the author attached .*\n\n- "artifacts\/attached-image\.png"\n\n- "artifacts\/attached-image\.webp"\n\nPass these paths/s)
    assert.match(calls[1].text, /- "artifacts\/attached-image-2\.png"/)
    assert.equal(calls[0].event.content, '照这张改')
})
