import { useMemo, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import { seeded } from './shapes'

/** The ground the word is glued on; its letters are chosen to stand out from it. */
export type RansomGround = 'red' | 'black' | 'white'

type LetterStyle = CSSProperties & Record<`--${string}`, string | number>

/** Classes in base.css: a typeface each, sized so that their capitals match. */
const LATIN_FACES = ['anton', 'slab', 'wide', 'didone', 'narrow', 'anton', 'type', 'caslon'] as const
const CJK_FACES = ['qingke', 'heavy', 'song', 'heavy', 'qingke'] as const

/** What a letter is cut from, by what the word is glued on. Listed as often as it should turn up. */
const PAPERS: Record<RansomGround, readonly string[]> = {
    red: ['ink', 'paper', 'ink', 'bare-paper', 'paper', 'ink'],
    black: ['paper', 'red', 'bare-paper', 'paper', 'bare-paper', 'paper'],
    white: ['ink', 'bare-ink', 'ink', 'red', 'bare-ink', 'ink'],
}

const CUTS = 6
/** Letters that are as easy to read small as large. */
const LOWERCASE = /[aegmnrt]/i
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/

/** Picks one of `count`, never the same twice running. */
function nextOf(random: number, count: number, last: number) {
    const at = Math.floor(random * (count - 1))
    return last >= 0 && at >= last ? at + 1 : at
}

function cutLetters(text: string, seed: string, on: RansomGround) {
    const next = seeded(seed)
    let face = -1
    let paper = -1
    let cut = -1
    let tilt = next() < 0.5 ? -1 : 1
    return [...text].map((letter, index) => {
        const cjk = CJK.test(letter)
        const faces = cjk ? CJK_FACES : LATIN_FACES
        face = nextOf(next(), faces.length, face >= faces.length ? -1 : face)
        paper = nextOf(next(), PAPERS[on].length, paper)
        cut = nextOf(next(), CUTS, cut)
        // Neighbours lean opposite ways, so the word as a whole stays level.
        tilt = -tilt
        const small = index > 0 && !cjk && LOWERCASE.test(letter) && next() < 0.34
        return {
            letter: small ? letter.toLowerCase() : letter,
            className: `p5-letter p5-face-${faces[face]} p5-cut-${cut} p5-from-${PAPERS[on][paper]}`,
            style: {
                '--tilt': `${(tilt * (1.5 + next() * 5.5)).toFixed(1)}deg`,
                '--rise': `${((next() - 0.5) * 0.14).toFixed(3)}em`,
                '--grow': (index === 0 ? 1.12 + next() * 0.1 : 0.9 + next() * 0.2).toFixed(2),
                '--at': index,
            } satisfies LetterStyle as LetterStyle,
        }
    })
}

/**
 * A word cut out of newspapers, one scrap a letter. The scraps are for the eyes; a screen reader gets the
 * word once, in one piece.
 */
export function Ransom({ text, on, seed = text, className, silent = false }: {
    text: string
    on: RansomGround
    /** Another seed cuts the same word another way. */
    seed?: string
    className?: string
    /** The element round it already says the word. */
    silent?: boolean
}) {
    const words = useMemo(() => {
        const letters = cutLetters(text, seed, on)
        // A Latin word stays on one line; Chinese may break between any two characters.
        const groups: (typeof letters)[] = [[]]
        for (const letter of letters) {
            if (/\s/.test(letter.letter)) groups.push([])
            else if (CJK.test(letter.letter)) groups.push([letter], [])
            else groups[groups.length - 1].push(letter)
        }
        return groups.filter((group) => group.length > 0)
    }, [text, seed, on])

    return (
        <span className={cn('p5-ransom', `p5-on-${on}`, className)}>
            {!silent && <span className="sr-only">{text}</span>}
            <span aria-hidden className="p5-ransom-line">
                {words.map((word, index) => (
                    <span key={index} className={cn('p5-word', word.length > 1 && 'p5-word-long')}>
                        {word.map(({ letter, className: cuts, style }) => (
                            <span key={style['--at']} className={cuts} style={style}>
                                {letter}
                            </span>
                        ))}
                    </span>
                ))}
            </span>
        </span>
    )
}

/** Longer than this, a title is a line to read, not a word to look at. */
const LONGEST_CUT = 15

/** How wide a text runs, in Chinese characters. */
function widthOf(text: string) {
    return [...text].reduce((sum, letter) => sum + (CJK.test(letter) ? 1 : 0.6), 0)
}

/** How many characters wide a title should be set to make an even block, with no letter left alone at its end. */
function columnsOf(title: string) {
    const width = widthOf(title)
    const lines = width <= 4 ? 1 : width <= 9 ? 2 : 3
    const longestWord = Math.max(...title.split(/\s+/).map((word) => (CJK.test(word) ? 1 : widthOf(word))))
    return Math.max(3, longestWord, width / lines)
}

/**
 * A novel's title, as large as its column allows: letters cut out one by one, or, for a long one, set as a
 * headline. The column has to be a size container.
 */
export function RansomTitle({ text, on, seed, silent }: { text: string; on: RansomGround; seed?: string; silent?: boolean }) {
    if (widthOf(text) > LONGEST_CUT) return <span className="p5-headline">{text}</span>
    return (
        <span
            className="p5-title"
            style={{ '--columns': Math.ceil(columnsOf(text)), '--letters': Math.ceil(widthOf(text)) } as LetterStyle}
        >
            <Ransom text={text} on={on} seed={seed} silent={silent} />
        </span>
    )
}
