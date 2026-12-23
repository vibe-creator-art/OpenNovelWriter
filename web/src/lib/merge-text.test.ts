import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mergeLines, mergeProse } from './merge-text'

const BASE = '第一段。\n\n第二段。\n\n第三段。'

test('a text that only one side changed is that side\'s', () => {
    assert.equal(mergeProse(BASE, BASE, '别的'), '别的')
    assert.equal(mergeProse(BASE, '别的', BASE), '别的')
    assert.equal(mergeProse(BASE, '别的', '别的'), '别的')
    assert.equal(mergeProse(BASE, '', BASE), '')
    assert.equal(mergeProse('', '', '那里写的。'), '那里写的。')
})

test('changes to different paragraphs are both kept, with the blank lines as they were', () => {
    assert.equal(mergeProse(BASE, '第一段，改了。\n\n第二段。\n\n第三段。', '第一段。\n\n第二段。\n\n第三段，也改了。'), '第一段，改了。\n\n第二段。\n\n第三段，也改了。')
    assert.equal(mergeProse(BASE, '第一段。\n\n第三段。', '第一段。\n\n第二段。\n\n第三段。\n\n第四段。'), '第一段。\n\n第三段。\n\n第四段。')
    assert.equal(mergeProse('# 标题\n- 甲\n- 乙', '# 标题\n- 甲\n- 甲二\n- 乙', '# 新标题\n- 甲\n- 乙'), '# 新标题\n- 甲\n- 甲二\n- 乙')
})

test('paragraphs added in the same place are both kept, the one written here first', () => {
    assert.equal(mergeProse(BASE, `${BASE}\n\n这里写的。`, `${BASE}\n\n那里写的。`), `${BASE}\n\n这里写的。\n\n那里写的。`)
    assert.equal(mergeProse('', '这里写的。', '那里写的。'), '这里写的。\n\n那里写的。')
    assert.equal(mergeProse(BASE, `开头。\n\n${BASE}`, `${BASE}\n\n结尾。`), `开头。\n\n${BASE}\n\n结尾。`)
})

test('in a paragraph that both sides changed, the sentences are merged', () => {
    const base = '她是剑客。性格冷漠。住在山上。'
    assert.equal(mergeProse(base, '她是剑客，左手使剑。性格冷漠。住在山上。', '她是剑客。性格冷漠。住在山上，很少下山。'), '她是剑客，左手使剑。性格冷漠。住在山上，很少下山。')
    // Here the author is in the middle of a sentence, and goes on with it.
    assert.equal(mergeProse(base, `${base}她`, `${base}她有一把旧剑。`), `${base}她 她有一把旧剑。`)
    assert.equal(mergeProse('He left. It rained. ', 'He left early. It rained. ', 'He left. It rained all day.'), 'He left early. It rained all day.')
})

test('a sentence that both sides changed is there in both versions', () => {
    assert.equal(mergeProse('她是剑客。', '她是左手使剑的剑客。', '她是剑客，很少下山。'), '她是左手使剑的剑客。她是剑客，很少下山。')
    assert.equal(mergeProse('她是剑客', '她是左手使剑的剑客', '她是剑客，很少下山'), '她是左手使剑的剑客 她是剑客，很少下山')
})

test('a list item or a table row that both changed is there twice, on lines of its own', () => {
    assert.equal(mergeProse('- 剑法：快。\n- 性格：冷。', '- 剑法：很快。\n- 性格：冷。', '- 剑法：快，左手。\n- 性格：冷。'), '- 剑法：很快。\n- 剑法：快，左手。\n- 性格：冷。')
    assert.equal(mergeProse('| 境界 | 年龄 |\n| - | - |\n| 筑基 | 18 |', '| 境界 | 年龄 |\n| - | - |\n| 金丹 | 18 |', '| 境界 | 年龄 |\n| - | - |\n| 筑基 | 19 |'), '| 境界 | 年龄 |\n| - | - |\n| 金丹 | 18 |\n| 筑基 | 19 |')
})

test('what one side changed outlives its removal on the other', () => {
    assert.equal(mergeProse(BASE, '第一段。\n\n第三段。', '第一段。\n\n第二段，改了。\n\n第三段。'), '第一段。\n\n第二段，改了。\n\n第三段。')
    assert.equal(mergeProse(BASE, '第一段。\n\n第二段，改了。\n\n第三段。', '全部重写了。'), '第一段。\n\n第二段，改了。\n\n第三段。\n\n全部重写了。')
})

test('a merged text that one side writes on in is merged without repeating anything', () => {
    const here = '她是左手使剑的剑客。'
    const there = '她是剑客，很少下山。'
    const merged = mergeProse('她是剑客。', here, there)
    assert.equal(mergeProse(there, '她是剑客，很少下山，也不见人。', merged), `${here}她是剑客，很少下山，也不见人。`)
    assert.equal(mergeProse(merged, `${here}还很年轻。${there}`, `${here}她是剑客，从不下山。`), `${here}还很年轻。她是剑客，从不下山。`)
})

test('in a list an item changed on both sides is two items', () => {
    assert.equal(mergeLines('第一件事\n第二件事', '第一件事\n第二件事\n这里加的', '第一件事\n第二件事\n那里加的'), '第一件事\n第二件事\n这里加的\n那里加的')
    assert.equal(mergeLines('第一件事\n第二件事', '第一件大事\n第二件事', '第一件小事\n第二件事'), '第一件大事\n第一件小事\n第二件事')
})
