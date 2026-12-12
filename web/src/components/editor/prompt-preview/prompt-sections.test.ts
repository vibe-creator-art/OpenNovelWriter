import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
    findPromptMatches,
    parsePromptSections,
    readTagLine,
    sectionBody,
    sectionText,
    type ParsedPrompt,
} from './prompt-sections'

/** The parts as short strings: `text 0-2` for lines 0 and 1, `<Name> 2-5` for a section on lines 2 to 5. */
function outline(parsed: ParsedPrompt) {
    return parsed.parts.map((part) => {
        if (part.kind === 'text') return `text ${part.from}-${part.to}`
        const section = parsed.sections[part.section]
        return `<${section.name}> ${section.open}-${section.close}`
    })
}

function parse(lines: string[]) {
    const text = lines.join('\n')
    const parsed = parsePromptSections(text)
    // Whatever the text, the lines are the text.
    assert.equal(parsed.lines.join('\n'), text)
    return parsed
}

describe('tag lines', () => {
    test('a line that is only an opening or closing tag', () => {
        assert.deepEqual(readTagLine('<Outline>'), { kind: 'open', name: 'Outline' })
        assert.deepEqual(readTagLine('</Outline>'), { kind: 'close', name: 'Outline' })
        assert.deepEqual(readTagLine('\t  <Previous_Text-2>\r'), { kind: 'open', name: 'Previous_Text-2' })
        assert.deepEqual(readTagLine('<大纲>'), { kind: 'open', name: '大纲' })
    })

    test('anything more or less on the line is text', () => {
        for (const line of [
            '<Instruction>：包含关于你输出“内容”的指令。',
            '前文<Outline>',
            '<Outline> </Outline>',
            '<Term name="x">',
            '<br/>',
            '< Outline>',
            '<1st>',
            '<>',
            '</>',
            '<<Outline>>',
            '',
        ]) {
            assert.equal(readTagLine(line), null, line)
        }
    })
})

