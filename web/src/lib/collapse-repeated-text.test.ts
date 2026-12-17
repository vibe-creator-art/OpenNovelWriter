import assert from 'node:assert/strict'
import { test } from 'node:test'

import { collapseRepeatedAssistantText } from './collapse-repeated-text'

test('collapses an already-duplicated assistant message', () => {
    const reply = [
        '查到了。火焰纹章系列最新作是《Fire Emblem: Fortune\'s Weave》。',
        '几个可参考的链接：',
        '- [3] 任天堂官网',
        '测试完毕，搜索功能正常。',
    ].join('\n')
    assert.equal(collapseRepeatedAssistantText(`${reply}\n\n${reply}`), reply)
})
