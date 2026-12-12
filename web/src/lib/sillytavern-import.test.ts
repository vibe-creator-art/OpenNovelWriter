import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSillyTavernImport, type ParsedTavernCard } from './sillytavern-import'

const labels = {
    firstChapterTitle: '第一章',
    characterProfileTitle: '角色档案',
    descriptionLabel: '描述',
    personalityLabel: '性格',
    scenarioLabel: '场景',
    loreFallbackTitle: '设定',
}

test('the character profile snippet keeps the card text as Markdown', () => {
    const card = {
        data: { name: '云依', description: '**{{char}}** 是剑客。\n- 擅长轻功', personality: '  冷静  ', first_mes: '你好' },
        hasCharMacro: true,
        hasUserMacro: false,
        coverFile: null,
    } as unknown as ParsedTavernCard
    const imported = buildSillyTavernImport(card, { char: 'replace', user: 'keep' }, labels)
    assert.deepEqual(imported.snippet, { title: '角色档案', content: '描述\n**云依** 是剑客。\n- 擅长轻功\n\n性格\n冷静' })
    assert.equal(imported.firstChapter.contentHtml, '<p>你好</p>')
})

test('a card without profile text makes no snippet', () => {
    const card = { data: { name: '云依', first_mes: '' }, hasCharMacro: false, hasUserMacro: false, coverFile: null } as unknown as ParsedTavernCard
    assert.equal(buildSillyTavernImport(card, { char: 'keep', user: 'keep' }, labels).snippet, null)
})
