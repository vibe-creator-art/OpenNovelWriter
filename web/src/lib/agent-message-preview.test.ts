import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

const {
    flattenAgentMessagePreview,
    getAgentSessionPreviewText,
    getAgentSessionPreviewTitle,
} = await import(new URL('./agent-message-preview.ts', import.meta.url).href)

describe('flattenAgentMessagePreview', () => {
    test('flattens Agent reference tokens to their visible labels', () => {
        assert.equal(
            flattenAgentMessagePreview(
                '帮我把 [第 144 章 相遇](chapter:cmqwng5xq001xbl970kskujnn) 标题改为相知'
            ),
            '帮我把 第 144 章 相遇 标题改为相知'
        )
    })

    test('flattens references in assistant replies and normalizes whitespace', () => {
        assert.equal(
            flattenAgentMessagePreview(
                '已完成 ✅\n[第 144 章 相遇](chapter:cmqwng5xq001xbl970kskujnn) 的标题已修改。'
            ),
            '已完成 ✅ 第 144 章 相遇 的标题已修改。'
        )
    })

    test('keeps ordinary plain text unchanged', () => {
        assert.equal(flattenAgentMessagePreview('你能看到什么工具'), '你能看到什么工具')
    })

    test('builds an automatic title from the complete user message instead of a truncated stored token', () => {
        assert.equal(
            getAgentSessionPreviewTitle({
                title: '帮我把 [第 144 章 相遇](chapter:cmq...',
                titleManuallyEdited: false,
                messages: [{
                    id: 'user-1',
                    role: 'user',
                    content: '帮我把 [第 144 章 相遇](chapter:cmqwng5xq001xbl970kskujnn) 标题改为相知',
                    createdAt: '2026-08-09T08:00:00.000Z',
                }],
            }, 'Agent session'),
            '帮我把 第 144 章 相遇 标题改为相知'
        )
    })

    test('flattens the latest message used by session lists', () => {
        assert.equal(
            getAgentSessionPreviewText({
                draftContent: '',
                messages: [{
                    id: 'assistant-1',
                    role: 'assistant',
                    content: '已完成 [第 144 章 相遇](chapter:chapter-1) 的修改。',
                    createdAt: '2026-08-09T08:00:01.000Z',
                }],
            }, 'No messages'),
            '已完成 第 144 章 相遇 的修改。'
        )
    })
})
