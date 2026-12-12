const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { createLoader } = require('./agent/tools/test-harness.cjs')

test('an upload saved after the server started is served by its name, and nothing else is', async (t) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'onw-uploads-')))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const uploads = path.join(root, 'public', 'uploads')
    fs.mkdirSync(path.join(uploads, '.trash'), { recursive: true })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    fs.writeFileSync(path.join(uploads, '1796903907278-d3rtpcs.png'), png)
    fs.writeFileSync(path.join(uploads, 'photo.JPG'), 'jpeg bytes')
    fs.writeFileSync(path.join(uploads, 'page.html'), '<script></script>')
    fs.writeFileSync(path.join(uploads, '.trash', 'old.png'), png)
    fs.symlinkSync(path.join(uploads, '1796903907278-d3rtpcs.png'), path.join(uploads, 'link.png'))
    fs.writeFileSync(path.join(root, 'public', 'outside.png'), png)

    // storage.ts finds the uploads folder from the working directory as it loads.
    t.mock.method(process, 'cwd', () => root)
    const storage = createLoader()('lib/server/storage.ts')
    const route = createLoader({ mocks: { '@/lib/server/storage': storage } })('app/uploads/[name]/route.ts')
    const get = (name) => route.GET(new Request(`http://localhost/uploads/${encodeURIComponent(name)}`), {
        params: Promise.resolve({ name }),
    })

    const served = await get('1796903907278-d3rtpcs.png')
    assert.equal(served.status, 200)
    assert.equal(served.headers.get('content-type'), 'image/png')
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff')
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), png)
    assert.equal((await get('photo.JPG')).headers.get('content-type'), 'image/jpeg')

    for (const name of ['missing.png', 'page.html', '.trash', '.trash/old.png', 'link.png', '..', '../outside.png']) {
        const response = await get(name)
        assert.equal(response.status, 404, name)
        assert.equal(response.headers.get('cache-control'), 'no-store', name)
    }
})
