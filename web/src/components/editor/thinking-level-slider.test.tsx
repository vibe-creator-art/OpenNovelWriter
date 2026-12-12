import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { ThinkingLevelSlider, nearestLevelIndex } from '@/components/editor/thinking-level-slider'
import type { AgentThinkingLevel } from '@/lib/agent-models'

const messages = { editor: { agent: { thinking: 'Thinking', thinkingLevels: { low: 'Low', high: 'High', max: 'Max' } } } }
const levels: AgentThinkingLevel[] = ['low', 'high', 'max']

const render = (value: AgentThinkingLevel, disabled = false) => renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <ThinkingLevelSlider levels={levels} value={value} disabled={disabled} onChange={() => undefined} />
    </NextIntlClientProvider>
)

describe('thinking level slider', () => {
    test('a thumb let go between two levels settles on the nearest one', () => {
        assert.deepEqual([0, 0.24, 0.26, 0.5, 0.74, 0.76, 1].map((progress) => nearestLevelIndex(progress, 3)), [0, 0, 1, 1, 1, 2, 2])
        assert.deepEqual([-0.5, 1.5].map((progress) => nearestLevelIndex(progress, 6)), [0, 5], 'a pointer past either end stays on the bar')
    })

    test('the bar names the selected level and rests the thumb on its dot', () => {
        const html = render('high')
        assert.match(html, /role="slider"[^>]*aria-valuemin="0"[^>]*aria-valuemax="2"[^>]*aria-valuenow="1"[^>]*aria-valuetext="High"/)
        assert.match(html, /left:calc\(15px \+ \(100% - 30px\) \* 0\.5\)/)
        assert.equal(html.match(/size-1 rounded-full/g)?.length, 3, 'one dot per level')
        assert.match(html, /tabindex="0"/)
    })

    test('only the top level lights the bar up', () => {
        const top = render('max')
        assert.match(top, /onw-thinking-max-on/)
        assert.match(top, /onw-thinking-max-label[^>]*>Max</)
        assert.match(top, /onw-thinking-max-thumb/)
        assert.equal(top.match(/onw-thinking-max-sparkle/g)?.length, 12)
        assert.doesNotMatch(top, /onw-thinking-max-burst/, 'the burst waits for the thumb to arrive')
        assert.doesNotMatch(render('high'), /onw-thinking-max-(on|label|thumb|sparkle|burst)/)
    })

    test('a disabled bar cannot be focused', () => {
        const html = render('max', true)
        assert.match(html, /aria-disabled="true"/)
        assert.match(html, /tabindex="-1"/)
    })
})
