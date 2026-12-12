/**
 * Just enough shell syntax to find the words of a command for workspace-guard.ts: quotes, escapes,
 * comments, operators, redirections, heredoc bodies, and the commands inside $(…), `…` and <(…).
 * Nothing is expanded: a variable or substitution inside a word becomes UNKNOWN.
 */

/** Stands for the value of a variable or substitution, which the scanner cannot know. */
export const UNKNOWN = '\u0000'

export type ShellWord = {
    kind: 'word'
    /** The word as the command receives it, quotes removed. */
    text: string
    /** Offsets in `text` of `~` characters that were not quoted, which the shell may expand. */
    bareTildes: number[]
    /** Here-string text: data for the command's input, not an argument. */
    data: boolean
}

export type ShellOperator = { kind: 'op'; text: string }
export type ShellToken = ShellWord | ShellOperator

/** Bash operators that redirect: the word after one names a file, or a heredoc delimiter, or here-string data. */
export const BASH_REDIRECTIONS: ReadonlySet<string> = new Set(['<<<', '<<-', '<<', '>>', '>&', '<&', '>|', '<>', '&>>', '&>', '<', '>'])

/** Longest first, so `&&` is not read as `&` twice. */
const BASH_OPERATORS = [
    '<<<', '<<-', '&>>', ';;&',
    '<<', '>>', '>&', '<&', '>|', '<>', '&>', '&&', '||', ';;', ';&', '|&',
    '<', '>', ';', '&', '|', '(', ')',
]

const word = (text: string, bareTildes: number[], data = false): ShellWord => ({ kind: 'word', text, bareTildes, data })
const op = (text: string): ShellOperator => ({ kind: 'op', text })

/** Index just past the bracket that closes the one at `start`. */
function skipBalanced(source: string, start: number, open: string, close: string) {
    let depth = 0
    for (let i = start; i < source.length; i++) {
        if (source[i] === open) depth++
        else if (source[i] === close && --depth === 0) return i + 1
    }
    return source.length
}

/**
 * The command lists of a bash command: the command itself first, then each $(…), `…` and <(…) in it,
 * each a list of its own so that its first word is a command name again.
 */
