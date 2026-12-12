import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import type { ReactNode } from 'react'
import { ModelChecklist } from '@/components/ai/model-checklist'
import { ModelIcon } from '@/components/ai/model-icon'
import { filterChecklistItems, nextChecklistSelection, SearchableChecklist } from '@/components/ui/searchable-checklist'
import type { ModelOption } from '@/lib/model-refs'
import translations from '@/messages/en.json'

// The texts are checked by the message files, not here: a missing key renders as its path.
const render = (node: ReactNode) => renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={translations} timeZone="UTC" onError={() => {}} getMessageFallback={({ namespace, key }) => `${namespace}.${key}`}>
        {node}
    </NextIntlClientProvider>
)

const option = (connectionId: string, connectionName: string, modelId: string, name: string, shown = true): ModelOption => ({
    connectionId,
    modelId,
    key: `${connectionId}:${modelId}`,
    name,
    connectionName,
    providerType: 'custom',
    contextWindow: 128_000,
    thinkingLevels: [],
    imageInput: false,
    shown,
})

describe('model icon', () => {
    test('mono brands are a mask over the text colour, colour brands an image, unknown models a letter', () => {
        const mono = render(<ModelIcon modelId="openai/gpt-6-luna" />)
        assert.match(mono, /data-model-brand="openai"/)
        assert.match(mono, /mask:url\(&quot;[^"]*openai\.svg&quot;\) center \/ contain no-repeat/)
        assert.match(mono, /background-color:currentColor/)

        const color = render(<ModelIcon modelId="claude-opus-5.5" className="h-5 w-5" />)
        assert.match(color, /data-model-brand="claude"/)
        assert.match(color, /background-image:url\(&quot;[^"]*claude-color\.svg&quot;\)/)
        assert.match(color, /class="inline-block shrink-0 h-5 w-5"/)

        assert.match(render(<ModelIcon modelId="mystery-model" providerType="chatgpt" />), /data-model-brand="openai"/)
        const fallback = render(<ModelIcon modelId="atria-asi/atria-dawn" label="Dawn" />)
        assert.doesNotMatch(fallback, /data-model-brand/)
        assert.match(fallback, />D<\/span>$/)
        assert.match(render(<ModelIcon modelId="atria-asi/atria-dawn" />), />a<\/span>$/)
    })
})

describe('searchable checklist', () => {
    test('search matches every word in label, description or group', () => {
        const items = [
            { key: 'a', label: 'GPT-6', description: 'gpt-6-luna', group: 'Zenmux' },
            { key: 'b', label: 'GPT-6', description: 'gpt-6-luna', group: 'OpenRouter' },
            { key: 'c', label: 'Kimi K3', group: 'OpenRouter' },
        ]
        assert.deepEqual(filterChecklistItems(items, '').map((item) => item.key), ['a', 'b', 'c'])
        assert.deepEqual(filterChecklistItems(items, 'luna').map((item) => item.key), ['a', 'b'])
        assert.deepEqual(filterChecklistItems(items, '  gpt  OPENROUTER ').map((item) => item.key), ['b'])
        assert.deepEqual(filterChecklistItems(items, 'openrouter').map((item) => item.key), ['b', 'c'])
    })

    test('checking appends in list order, unchecking keeps the rest in their order', () => {
        assert.deepEqual(nextChecklistSelection(['c', 'a'], ['b', 'a', 'd'], true), ['c', 'a', 'b', 'd'])
        assert.deepEqual(nextChecklistSelection(['c', 'a', 'b'], ['a', 'x'], false), ['c', 'b'])
    })

    test('rows are labelled checkboxes; a group header selects its enabled rows', () => {
        const html = render(
            <SearchableChecklist
                items={[
                    { key: 'loose', label: 'Loose item' },
                    { key: 'a', label: 'Alpha', description: 'alpha-id', group: 'One' },
                    { key: 'b', label: 'Beta', group: 'One', disabled: true },
                    { key: 'c', label: 'Gamma', group: 'Two' },
                ]}
                selectedKeys={['a', 'c']}
                onChange={() => {}}
                label="Things"
            />
        )
        assert.equal(html.match(/type="checkbox"/g)?.length, 6)
        assert.ok(html.indexOf('Loose item') < html.indexOf('>One<'))
        assert.match(html, /role="group" aria-label="Things"/)
        assert.match(html, /<label class="sticky[^>]*><input type="checkbox"[^>]*aria-label="[^"]+"/)
        assert.match(html, />1\/2</)
        assert.match(html, /<input type="checkbox"[^>]*aria-labelledby="([^"]*)-label" aria-describedby="\1-description" checked=""/)
        assert.match(html, /<input type="checkbox"[^>]*disabled=""[^>]*aria-labelledby/)
        // Eight items or fewer: no search box unless asked for.
        assert.doesNotMatch(html, /type="search"/)
    })

    test('empty lists say so', () => {
        assert.match(render(<SearchableChecklist items={[]} selectedKeys={[]} onChange={() => {}} emptyText="Nothing here" />), /Nothing here/)
    })
})

describe('model checklist', () => {
    test('groups by connection, shows ids that differ from names, and leaves out hidden models unless selected', () => {
        const options = [
            option('c1', 'Zenmux', 'openai/gpt-6', 'GPT-6'),
            option('c1', 'Zenmux', 'hidden-model', 'Hidden', false),
            option('c2', 'OpenRouter', 'openai/gpt-6', 'GPT-6'),
            option('c2', 'OpenRouter', 'kimi-k3', 'kimi-k3', false),
        ]
        const html = render(<ModelChecklist options={options} selectedKeys={['c2:kimi-k3']} onChange={() => {}} disabledKeys={['c1:openai/gpt-6']} />)
        assert.ok(html.indexOf('Zenmux') < html.indexOf('OpenRouter'))
        assert.doesNotMatch(html, /Hidden/)
        assert.match(html, /kimi-k3/)
        assert.equal(html.match(/>openai\/gpt-6</g)?.length, 2)
        assert.equal(html.match(/data-model-brand="openai"/g)?.length, 2)
        assert.match(html, /data-model-brand="kimi"/)
        assert.match(html, /<input type="checkbox"[^>]*disabled=""/)
    })
})
