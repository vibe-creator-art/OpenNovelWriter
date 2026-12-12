import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Outline, Snippet } from '@/lib/api'
import { scanOutlineMentions } from './outline-mentions'
import { scanSnippetMentions } from './snippet-mentions'

const at = '2026-12-01T00:00:00.000Z'

test('snippet mentions are found in the plain text of the Markdown', () => {
    const snippet: Snippet = {
        id: 'snippet', title: '', pinned: false, wordCount: 0, novelId: 'novel', createdAt: at, updatedAt: at,
        content: '## 云依的笔记\n\n**云依**在[城门](https://example.com/gate)等待\n\n| 角色 | 地点 |\n| --- | --- |\n| 云依 | 城门 |',
    }
    const { mentions } = scanSnippetMentions({ title: '云依' }, [snippet])
    assert.equal(mentions.length, 1)
    assert.equal(mentions[0].snippetTitle, '云依的笔记')
    assert.equal(mentions[0].count, 3)
    assert.equal(mentions[0].after, '的笔记 云依在城门等待 角色 地点 云依 城门')
})

test('outline mentions are found in the plain text of the Markdown', () => {
    const outline: Outline = {
        id: 'outline', type: 'CHAPTER', actNumber: null, chapterId: 'chapter', wordCount: 0, novelId: 'novel', createdAt: at, updatedAt: at,
        content: '- [ ] **云依**回城\n- [x] 定下结局',
    }
    const { mentions } = scanOutlineMentions({ title: '云依' }, [outline])
    assert.equal(mentions.length, 1)
    assert.deepEqual([mentions[0].before, mentions[0].match, mentions[0].after], ['', '云依', '回城 定下结局'])
})
