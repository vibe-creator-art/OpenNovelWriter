import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { formatPromptMessages } from './prompt-copy-formats'

const messages = [
    { role: 'system', content: '你是写作助手。\n用 ``` 包住代码。' },
    { role: 'user', content: 'a ]]> b' },
]

describe('copy formats', () => {
    test('JSON', () => {
        assert.equal(
            formatPromptMessages(messages, 'json'),
            '[\n  {\n    "role": "system",\n    "content": "你是写作助手。\\n用 ``` 包住代码。"\n  },\n  {\n    "role": "user",\n    "content": "a ]]> b"\n  }\n]'
        )
    })

    test('YAML', () => {
        assert.equal(
            formatPromptMessages(messages, 'yaml'),
            '- role: system\n  content: |-\n    你是写作助手。\n    用 ``` 包住代码。\n- role: user\n  content: |-\n    a ]]> b'
        )
        assert.equal(formatPromptMessages([{ role: 'user', content: '' }], 'yaml'), "- role: user\n  content: ''")
        assert.equal(formatPromptMessages([], 'yaml'), '[]')
    })

    test('Markdown fences each message past its longest run of backticks', () => {
        assert.equal(
            formatPromptMessages(messages, 'markdown'),
            '## system\n\n````text\n你是写作助手。\n用 ``` 包住代码。\n````\n\n## user\n\n```text\na ]]> b\n```'
        )
    })

    test('XML keeps the text in CDATA, splitting its closing sequence', () => {
        assert.equal(
            formatPromptMessages(messages, 'xml'),
            '<messages>\n  <message role="system"><![CDATA[你是写作助手。\n用 ``` 包住代码。]]></message>\n  <message role="user"><![CDATA[a ]]]]><![CDATA[> b]]></message>\n</messages>'
        )
    })
})
