import type { CSSProperties } from 'react'
import type { EntryProps } from '../../types'
import { Shout } from './art'
import { Ransom } from './ransom'

interface ChoiceProps {
    word: string
    label: string
    selected: boolean
    entry: EntryProps
    /** Its lean in degrees. The whole button leans, so what is pressed is what is seen. */
    lean: number
    /** Which way it steps aside for the highlighted one: -1 up, 1 down. */
    side?: number
    style?: CSSProperties
}

/** One of several to choose from: its word cut out on a strip or, when it is highlighted, shouted. */
export function Choice({ word, label, selected, entry, lean, side = 0, style }: ChoiceProps) {
    return (
        <button
            className="p5-choice"
            aria-label={label}
            style={{ '--lean': `${lean}deg`, '--side': side, ...style } as CSSProperties}
            {...entry}
        >
            <span className="p5-choice-scrap" aria-hidden>
                {selected && (
                    <>
                        <Shout className="p5-choice-shout is-under" fill="#0a0a0a" />
                        <Shout className="p5-choice-shout" />
                    </>
                )}
                <Ransom text={word} on={selected ? 'white' : 'black'} silent />
                <span className="p5-choice-label">{label}</span>
            </span>
        </button>
    )
}
