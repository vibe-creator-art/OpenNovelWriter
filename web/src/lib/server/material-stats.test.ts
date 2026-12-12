// What the list says about a material: its length, its words by the rule a chapter's are counted
// by, the chapters a reader would count, and its pages.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { countManuscriptWords } from '@/lib/word-count'
import { countMaterialWords, materialStats, measureMaterial } from './material-stats'

const paragraph = (sentence: string, lines: number) => `　　${sentence.repeat(8)}\n`.repeat(lines)

test('words are counted as a chapter counts them, whatever the script and the spaces between', () => {
    for (const text of [
        '',
        '正文测试。',
        '　　他走过山路，看见了远处的村庄。\n\n　　“1832 年的 Reform Act，”她说，“改变了一切。”\n',
        'The Reform Act of 1832\twas passed in June.\r\n　Next line…',
        'かな カナ 한국어 mixed漢字text',
        '   \n\t 　  ',
    ]) {
        assert.equal(countMaterialWords(text), countManuscriptWords(text), JSON.stringify(text))
    }
})

test('a novel counts its chapters, not its volumes; a text without headings counts none', () => {
    const novel = ['第一卷 少年', '第一章 山路', '第二章 离乡', '第二卷 远行', '第三章 渡江']
        .map((title) => `${title}\n${title.includes('卷') ? '' : paragraph('他走过山路，看见了远处的村庄。', 20)}`).join('')
    const stats = measureMaterial(novel, 'text')
    assert.equal(stats.charCount, novel.length)
    assert.equal(stats.wordCount, countManuscriptWords(novel))
    assert.equal(stats.chapterCount, 3)
    assert.equal(stats.pageCount, 3)

    const plain = paragraph('没有标题的笔记，一行接着一行。', 2000)
    const plainStats = measureMaterial(plain, 'text')
    assert.equal(plainStats.chapterCount, 0)
    assert.ok(plainStats.pageCount > 1)
})

test('a Markdown document counts the headings of its second level, the innermost that starts a page', () => {
    const body = paragraph('工业革命改变了城市的面貌。', 12)
    const document = `# 英国近代史\n\n## 第一章 工业革命\n\n${body}\n### 蒸汽机\n\n${body}\n## 第二章 议会改革\n\n${body}\n### 1832 年\n\n${body}`
    assert.equal(measureMaterial(document, 'markdown').chapterCount, 2)
    assert.equal(measureMaterial(`# 一\n\n${body}\n# 二\n\n${body}`, 'markdown').chapterCount, 2)
})

test('a stored material is measured once, however often and however close together it is asked for', async () => {
    let reads = 0
    const load = async () => {
        reads++
        return '第一章 山路\n正文。\n'
    }
    const [first, second] = await Promise.all([materialStats('one', 'text', load), materialStats('one', 'text', load)])
    assert.deepEqual(first, { charCount: 11, wordCount: 8, chapterCount: 1, pageCount: 1 })
    assert.equal(second, first)
    assert.equal(await materialStats('one', 'text', load), first)
    assert.equal(reads, 1)
})

test('a material that is gone, or whose text could not be read, is asked for again the next time', async () => {
    assert.equal(await materialStats('gone', 'text', async () => null), null)
    assert.deepEqual(await materialStats('gone', 'text', async () => '正文'), { charCount: 2, wordCount: 2, chapterCount: 0, pageCount: 1 })

    await assert.rejects(materialStats('broken', 'text', async () => {
        throw new Error('database is locked')
    }))
    assert.equal((await materialStats('broken', 'text', async () => '正文'))?.charCount, 2)
})