describe('sections', () => {
    test('text with no tags is one run of text', () => {
        const parsed = parse(['飞舟落在城西泊舟台上时，日头刚过晌午。', '', '他推开舱门。'])
        assert.deepEqual(outline(parsed), ['text 0-3'])
        assert.deepEqual(parsed.sections, [])
        assert.deepEqual(parsed.tags, [null, null, null])
    })

    test('an empty text is one empty line', () => {
        const parsed = parse([''])
        assert.deepEqual(parsed.lines, [''])
        assert.deepEqual(outline(parsed), ['text 0-1'])
    })

    test('a rendered prompt: sections between lines that belong to the message', () => {
        const parsed = parse([
            '<Outline>',
            '在惊雷谷平台，洛海瑶联络云依。',
            '</Outline>',
            '',
            '<PreviousText>',
            '前文。',
            '',
            '前文第二段。',
            '</PreviousText>',
            '',
            '<Instruction>',
            '写陆昭进城。',
            '</Instruction>',
            '',
            '现在，请直接切入叙事文本。',
        ])
        assert.deepEqual(outline(parsed), ['<Outline> 0-2', 'text 3-4', '<PreviousText> 4-8', 'text 9-10', '<Instruction> 10-12', 'text 13-15'])
        assert.equal(sectionBody(parsed, parsed.sections[1]), '前文。\n\n前文第二段。')
        assert.equal(sectionText(parsed, parsed.sections[2]), '<Instruction>\n写陆昭进城。\n</Instruction>')
    })

    test('tags inside a section are its text, but still tag lines', () => {
        const parsed = parse([
            '<DetailedOutline>',
            '<ChapterOutline>',
            '第一章。',
            '</ChapterOutline>',
            '</DetailedOutline>',
        ])
        assert.deepEqual(outline(parsed), ['<DetailedOutline> 0-4'])
        assert.deepEqual(parsed.tags, ['open', 'open', null, 'close', 'close'])
    })

    test('an opening tag that is never closed is text, and a pair after it is still found', () => {
        const parsed = parse(['<Planning>', '计划。', '<Content>', '正文。', '</Content>'])
        assert.deepEqual(outline(parsed), ['text 0-2', '<Content> 2-4'])
    })

    test('a closing tag with no opening one is text', () => {
        const parsed = parse(['</Outline>', '大纲。', '<Outline>', '</Outline>', '</Outline>'])
        assert.deepEqual(outline(parsed), ['text 0-2', '<Outline> 2-3', 'text 4-5'])
    })

    test('the same section twice is two sections', () => {
        const parsed = parse(['<Term>', '甲', '</Term>', '<Term>', '乙', '</Term>'])
        assert.deepEqual(outline(parsed), ['<Term> 0-2', '<Term> 3-5'])
    })

    test('a section nested in one of the same name: the outer pair is the section', () => {
        const parsed = parse(['<A>', '<A>', 'x', '</A>', '</A>', 'y'])
        assert.deepEqual(outline(parsed), ['<A> 0-4', 'text 5-6'])
    })

    test('an unclosed tag before a pair of the same name leaves the pair to itself', () => {
        const parsed = parse(['<A>', 'x', '<A>', 'y', '</A>'])
        assert.deepEqual(outline(parsed), ['text 0-2', '<A> 2-4'])
    })

    test('tags that cross: the first pair is the section, the rest is text', () => {
        const parsed = parse(['<A>', '<B>', '</A>', '</B>'])
        assert.deepEqual(outline(parsed), ['<A> 0-2', 'text 3-4'])
    })

    test('a section with nothing in it', () => {
        const parsed = parse(['<Empty>', '</Empty>'])
        assert.deepEqual(outline(parsed), ['<Empty> 0-1'])
        assert.equal(sectionBody(parsed, parsed.sections[0]), '')
    })

    test('indented tags and Windows line ends still mark sections, and the text stays as it is', () => {
        const parsed = parse(['\t<Outline>\r', '\t\t大纲。\r', '\t</Outline>\r', ''])
        assert.deepEqual(outline(parsed), ['<Outline> 0-2', 'text 3-4'])
        assert.equal(parsed.lines[1], '\t\t大纲。\r')
    })

    test('a closing tag must name the section it closes', () => {
        const parsed = parse(['<Outline>', '大纲。', '</outline>'])
        assert.deepEqual(outline(parsed), ['text 0-3'])
    })

    test('a long text of unmatched tags parses in linear time', () => {
        const lines = Array.from({ length: 20000 }, (_, index) => (index % 2 ? '<A>' : `第${index}行`))
        const started = Date.now()
        const parsed = parse(lines)
        assert.ok(Date.now() - started < 500)
        assert.deepEqual(outline(parsed), ['text 0-20000'])
    })
})

describe('search', () => {
    const messages = [
        ['<Outline>', 'Lu Zhao enters the city. lu zhao waits.', '</Outline>'],
        ['陆昭进城。陆昭', '(a+b)*c [x]', 'aaaa'],
    ]

    test('finds every match in reading order, ignoring case', () => {
        assert.deepEqual(findPromptMatches(messages, 'LU ZHAO'), [
            { message: 0, line: 1, start: 0, end: 7 },
            { message: 0, line: 1, start: 25, end: 32 },
        ])
        assert.deepEqual(findPromptMatches(messages, '陆昭').map((match) => [match.message, match.line, match.start]), [
            [1, 0, 0],
            [1, 0, 5],
        ])
    })

    test('finds tag names too, on the tag lines', () => {
        assert.deepEqual(findPromptMatches(messages, 'outline').map((match) => match.line), [0, 2])
    })

    test('the query is plain text, not a pattern', () => {
        assert.deepEqual(findPromptMatches(messages, '(a+b)*c [x]'), [{ message: 1, line: 1, start: 0, end: 11 }])
        assert.deepEqual(findPromptMatches(messages, '.').map((match) => match.start), [23, 38])
    })

    test('matches do not overlap', () => {
        assert.deepEqual(findPromptMatches(messages, 'aa').map((match) => match.start), [0, 2])
    })

    test('a query of only spaces finds nothing; spaces around a word are kept', () => {
        assert.deepEqual(findPromptMatches(messages, '   '), [])
        assert.deepEqual(findPromptMatches(messages, ''), [])
        assert.deepEqual(findPromptMatches(messages, ' waits').map((match) => match.start), [32])
    })
})