export function scanBash(source: string): ShellToken[][] {
    const lists: ShellToken[][] = []
    const n = source.length
    let i = 0

    function scanList(close: ')' | '`' | null) {
        const tokens: ShellToken[] = []
        lists.push(tokens)
        let text = ''
        let bareTildes: number[] = []
        let inWord = false
        let depth = 0
        let next: 'arg' | 'delimiter' | 'data' = 'arg'
        let stripTabs = false
        const heredocs: Array<{ delimiter: string; stripTabs: boolean }> = []

        const append = (value: string, quoted: boolean) => {
            if (!quoted) {
                for (let k = 0; k < value.length; k++) if (value[k] === '~') bareTildes.push(text.length + k)
            }
            text += value
            inWord = true
        }
        const reset = () => {
            text = ''
            bareTildes = []
            inWord = false
        }
        const flush = () => {
            if (!inWord) return
            if (next === 'delimiter') heredocs.push({ delimiter: text, stripTabs })
            else tokens.push(word(text, bareTildes, next === 'data'))
            next = 'arg'
            reset()
        }
        // Heredoc bodies start on the line after their operator; they are file contents, never words.
        const skipHeredocBodies = () => {
            for (const heredoc of heredocs.splice(0)) {
                while (i < n) {
                    const end = source.indexOf('\n', i)
                    const line = source.slice(i, end < 0 ? n : end)
                    i = end < 0 ? n : end + 1
                    if ((heredoc.stripTabs ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === heredoc.delimiter) break
                }
            }
        }
        // $NAME, ${…}, $((…)), $(…) and `…` at `i`. Returns false when `i` starts none of them.
        const readExpansion = () => {
            if (source[i] === '`') {
                i++
                scanList('`')
                append(UNKNOWN, true)
                return true
            }
            const after = source[i + 1]
            if (after === '(') {
                if (source[i + 2] === '(') {
                    i = skipBalanced(source, i + 1, '(', ')')
                } else {
                    i += 2
                    scanList(')')
                }
            } else if (after === '{') {
                i = skipBalanced(source, i + 1, '{', '}')
            } else if (after !== undefined && /[A-Za-z_]/.test(after)) {
                i += 2
                while (i < n && /\w/.test(source[i])) i++
            } else if (after !== undefined && /[0-9@*#?$!-]/.test(after)) {
                i += 2
            } else {
                return false
            }
            append(UNKNOWN, true)
            return true
        }
        const readDoubleQuoted = () => {
            i++
            while (i < n && source[i] !== '"') {
                const c = source[i]
                if (c === '\\') {
                    const escaped = source[i + 1]
                    if (escaped === '\n') {
                        i += 2
                        continue
                    }
                    if (escaped !== undefined && '"\\$`'.includes(escaped)) {
                        append(escaped, true)
                        i += 2
                        continue
                    }
                } else if ((c === '$' || c === '`') && readExpansion()) {
                    continue
                }
                append(c, true)
                i++
            }
            i++
        }

        while (i < n) {
            const c = source[i]
            if (close !== null && c === close && (close === '`' || depth === 0)) {
                i++
                break
            }
            if (c === ' ' || c === '\t' || c === '\r') {
                flush()
                i++
            } else if (c === '\n') {
                flush()
                tokens.push(op('\n'))
                i++
                skipHeredocBodies()
            } else if (c === '#' && !inWord) {
                while (i < n && source[i] !== '\n') i++
            } else if (c === '\\') {
                if (source[i + 1] !== '\n') append(source[i + 1] ?? '', true)
                i += 2
            } else if (c === "'") {
                const end = source.indexOf("'", i + 1)
                const stop = end < 0 ? n : end
                append(source.slice(i + 1, stop), true)
                i = stop + 1
            } else if (c === '"') {
                readDoubleQuoted()
            } else if (c === '$' && source[i + 1] === "'") {
                // $'…': backslash escapes; their meaning does not matter here.
                let value = ''
                i += 2
                while (i < n && source[i] !== "'") {
                    if (source[i] === '\\') i++
                    value += source[i] ?? ''
                    i++
                }
                i++
                append(value, true)
            } else if ((c === '$' || c === '`') && readExpansion()) {
                // Read.
            } else if ((c === '<' || c === '>') && source[i + 1] === '(') {
                // Process substitution: a command list whose output is passed as a file name.
                flush()
                i += 2
                scanList(')')
                append(UNKNOWN, true)
            } else {
                const operator = BASH_OPERATORS.find((candidate) => source.startsWith(candidate, i))
                if (!operator) {
                    append(c, false)
                    i++
                    continue
                }
                if (BASH_REDIRECTIONS.has(operator)) {
                    // A descriptor number against the operator, as in 2>file, belongs to the redirection.
                    if (inWord && /^\d+$/.test(text)) reset()
                    else flush()
                    if (operator === '<<' || operator === '<<-') {
                        next = 'delimiter'
                        stripTabs = operator === '<<-'
                    } else if (operator === '<<<') {
                        next = 'data'
                    }
                } else {
                    flush()
                    if (operator === '(') depth++
                    else if (operator === ')') depth--
                }
                tokens.push(op(operator))
                i += operator.length
            }
        }
        flush()
    }

    scanList(null)
    return lists
}

/**
 * The words of a PowerShell command: quotes ('' and backtick escapes), comments, here-strings (data,
 * skipped), variables and $(…) subexpressions (unknown; a subexpression's own words are scanned too).
 */
export function scanPowerShell(source: string): ShellToken[][] {
    const tokens: ShellToken[] = []
    const lists: ShellToken[][] = [tokens]
    const n = source.length
    let i = 0
    let text = ''
    let bareTildes: number[] = []
    let inWord = false

    const append = (value: string, quoted: boolean) => {
        if (!quoted) {
            for (let k = 0; k < value.length; k++) if (value[k] === '~') bareTildes.push(text.length + k)
        }
        text += value
        inWord = true
    }
    const flush = () => {
        if (inWord) tokens.push(word(text, bareTildes))
        text = ''
        bareTildes = []
        inWord = false
    }
    const readVariable = () => {
        const after = source[i + 1]
        if (after === '(') {
            const end = skipBalanced(source, i + 1, '(', ')')
            lists.push(...scanPowerShell(source.slice(i + 2, end - 1)))
            i = end
        } else if (after === '{') {
            i = skipBalanced(source, i + 1, '{', '}')
        } else if (after !== undefined && /[\w?^$]/.test(after)) {
            i += 2
            // A scope or drive prefix such as $env:PATH is part of the name.
            while (i < n && /[\w:]/.test(source[i])) i++
        } else {
            return false
        }
        append(UNKNOWN, true)
        return true
    }

    while (i < n) {
        const c = source[i]
        if (c === '\n' || c === '\r' || c === ' ' || c === '\t') {
            flush()
            if (c === '\n') tokens.push(op('\n'))
            i++
        } else if (c === '#' && !inWord) {
            while (i < n && source[i] !== '\n') i++
        } else if (c === '<' && source[i + 1] === '#') {
            const end = source.indexOf('#>', i + 2)
            i = end < 0 ? n : end + 2
        } else if (c === '@' && (source[i + 1] === "'" || source[i + 1] === '"') && /^[ \t]*\r?\n/.test(source.slice(i + 2))) {
            // A here-string runs to a line that starts with its closing quote and @.
            const quote = source[i + 1]
            const match = new RegExp(`\\n${quote}@`).exec(source.slice(i))
            i = match ? i + match.index + match[0].length : n
            flush()
        } else if (c === '`') {
            append(source[i + 1] ?? '', true)
            i += 2
        } else if (c === "'") {
            i++
            let value = ''
            while (i < n) {
                if (source[i] === "'" && source[i + 1] === "'") {
                    value += "'"
                    i += 2
                } else if (source[i] === "'") {
                    break
                } else {
                    value += source[i]
                    i++
                }
            }
            i++
            append(value, true)
        } else if (c === '"') {
            i++
            while (i < n && source[i] !== '"') {
                if (source[i] === '`') {
                    append(source[i + 1] ?? '', true)
                    i += 2
                } else if (source[i] === '$' && readVariable()) {
                    // Read.
                } else {
                    append(source[i], true)
                    i++
                }
            }
            i++
        } else if (c === '$' && readVariable()) {
            // Read.
        } else if (';|&(){},'.includes(c)) {
            flush()
            tokens.push(op(c))
            i++
        } else if (c === '>' || c === '<') {
            // 2>, *> and the like: the stream number belongs to the redirection.
            if (inWord && /^[\d*]$/.test(text)) {
                text = ''
                bareTildes = []
                inWord = false
            } else {
                flush()
            }
            const operator = source.startsWith('>>', i) ? '>>' : source.startsWith('>&', i) ? '>&' : c
            tokens.push(op(operator))
            i += operator.length
        } else {
            append(c, false)
            i++
        }
    }
    flush()
    return lists
}
