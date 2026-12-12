import assert from 'node:assert/strict'
import { test } from 'node:test'

import { decodeTextFile } from './text-file-decoding'

const SIMPLIFIED =
    '那年冬天来得特别早。父亲说，北方的雪一旦下起来，就像没有尽头的信，一封接着一封寄到村子里。我们住在河边的老房子里，屋顶上的瓦片被风吹得哗哗作响。母亲每天天不亮就起床生火，把昨晚剩下的米饭煮成粥，再切一碟咸菜。她说日子再难，早饭也要吃得热乎。我那时候还小，不懂得什么叫难，只记得院子里那棵老槐树，枝丫上挂满了冰凌，太阳出来的时候，整棵树亮得像是玻璃做的。后来我离开了家，去了很远的城市读书，又在那里工作、成家。每年春节回去，村子都变一点，路修宽了，河边盖起了新楼，可那棵树一直还在。有一回我问父亲，为什么不把它砍了，院子能宽敞许多。他想了很久，只说了一句：它比我们来得早。'
const TRADITIONAL =
    '那年冬天來得特別早。父親說，北方的雪一旦下起來，就像沒有盡頭的信，一封接著一封寄到村子裡。我們住在河邊的老房子裡，屋頂上的瓦片被風吹得嘩嘩作響。母親每天天不亮就起床生火，把昨晚剩下的米飯煮成粥，再切一碟鹹菜。她說日子再難，早飯也要吃得熱乎。我那時候還小，不懂得什麼叫難，只記得院子裡那棵老槐樹，枝椏上掛滿了冰凌，太陽出來的時候，整棵樹亮得像是玻璃做的。後來我離開了家，去了很遠的城市讀書，又在那裡工作、成家。每年春節回去，村子都變一點，路修寬了，河邊蓋起了新樓，可那棵樹一直還在。有一回我問父親，為什麼不把它砍了，院子能寬敞許多。他想了很久，只說了一句：它比我們來得早。'
const ENGLISH = 'The winter came early that year. Father said the northern snow, once it starts, is like a letter with no end.'

const chapter = (body: string) => `第一章 冬天\r\n\r\n${body}\r\n${body}\r\n${body}\r\n`

