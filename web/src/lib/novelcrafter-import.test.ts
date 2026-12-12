import assert from 'node:assert/strict'
import test from 'node:test'

import { importNovelCrafterProject } from './novelcrafter-import'

const labels = { invalidProject: 'invalid', missingImportContent: 'empty' }

function projectFile(path: string, text: string) {
    const file = new File([text], path.split('/').at(-1) ?? path)
    Object.defineProperty(file, 'webkitRelativePath', { value: path })
    return file
}

async function importManuscript(markdown: string) {
    const result = await importNovelCrafterProject([projectFile('Project/novel.md', markdown)], labels)
    return result.manuscript.chapters.map(({ title, content, summary }) => ({ title, content, summary }))
}

test('the scenes of a chapter are joined with one section break between them', async () => {
    const chapters = await importManuscript([
        '# Novel', '', '## Act One', '',
        '### Chapter 1: Two Scenes', '',
        'First summary', '---', 'First scene.', '',
        '* * *', '',
        'Second summary', '---', 'Second scene.', '',
    ].join('\n'))
    assert.deepEqual(chapters, [{ title: 'Two Scenes', content: '<p>First scene.</p><hr><p>Second scene.</p>', summary: 'First summary\n\nSecond summary' }])
})

test('break lines inside scenes never leave a chapter with a break at either end or two in a row', async () => {
    const chapters = await importManuscript([
        '# Novel', '', '## Act One', '',
        '### Chapter 1: Breaks', '',
        // Ends with a break, before the break between scenes.
        'First summary', '---', 'First scene.', '___', '',
        '* * *', '',
        // Starts with one (after its summary line), and has two in a row inside.
        'Second summary', '---', '---', 'Second scene.', '- - -', '___', 'Still second.', '',
        '* * *', '',
        // Nothing but a break.
        '____', '',
        '* * *', '',
        // Ends the chapter with one.
        'Last scene.', '----', '',
        '### Chapter 2: Leading', '',
        '___', 'Only scene.', '',
    ].join('\n'))
    assert.deepEqual(chapters, [
        {
            title: 'Breaks',
            content: '<p>First scene.</p><hr><p>Second scene.</p><hr><p>Still second.</p><hr><p>Last scene.</p>',
            summary: 'First summary\n\nSecond summary',
        },
        { title: 'Leading', content: '<p>Only scene.</p>', summary: undefined },
    ])
})
