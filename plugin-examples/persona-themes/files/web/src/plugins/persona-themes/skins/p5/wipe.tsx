import type { CSSProperties } from 'react'
import type { WipeModel } from '../../types'
import { Dots, Mark, Star } from './art'
import { RansomTitle } from './ransom'

const BANDS = 6

/** The picture between two scenes; it is drawn twice, a half each, and torn down the middle. */
function Picture({ title, label }: Pick<WipeModel, 'title' | 'label'>) {
    return (
        <div className="p5-wipe-picture">
            <span className="p5-rays" />
            <Dots className="p5-wipe-dots" />
            <Star className="p5-wipe-star is-back" fill="#fff" />
            <Star className="p5-wipe-star" />
            <span className="p5-wipe-strip" />
            <div className="p5-wipe-words">
                <RansomTitle text={title ?? label} on="white" silent />
            </div>
            {title && <span className="p5-wipe-label">{label}</span>}
            <Mark className="p5-wipe-mark" />
        </div>
    )
}

/** Bands slam in from above and below by turns; the picture is slapped on; then it is torn in two. */
export function Wipe({ title, label }: WipeModel) {
    return (
        <div className="p5-wipe">
            <span className="sr-only">{title ? `${label} ${title}` : label}</span>
            {Array.from({ length: BANDS }, (_, at) => (
                <span key={at} className="p5-wipe-band" style={{ '--at': at } as CSSProperties} aria-hidden />
            ))}
            {(['left', 'right'] as const).map((half) => (
                <div key={half} className="p5-wipe-half" data-half={half} aria-hidden>
                    <span className="p5-wipe-edge" />
                    <Picture title={title} label={label} />
                </div>
            ))}
        </div>
    )
}

/** One cut across the editor's middle, with the new page's word on the blade. */
export function TabWipe({ word }: { word: string }) {
    return (
        <div className="p5-slash">
            <span className="p5-slash-blade is-red" />
            <span className="p5-slash-blade">
                <b>{word}</b>
            </span>
        </div>
    )
}

export function Loading({ label }: { label: string }) {
    return (
        <div className="p5-loading pt-motion">
            <Dots className="p5-loading-dots" />
            <Mark className="p5-spin" />
            <p>
                <b aria-hidden>NOW LOADING</b>
                <span>{label}</span>
            </p>
        </div>
    )
}
