/**
 * Works out how a text file is encoded and decodes it. Chinese .txt files from the web are often
 * GBK or Big5 rather than UTF-8, and nothing in such a file says which, so the bytes are read
 * every way that could fit and the reading that looks most like Chinese text wins.
 */

export type TextFileEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030' | 'big5'

export interface DecodedTextFile {
    text: string
    encoding: TextFileEncoding
}

// Guesses are judged on part of the file: reading all of a 30 MB book once per guess would be slow.
const SAMPLE_BYTES = 64 * 1024
const SAMPLE_CHARS = 32 * 1024

/**
 * A UTF-8 reading may hold this many replacement characters for each non-ASCII character and still
 * be taken as UTF-8 with a few broken bytes. Read as UTF-8, GBK or Big5 text gives one for most
 * of its characters (75–85 % in the tests), so the line sits far from both.
 */
const NEAR_UTF8_MAX_BAD_SHARE = 0.01
/** The same for a guessed encoding: unmapped bytes and private-use characters are signs of a wrong guess. */
const GUESS_MAX_BAD_SHARE = 0.01
/** Control characters text may hold, as a share of all its characters. Binary data has far more. */
const MAX_CONTROL_SHARE = 0.001
/** UTF-16 text with ASCII in it has a zero byte on the same side of most of its ASCII characters. */
const UTF16_MIN_ZERO_SHARE = 0.1
/**
 * Below this share of common characters among the Chinese ones, a reading is noise and not text.
 * Modern prose runs far above it (35 % in the tests) and a reading in the wrong encoding near 0;
 * the line is low to let through texts with few of these words, such as classical Chinese or lists
 * of names. It is only asked of a sample with enough Chinese characters for the share to mean something.
 */
const MIN_COMMON_SHARE = 0.02
const MIN_HAN_FOR_COMMON_SHARE = 200

// The most frequent characters of modern Chinese, in simplified and in traditional writing.
const COMMON_HAN = new Set([
    ...'的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会',
    ...'的一是了我不人在他有這個上們來到時大地為子中你說生國年著就那和要她出也得裡後自以會',
])

interface TextStats {
    length: number
    nonAscii: number
    replacement: number
    privateUse: number
    controls: number
    han: number
    common: number
}

function measure(text: string): TextStats {
    const stats: TextStats = { length: text.length, nonAscii: 0, replacement: 0, privateUse: 0, controls: 0, han: 0, common: 0 }
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        if (code < 0x80) {
            // Tab, line breaks, form feed and the DOS end-of-file mark turn up in real text files.
            if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0b && code !== 0x0c && code !== 0x0d && code !== 0x1a) || code === 0x7f) {
                stats.controls++
            }
            continue
        }
        stats.nonAscii++
        if (code <= 0x9f) stats.controls++
        else if (code === 0xfffd) stats.replacement++
        else if (code >= 0xe000 && code <= 0xf8ff) stats.privateUse++
        else if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0xf900 && code <= 0xfaff)) {
            stats.han++
            if (COMMON_HAN.has(text[i])) stats.common++
        }
    }
    return stats
}

function fewControls(stats: TextStats) {
    return stats.controls <= stats.length * MAX_CONTROL_SHARE
}

function fewErrors(stats: TextStats, maxShare: number, countPrivateUse: boolean) {
    const bad = stats.replacement + (countPrivateUse ? stats.privateUse : 0)
    return bad <= stats.nonAscii * maxShare
}

function decode(encoding: TextFileEncoding, bytes: Uint8Array): string {
    // `stream` leaves out a character cut in half at the very end, as in a file that was cut short.
    return new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes, { stream: true })
}

function decodeStrictUtf8(bytes: Uint8Array): string | null {
    try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: true })
    } catch {
        return null
    }
}

function encodingFromBom(bytes: Uint8Array): { encoding: TextFileEncoding; length: number } | null {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', length: 3 }
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', length: 2 }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', length: 2 }
    return null
}

