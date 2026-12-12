import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { DOMParser } from 'linkedom'
import { htmlToText } from './html-to-text'

const globals = globalThis as unknown as { window?: unknown; DOMParser?: unknown }

/** linkedom leaves a fragment outside the body; a browser puts it in. */
class BrowserDOMParser {
    parseFromString(html: string) {
        return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html')
    }
}

/** Run `htmlToText` the way the browser does, through the DOM. */
function inBrowser<T>(run: () => T): T {
    globals.window = globalThis
    globals.DOMParser = BrowserDOMParser
    try {
        return run()
    } finally {
        delete globals.window
        delete globals.DOMParser
    }
}

afterEach(() => {
    delete globals.window
    delete globals.DOMParser
})

// The server path puts a space where an opening tag stood; only the lines matter here.
const lines = (text: string) => text.split('\n').map((line) => line.trim())

describe('a section break in plain text', () => {
    const html = '<p>上一节。</p><hr><p>下一节。</p>'

    test('is a paragraph * * * of its own, on the server and in the browser', () => {
        assert.deepEqual(lines(htmlToText(html)), ['上一节。', '', '* * *', '', '下一节。'])
        assert.equal(inBrowser(() => htmlToText(html)), '上一节。\n\n* * *\n\n下一节。')
    })

    test('is a line of its own with single newlines between paragraphs', () => {
        assert.deepEqual(lines(htmlToText(html, { paragraphSeparator: '\n' })), ['上一节。', '* * *', '下一节。'])
        assert.equal(inBrowser(() => htmlToText(html, { paragraphSeparator: '\n' })), '上一节。\n* * *\n下一节。')
    })

    test('leaves no blank lines in front of it at the start, and none behind it at the end', () => {
        for (const convert of [(value: string) => htmlToText(value), (value: string) => inBrowser(() => htmlToText(value))]) {
            assert.deepEqual(lines(convert('<hr><p>正文。</p><hr>')), ['* * *', '', '正文。', '', '* * *'])
            assert.equal(convert('<hr/>'), '* * *')
        }
    })

    test('stands apart from text it follows inside a block', () => {
        assert.equal(inBrowser(() => htmlToText('<blockquote>甲<hr>乙</blockquote>')), '甲\n\n* * *\n\n乙')
        assert.deepEqual(lines(htmlToText('<blockquote>甲<hr class="x">乙</blockquote>')), ['甲', '', '* * *', '', '乙'])
    })
})
