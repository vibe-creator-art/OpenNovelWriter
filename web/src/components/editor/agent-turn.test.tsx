import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { AgentSessionMessage } from '@/lib/api'
import translations from '@/messages/en.json'
import { getAgentLiveStatus } from './agent-status-line'
import { AgentTurnGroup, type AgentTurnLive } from './right-panel-agent'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, seconds)).toISOString()
const user: AgentSessionMessage = { id: 'user', role: 'user', content: 'Tidy the ending', createdAt: at(0) }
const remark: AgentSessionMessage = { id: 'remark', role: 'assistant', content: 'Reading the chapter first.', createdAt: at(2) }
const read: AgentSessionMessage = { id: 'read', role: 'event', kind: 'tool', workStatus: 'completed', content: 'read: novel/chapters/3.md\n\ntext', createdAt: at(4) }
const search: AgentSessionMessage = { id: 'search', role: 'event', kind: 'tool', workStatus: 'completed', content: 'search_content\n\nhits', createdAt: at(9) }
const reply: AgentSessionMessage = { id: 'reply', role: 'assistant', content: 'The ending now closes on the lamp.', createdAt: at(30) }

function render(messages: AgentSessionMessage[], running: boolean, live?: AgentTurnLive) {
    return renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
            <AgentTurnGroup messages={messages} running={running} showReasoning={false} live={live} />
        </NextIntlClientProvider>
    )
}

test('a finished turn folds its work into one line and keeps the reply', () => {
    const html = render([user, remark, read, search, reply], false)
    assert.match(html, /data-agent-turn-summary/)
    assert.match(html, /Worked for 30s/)
    assert.match(html, /2 steps/)
    assert.match(html, /The ending now closes on the lamp\./)
    assert.doesNotMatch(html, /data-work-group|Reading the chapter first|data-agent-status/)
})

test('a running turn shows its work in order, then what it is doing now', () => {
    const running = { ...search, workStatus: 'running' as const }
    const html = render([user, remark, read, running], true)
    assert.doesNotMatch(html, /data-agent-turn-summary/)
    assert.ok(html.indexOf('Reading the chapter first.') < html.indexOf('data-work-group="read"'))
    assert.ok(html.indexOf('data-work-group="read"') < html.indexOf('data-agent-status="tool"'))
    assert.match(html, /data-agent-status="tool"[^>]*>.*Search the novel/)
})

test('a turn that has only just begun says Agent is thinking', () => {
    assert.match(render([user], true), /data-agent-status="thinking"/)
})

test('the status follows the last thing the turn did', () => {
    const running = { ...search, workStatus: 'running' as const }
    assert.deepEqual(getAgentLiveStatus([user, read], false), { kind: 'thinking' })
    assert.deepEqual(getAgentLiveStatus([user, read, running], false), { kind: 'tool', content: running.content })
    assert.deepEqual(getAgentLiveStatus([user, read, reply], false), { kind: 'writing' })
    assert.deepEqual(getAgentLiveStatus([user, { id: 'c', role: 'event', kind: 'context_compaction', content: 'running', createdAt: at(1) }], false), { kind: 'compacting' })
    // A question for the author outranks a tool call left open: nothing runs until they answer.
    assert.deepEqual(getAgentLiveStatus([user, running], true), { kind: 'waiting' })
})

test('a question left for the author stops the spinner', () => {
    const html = render([user, read], true, { waiting: true, petSprite: null, maxThinking: false })
    assert.match(html, /data-agent-status="waiting"/)
    assert.match(html, /Waiting for your answer/)
    assert.doesNotMatch(html, /animate-spin|agent-shimmer/)
})

test('the top thinking level colours the status', () => {
    const html = render([user], true, { waiting: false, petSprite: null, maxThinking: true })
    assert.match(html, /onw-thinking-max-label/)
})

function renderWithReasoning(messages: AgentSessionMessage[]) {
    return renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
            <AgentTurnGroup messages={messages} running={false} showReasoning />
        </NextIntlClientProvider>
    )
}

