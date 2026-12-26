import assert from 'node:assert/strict'
import { test } from 'node:test'

import { NextRequest } from 'next/server'

import { proxy } from './proxy'

test('the site password covers every path but the MCP endpoint, which checks its own token', () => {
    const before = { ...process.env }
    Object.assign(process.env, { SITE_BASIC_AUTH_ENABLED: 'true', SITE_BASIC_AUTH_USERNAME: 'reader', SITE_BASIC_AUTH_PASSWORD: 'secret' })
    try {
        const status = (path: string, authorization = 'Bearer token') => proxy(new NextRequest(`http://127.0.0.1:3000${path}`, { headers: { authorization } })).status
        assert.equal(status('/api/mcp'), 200)
        for (const path of ['/', '/api/novels', '/api/mcp/other', '/api/mcpx', '/api/novels?next=/api/mcp']) assert.equal(status(path), 401, path)
        assert.equal(status('/api/novels', `Basic ${btoa('reader:secret')}`), 200)
    } finally {
        process.env = before
    }
})
