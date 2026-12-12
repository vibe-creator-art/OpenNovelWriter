import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { AgentSessionMessage } from '@/lib/api'
import translations from '@/messages/en.json'
import { AgentReasoningBlock } from './agent-reasoning-block'
import { AgentTurnGroup } from './right-panel-agent'

const thought: AgentSessionMessage = { id: 'reasoning', role: 'event', kind: 'reasoning', workStatus: 'running', content: 'Consider the **character**.', createdAt: '2026-09-11T12:00:00Z' }
const user: AgentSessionMessage = { id: 'user', role: 'user', content: 'Write a scene', createdAt: thought.createdAt }

test('live reasoning expands, completed reasoning collapses, and explicit choices win', () => {
    const render = (running: boolean, expanded: boolean | undefined, message = thought) => renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
            <AgentReasoningBlock message={message} running={running} expanded={expanded} onExpandedChange={() => {}} />
        </NextIntlClientProvider>
    )
    assert.match(render(true, undefined), /Thinking…/)
    assert.match(render(true, undefined), /<strong[^>]*>character<\/strong>/)
    assert.doesNotMatch(render(false, undefined), /Consider the/)
    assert.doesNotMatch(render(true, undefined, { ...thought, workStatus: 'completed' }), /Consider the/)
    assert.doesNotMatch(render(true, false), /Consider the/)
    assert.match(render(false, true), /Consider the/)
    assert.equal(render(true, undefined, { ...thought, content: '' }), '')
})

test('the actual turn renderer hides reasoning when disabled and preserves tool order when enabled', () => {
    const tool: AgentSessionMessage = { id: 'tool', role: 'event', kind: 'tool', workStatus: 'completed', content: 'Read manuscript\n\nResult', createdAt: thought.createdAt }
    const nextThought = { ...thought, id: 'next-reasoning', content: 'Continue thinking' }
    const messages = [user, thought, tool, nextThought]
    const render = (showReasoning: boolean) => renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
            <AgentTurnGroup messages={messages} running showReasoning={showReasoning} />
        </NextIntlClientProvider>
    )
    assert.doesNotMatch(render(false), /data-agent-reasoning|Consider the|Continue thinking/)
    const html = render(true)
    assert.ok(html.indexOf('data-agent-reasoning="reasoning"') < html.indexOf('data-work-group="tool"'))
    assert.ok(html.indexOf('data-work-group="tool"') < html.indexOf('data-agent-reasoning="next-reasoning"'))
})

test('a completed turn folds its reasoning behind the turn summary and keeps the reply in view', () => {
    const html = renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC">
            <AgentTurnGroup messages={[user, { ...thought, workStatus: 'completed' }, { ...user, id: 'answer', role: 'assistant', content: 'Final scene' }]} running={false} showReasoning />
        </NextIntlClientProvider>
    )
    assert.match(html, /aria-expanded="false"[^>]*data-agent-turn-summary/)
    assert.doesNotMatch(html, /data-agent-reasoning|Consider the/)
    assert.match(html, /Final scene/)
})
