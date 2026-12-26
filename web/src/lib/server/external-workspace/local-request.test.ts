import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isLocalRequest } from './local-request'

const local = (headers: Record<string, string>) => isLocalRequest(new Headers(headers))

test('a client on this machine is let in', () => {
    for (const host of ['127.0.0.1:3000', 'localhost:3000', 'localhost', '[::1]:3000']) assert.equal(local({ host }), true, host)
    // Next.js adds these itself, from the request and its socket.
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
        assert.equal(local({ host: '127.0.0.1:3000', 'x-forwarded-host': '127.0.0.1:3000', 'x-forwarded-for': address }), true, address)
    }
    assert.equal(local({ host: 'localhost:3000', origin: 'http://localhost:3000' }), true)
})

test('other machines and web pages are turned away', () => {
    assert.equal(local({}), false)
    for (const host of ['onw.example.com', '192.168.1.5:3000', '0.0.0.0:3000', '127.0.0.1.example.com', 'localhost.example.com', 'example.com:127']) {
        assert.equal(local({ host }), false, host)
    }
    assert.equal(local({ host: '127.0.0.1:3000', 'x-forwarded-for': '203.0.113.7' }), false)
    assert.equal(local({ host: '127.0.0.1:3000', 'x-forwarded-for': '203.0.113.7, 127.0.0.1' }), false)
    assert.equal(local({ host: '127.0.0.1:3000', 'x-forwarded-host': 'onw.example.com' }), false)
    for (const origin of ['https://example.com', 'null', 'http://localhost.example.com']) assert.equal(local({ host: '127.0.0.1:3000', origin }), false, origin)
})
