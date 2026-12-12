import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { AgentSessionMessage } from '@/lib/api'
import translations from '@/messages/en.json'
import { AgentWorkEventGroup, type WorkGroupState } from './agent-work-events'

const messages: AgentSessionMessage[] = Array.from({ length: 17 }, (_,index) => ({
    id: `tool-${index}`, role: 'event', kind: 'tool', workStatus: 'completed',
    content: `opennovelwriter.query_story_state\n\n${JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ marker: 'PRIVATE_TOOL_OUTPUT', text: 'x'.repeat(20_000) }) }] })}`,
    createdAt: '2026-09-09T00:00:00Z',
}))

function render(state: WorkGroupState, items = messages, running = false) {
    return renderToStaticMarkup(<NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
        <AgentWorkEventGroup messages={items} running={running} state={state} onChange={() => {}} />
    </NextIntlClientProvider>)
}

test('a long run shows its latest steps, and all of them once expanded, without their result bodies', () => {
    const recent = render({ expanded: false, openItemId: null })
    const all = render({ expanded: true, openItemId: null })
    assert.equal((recent.match(/data-work-step/g) ?? []).length, 5)
    assert.match(recent, /12 earlier steps/)
    assert.match(recent, /data-work-step="tool-16"/)
    assert.doesNotMatch(recent, /data-work-step="tool-11"/)
    assert.equal((all.match(/data-work-step/g) ?? []).length, 17)
    assert.match(all, /Show recent steps only/)
    assert.doesNotMatch(recent + all, /PRIVATE_TOOL_OUTPUT|<pre|data-work-details/)
})

test('a short run lists every step and offers nothing to expand', () => {
    const html = render({ expanded: false, openItemId: null }, messages.slice(0, 6))
    assert.equal((html.match(/data-work-step/g) ?? []).length, 6)
    assert.equal((html.match(/<button/g) ?? []).length, 6)
})

test('opening one call mounts one bounded detail panel and decodes the MCP envelope', () => {
    const html = render({ expanded: true, openItemId: 'tool-4' })
    assert.equal((html.match(/data-work-details/g) ?? []).length, 1)
    assert.match(html, /PRIVATE_TOOL_OUTPUT/)
    assert.match(html, /Show more/)
    assert.doesNotMatch(html, /x{4001}/)
})

test('opening a deferred tool displays loading until its detail request completes', () => {
    const message = { ...messages[0], content: 'opennovelwriter.query_story_state', detailVersion: 'v1' }
    const html = render({ expanded: true, openItemId: message.id }, [message])
    assert.match(html, /Loading/)
    assert.doesNotMatch(html, /PRIVATE_TOOL_OUTPUT|<pre/)
})

test('a step in progress moves, and reads as stopped once the run has ended', () => {
    const active = messages.slice(0, 2).map((message) => ({ ...message, workStatus: 'running' as const }))
    const html = render({ expanded: false, openItemId: null }, active, true)
    assert.equal((html.match(/agent-shimmer/g) ?? []).length, 2)
    assert.equal((html.match(/role="status"/g) ?? []).length, 2)
    const stopped = render({ expanded: false, openItemId: null }, active, false)
    assert.doesNotMatch(stopped, /agent-shimmer|role="status"|animate-spin/)
    assert.equal((stopped.match(/Stopped/g) ?? []).length, 2)
})

test('a question waiting on the author does not spin', () => {
    const asking = [{ ...messages[0], content: 'request_user_input', workStatus: 'running' as const }]
    const html = render({ expanded: false, openItemId: null }, asking, true)
    assert.match(html, /Ask you a question/)
    assert.match(html, /aria-label="Waiting for your answer"/)
    assert.doesNotMatch(html, /agent-shimmer|animate-spin/)
})

test('a failed step is marked in the list, and its details say why', () => {
    const attempt: AgentSessionMessage = {
        ...messages[0], kind: 'tool', workStatus: 'failed',
        content: 'sed -n 1,240p skills/edit-manuscript/SKILL.md\n\nsed: skills/edit-manuscript/SKILL.md: No such file or directory',
    }
    const items = [attempt, messages[1]]
    const list = render({ expanded: false, openItemId: null }, items)
    assert.equal((list.match(/aria-label="Failed"/g) ?? []).length, 1)
    assert.doesNotMatch(list, /No such file or directory/)
    const details = render({ expanded: false, openItemId: attempt.id }, items)
    assert.match(details, /No such file or directory/)
})

test('a known tool is named in words, with its argument beside it', () => {
    const read = { ...messages[0], id: 'read', content: 'read: novel/terms/林月.md\n\ncontents' }
    const edit = { ...messages[0], id: 'edit', content: 'edit_chapter_content' }
    const html = render({ expanded: false, openItemId: null }, [read, edit])
    assert.match(html, />Read file<\/span><span[^>]*>novel\/terms\/林月\.md</)
    assert.match(html, />Edit chapter text</)
    assert.doesNotMatch(html, /edit_chapter_content|read: /)
    assert.match(render({ expanded: false, openItemId: null }, [messages[0]]), />opennovelwriter\.query_story_state</)
})