function utf16FromZeroBytes(sample: Uint8Array): 'utf-16le' | 'utf-16be' | null {
    const pairs = sample.length >> 1
    if (pairs === 0) return null
    let even = 0
    let odd = 0
    for (let i = 0; i + 1 < sample.length; i += 2) {
        if (sample[i] === 0) even++
        if (sample[i + 1] === 0) odd++
    }
    // Binary data has zero bytes on both sides alike.
    if (odd >= pairs * UTF16_MIN_ZERO_SHARE && even * 4 <= odd) return 'utf-16le'
    if (even >= pairs * UTF16_MIN_ZERO_SHARE && odd * 4 <= even) return 'utf-16be'
    return null
}

/**
 * Decodes a text file in whichever of UTF-8, UTF-16, GB18030 (which covers GBK and GB2312) and Big5
 * it is written in. Returns null for something that is not text in one of these. The text has no
 * byte order mark; line endings are left as they are.
 */
export function decodeTextFile(bytes: Uint8Array): DecodedTextFile | null {
    const bom = encodingFromBom(bytes)
    if (bom) {
        const text = decode(bom.encoding, bytes.subarray(bom.length))
        return fewControls(measure(text.slice(0, SAMPLE_CHARS))) ? { text, encoding: bom.encoding } : null
    }
    if (bytes.length === 0) return { text: '', encoding: 'utf-8' }

    const head = bytes.subarray(0, SAMPLE_BYTES)
    const hasZeroBytes = head.includes(0)

    const strict = decodeStrictUtf8(bytes)
    if (strict !== null && fewControls(measure(strict.slice(0, SAMPLE_CHARS)))) return { text: strict, encoding: 'utf-8' }

    if (hasZeroBytes) {
        const utf16 = utf16FromZeroBytes(head)
        if (utf16) {
            const text = decode(utf16, bytes)
            const stats = measure(text.slice(0, SAMPLE_CHARS))
            if (fewControls(stats) && fewErrors(stats, GUESS_MAX_BAD_SHARE, false)) return { text, encoding: utf16 }
        }
    }

    // Samples of the other encodings start at the first non-ASCII byte: a GBK file can open with
    // pages of plain ASCII, which read the same in all of them.
    const firstHigh = Math.max(0, bytes.findIndex((byte) => byte >= 0x80))
    const legacySample = bytes.subarray(firstHigh, firstHigh + SAMPLE_BYTES)

    // The sample first, so a GBK book is not decoded and counted whole as UTF-8 only to be turned down.
    if (fewErrors(measure(decode('utf-8', legacySample)), NEAR_UTF8_MAX_BAD_SHARE, false)) {
        const loose = decode('utf-8', bytes)
        const looseStats = measure(loose)
        if (fewControls(looseStats) && fewErrors(looseStats, NEAR_UTF8_MAX_BAD_SHARE, false)) return { text: loose, encoding: 'utf-8' }
    }

    // GBK and Big5 overlap so much that most files are valid in both: the reading with more of the
    // common characters wins. GBK goes first, being the more common, and keeps a tie.
    const candidates: Array<{ encoding: TextFileEncoding; sample: Uint8Array }> = [
        { encoding: 'gb18030', sample: legacySample },
        { encoding: 'big5', sample: legacySample },
    ]
    // UTF-16 Chinese text has too little ASCII for its zero bytes to give it away, but it has some.
    if (hasZeroBytes && bytes.length % 2 === 0) {
        candidates.push({ encoding: 'utf-16le', sample: head }, { encoding: 'utf-16be', sample: head })
    }

    let best: { encoding: TextFileEncoding; stats: TextStats } | null = null
    for (const candidate of candidates) {
        const stats = measure(decode(candidate.encoding, candidate.sample))
        if (!fewControls(stats) || !fewErrors(stats, GUESS_MAX_BAD_SHARE, true)) continue
        if (!best || stats.common > best.stats.common) best = { encoding: candidate.encoding, stats }
    }
    if (!best) return null
    if (best.stats.han >= MIN_HAN_FOR_COMMON_SHARE && best.stats.common < best.stats.han * MIN_COMMON_SHARE) return null
    return { text: decode(best.encoding, bytes), encoding: best.encoding }
}
