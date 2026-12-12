/** How wide a table's columns get: the same for a rendered table and for one in the note editor. */

/** A column whose longest cell is at most this wide stays on one line. A CJK character is two wide. */
const SHORT_COLUMN_WIDTH = 16

function displayWidth(text: string) {
    let widest = 0
    for (const line of text.split('\n')) {
        let width = 0
        for (const char of line) width += (char.codePointAt(0) ?? 0) > 0x2e7f ? 2 : 1
        widest = Math.max(widest, width)
    }
    return widest
}

/** For each column, whether every cell in it is short. `rows` hold the text of each cell. */
export function findShortColumns(rows: string[][]): boolean[] {
    const columns = Math.max(0, ...rows.map((row) => row.length))
    return Array.from({ length: columns }, (_, column) => rows.every((row) => displayWidth(row[column] ?? '') <= SHORT_COLUMN_WIDTH))
}

/** Short columns stay on one line and long ones wrap, so most tables fit without scrolling. */
export function tableCellClass(short: boolean) {
    return short ? 'onw-md-nowrap' : 'onw-md-wrap'
}