test('a finished turn stays folded even when it shows reasoning', () => {
    const thought: AgentSessionMessage = { id: 'thought', role: 'event', kind: 'reasoning', workStatus: 'completed', content: 'Weighing the last image.', createdAt: at(1) }
    const html = renderWithReasoning([user, thought, read, reply])
    assert.match(html, /data-agent-turn-summary[^>]*|aria-expanded="false"/)
    assert.match(html, /aria-expanded="false"[^>]*title="Show the work"/)
})

test('a turn that ended on tool calls alone says it has no reply', () => {
    const html = render([user, read, search], false)
    assert.match(html, /data-agent-no-reply[^>]*>This turn ended without a text reply\./)
    assert.doesNotMatch(render([user, read, reply], false), /data-agent-no-reply/)
    assert.doesNotMatch(render([user, read], true), /data-agent-no-reply/)
})

test('a failed run is explained in the reader\'s language, with the provider\'s text one click away', () => {
    const failure: AgentSessionMessage = { id: 'failure', role: 'event', kind: 'error', content: '429 Too Many Requests: rate limit exceeded', createdAt: at(12) }
    const html = render([user, read, failure], false)
    assert.match(html, /data-agent-error="rate_limited"/)
    assert.match(html, /The model provider is rate limiting requests/)
    assert.match(html, />Details</)
    // The provider's own words are not shown until asked for, and a failure is not "no reply".
    assert.doesNotMatch(html, /Too Many Requests|data-agent-no-reply/)
    // Without the panel around it there is nothing to act on: no buttons.
    assert.doesNotMatch(html, />Retry</)
})

test('a turn retried after a failure counts the work of every run, not the waits before the retries', () => {
    // The author retried the next day; that run failed too, after 14 seconds, and the next retry
    // was answered 3 seconds after it was asked for.
    const nextDay = (seconds: number) => new Date(Date.parse(at(12)) + 86_400_000 + seconds * 1000).toISOString()
    const failure: AgentSessionMessage = { id: 'failure', role: 'event', kind: 'error', content: 'Stream ended without finish_reason', createdAt: at(12), retriedAt: nextDay(0) }
    const again: AgentSessionMessage = { ...failure, id: 'again', createdAt: nextDay(14), retriedAt: nextDay(600) }
    const html = render([user, read, failure, again, { ...search, createdAt: nextDay(601) }, { ...reply, createdAt: nextDay(603) }], false)
    assert.match(html, /Worked for 29s/)
    assert.match(html, /2 steps/)

    // A failure that does not say when it was retried: the next run counts from its first output.
    const unstamped = render([user, read, { ...failure, retriedAt: undefined }, { ...search, createdAt: nextDay(2) }, { ...reply, createdAt: nextDay(20) }], false)
    assert.match(unstamped, /Worked for 30s/)

    // The first retry was stopped 5 seconds in, after a search; the author retried again an hour later.
    const stoppedSearch: AgentSessionMessage = { ...search, id: 'stopped-search', createdAt: nextDay(5), retriedAt: nextDay(3600) }
    const restarted = render([user, read, failure, stoppedSearch, { ...reply, createdAt: nextDay(3610) }], false)
    assert.match(restarted, /Worked for 27s/)
    assert.match(restarted, /2 steps/)
})

test('while a retried turn runs, its timer goes on from the work before the retry', () => {
    const failure: AgentSessionMessage = { id: 'failure', role: 'event', kind: 'error', content: '503 Service Unavailable', createdAt: at(12), retriedAt: new Date(Date.now() - 5_000).toISOString() }
    // 12 seconds before the failure, and 5 since the retry: the hours in between are not counted.
    assert.match(render([user, read, failure], true), />17s</)
})

test('an automatic retry says why it waits and which attempt comes next', () => {
    const retry = { attempt: 2, maxAttempts: 5, retryAt: Date.now() + 8_000, detail: '429 rate limit exceeded' }
    const html = render([user], true, { waiting: false, petSprite: null, maxThinking: false, retry })
    assert.match(html, /data-agent-retry/)
    assert.match(html, /Rate limited by the provider\. Retry 2 of 5 in [78]s/)
})