function range(from: number, to: number) {
    return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

// Node decodes GBK and Big5 but cannot encode them: build the way back from the decoder's table.
function encoderFor(label: string, leads: number[], trails: number[]) {
    const decoder = new TextDecoder(label)
    const table = new Map<string, [number, number]>()
    for (const lead of leads) {
        for (const trail of trails) {
            const char = decoder.decode(new Uint8Array([lead, trail]))
            if (char.length === 1 && char !== '�' && !table.has(char)) table.set(char, [lead, trail])
        }
    }
    return (text: string) => {
        const bytes: number[] = []
        for (const char of text) {
            const code = char.charCodeAt(0)
            if (code < 0x80) {
                bytes.push(code)
                continue
            }
            const pair = table.get(char)
            if (!pair) throw new Error(`${label} has no ${char}`)
            bytes.push(...pair)
        }
        return new Uint8Array(bytes)
    }
}

const encodeGbk = encoderFor('gbk', range(0x81, 0xfe), [...range(0x40, 0x7e), ...range(0x80, 0xfe)])
// Standard Big5 rows before the Hong Kong additions, as a Big5 file would use them.
const encodeBig5 = encoderFor('big5', [...range(0xa1, 0xfe), ...range(0x81, 0xa0)], [...range(0x40, 0x7e), ...range(0xa1, 0xfe)])

function encodeUtf16(text: string, littleEndian: boolean, bom: boolean) {
    const bytes: number[] = []
    const units = (bom ? '﻿' : '') + text
    for (let i = 0; i < units.length; i++) {
        const code = units.charCodeAt(i)
        if (littleEndian) bytes.push(code & 0xff, code >> 8)
        else bytes.push(code >> 8, code & 0xff)
    }
    return new Uint8Array(bytes)
}

function concat(...parts: Uint8Array[]) {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let offset = 0
    for (const part of parts) {
        out.set(part, offset)
        offset += part.length
    }
    return out
}

const utf8 = (text: string) => new TextEncoder().encode(text)

test('empty input is empty UTF-8 text', () => {
    assert.deepEqual(decodeTextFile(new Uint8Array()), { text: '', encoding: 'utf-8' })
    assert.deepEqual(decodeTextFile(new Uint8Array([0xef, 0xbb, 0xbf])), { text: '', encoding: 'utf-8' })
})

test('UTF-8 without a byte order mark', () => {
    const text = chapter(SIMPLIFIED)
    assert.deepEqual(decodeTextFile(utf8(text)), { text, encoding: 'utf-8' })
    assert.deepEqual(decodeTextFile(utf8(ENGLISH)), { text: ENGLISH, encoding: 'utf-8' })
})

test('UTF-8 with a byte order mark, which is left out of the text', () => {
    const text = chapter(TRADITIONAL)
    assert.deepEqual(decodeTextFile(concat(new Uint8Array([0xef, 0xbb, 0xbf]), utf8(text))), { text, encoding: 'utf-8' })
})

test('UTF-16 with a byte order mark', () => {
    const text = chapter(SIMPLIFIED)
    assert.deepEqual(decodeTextFile(encodeUtf16(text, true, true)), { text, encoding: 'utf-16le' })
    assert.deepEqual(decodeTextFile(encodeUtf16(text, false, true)), { text, encoding: 'utf-16be' })
})

test('UTF-16 without a byte order mark, mostly ASCII', () => {
    const text = `${ENGLISH}\n${ENGLISH}\n一封信\n`
    assert.deepEqual(decodeTextFile(encodeUtf16(text, true, false)), { text, encoding: 'utf-16le' })
    assert.deepEqual(decodeTextFile(encodeUtf16(text, false, false)), { text, encoding: 'utf-16be' })
})

test('UTF-16 without a byte order mark, mostly Chinese', () => {
    const text = chapter(SIMPLIFIED)
    assert.deepEqual(decodeTextFile(encodeUtf16(text, true, false)), { text, encoding: 'utf-16le' })
    assert.deepEqual(decodeTextFile(encodeUtf16(text, false, false)), { text, encoding: 'utf-16be' })
})

test('GBK simplified Chinese', () => {
    const text = chapter(SIMPLIFIED)
    assert.deepEqual(decodeTextFile(encodeGbk(text)), { text, encoding: 'gb18030' })
})

test('GBK with a single short line', () => {
    assert.deepEqual(decodeTextFile(encodeGbk('第一章 出发')), { text: '第一章 出发', encoding: 'gb18030' })
})

test('GBK with a little Chinese after a lot of ASCII', () => {
    const text = `# Notes\n\n${`${ENGLISH}\n`.repeat(800)}\n## 人物\n\n张三：主角的父亲。\n`
    assert.ok(text.length > 64 * 1024)
    assert.deepEqual(decodeTextFile(encodeGbk(text)), { text, encoding: 'gb18030' })
})

test('GBK cut in the middle of its last character', () => {
    const text = chapter(SIMPLIFIED)
    const bytes = encodeGbk(text + '完')
    assert.deepEqual(decodeTextFile(bytes.subarray(0, bytes.length - 1)), { text, encoding: 'gb18030' })
})

test('Big5 traditional Chinese', () => {
    const text = chapter(TRADITIONAL)
    assert.deepEqual(decodeTextFile(encodeBig5(text)), { text, encoding: 'big5' })
    assert.deepEqual(decodeTextFile(encodeBig5('第一章 出發')), { text: '第一章 出發', encoding: 'big5' })
})

test('UTF-8 with a few broken bytes stays UTF-8', () => {
    const text = chapter(SIMPLIFIED)
    const bytes = Array.from(utf8(text))
    // A byte gone from the middle of two characters, and one character cut short at the end.
    bytes.splice(900, 1)
    bytes.splice(2400, 1)
    bytes.push(0xe5, 0x8f)
    const decoded = decodeTextFile(new Uint8Array(bytes))
    assert.equal(decoded?.encoding, 'utf-8')
    const replaced = [...decoded!.text].filter((char) => char === '�').length
    assert.ok(replaced >= 1 && replaced <= 4, `${replaced} replacement characters`)
    assert.equal(decoded!.text.length, text.length - 2 + replaced)
    assert.ok(decoded!.text.startsWith(text.slice(0, 250)))
})

test('UTF-8 cut in the middle of its last character', () => {
    const text = chapter(SIMPLIFIED)
    const bytes = utf8(text + '完')
    assert.deepEqual(decodeTextFile(bytes.subarray(0, bytes.length - 1)), { text, encoding: 'utf-8' })
})

test('binary data is not text', () => {
    let seed = 7
    const random = new Uint8Array(4096).map(() => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return seed >> 16
    })
    assert.equal(decodeTextFile(random), null)
    const png = concat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]), random)
    assert.equal(decodeTextFile(png), null)
    assert.equal(decodeTextFile(new Uint8Array(1000)), null)
    // Valid UTF-8 apart from the zero bytes, which plain text does not have.
    assert.equal(decodeTextFile(utf8(`${ENGLISH}\0\0\0\0${ENGLISH}\0\0\0\0\0\0\0`.repeat(20))), null)
})

test('text in an encoding it does not know is not taken for Chinese', () => {
    // Windows-1252 French reads as GBK with errors where an accent meets a space.
    const french = 'Le cœur a ses raisons que la raison ne connaît point. Été à la plage, café crème. '.repeat(40)
    const bytes = new Uint8Array([...french].map((char) => (char === 'œ' ? 0x9c : char.charCodeAt(0))))
    assert.equal(decodeTextFile(bytes), null)
})
