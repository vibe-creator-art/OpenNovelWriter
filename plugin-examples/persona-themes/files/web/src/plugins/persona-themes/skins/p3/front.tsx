import type { CSSProperties } from 'react'
import type { FrontSceneModel, TitleModel } from '../../types'
import { DateMark, PenShape, Sliver } from './art'

/** The moon on the water: how far down each strip lies, how wide it is and how far it has slipped to the side. */
const GLITTER = [
    [16, 236, -4], [30, 196, 14], [45, 224, -12], [61, 150, 8], [77, 188, -22], [95, 112, 20], [113, 160, -6],
    [133, 92, -26], [154, 124, 16], [177, 64, -8], [201, 90, 18], [228, 44, -14], [257, 58, 6],
] as const

/** The dark seas of the moon, as overlapping ellipses: x, y, both radii and the turn. */
const SEAS = [
    [-132, -452, 74, 58, -24], [-186, -392, 42, 70, 12], [-160, -318, 58, 50, 20], [-92, -404, 40, 30, 0],
    [-104, -262, 46, 30, -18], [-168, -262, 22, 18, 0], [58, -478, 52, 44, 10], [108, -420, 56, 46, 30],
    [152, -366, 34, 44, 24], [96, -356, 22, 34, 10], [192, -474, 24, 17, -30], [6, -536, 62, 13, -4],
] as const

/**
 * A full moon just over a dark sea, and the pen hanging in front of it with its nib on the water.
 * The nib is at (0, 0), and that is where the horizon is.
 */
export function Moonrise({ className = '' }: { className?: string }) {
    return (
        <svg className={`p3-moonrise ${className}`} viewBox="-420 -720 840 1020" aria-hidden>
            <g fill="#2f6bff">
                <circle cy="-352" r="404" opacity=".16" />
                <circle cy="-352" r="338" opacity=".26" />
            </g>
            <circle cy="-352" r="272" fill="#ffe45c" />
            <g fill="#f8d443">
                {SEAS.map(([x, y, rx, ry, turn]) => (
                    <ellipse key={`${x},${y}`} rx={rx} ry={ry} transform={`translate(${x} ${y}) rotate(${turn})`} />
                ))}
            </g>
            {/* Lit from the upper left; the far side falls away. */}
            <path d="M-60,-617 A272,272 0 1 0 120,-108 A300,300 0 0 1 -60,-617 Z" fill="#fff6bd" opacity=".5" />
            <path d="M192,-160 A272,272 0 0 0 173,-562 A300,300 0 0 1 192,-160 Z" fill="#f3c02c" opacity=".75" />
            <g className="p3-moonrise-cloud">
                <path d="M-470,-178 C-380,-206 -330,-196 -286,-206 C-236,-218 -196,-204 -150,-196 C-96,-186 -52,-196 0,-184 C-76,-170 -140,-176 -204,-166 C-296,-152 -386,-160 -470,-178 Z" fill="#0b1fb4" />
                <path d="M-470,-178 C-380,-206 -330,-196 -286,-206 C-236,-218 -196,-204 -150,-196 C-96,-186 -52,-196 0,-184 C-70,-190 -108,-180 -160,-188 C-206,-196 -240,-206 -286,-196 C-338,-186 -384,-196 -470,-178 Z" fill="#7df3ff" />
            </g>
            <g className="p3-moonrise-cloud p3-moonrise-cloud-low">
                <path d="M470,-96 C396,-128 330,-120 284,-132 C226,-146 176,-128 126,-120 C86,-112 40,-118 -8,-104 C70,-84 138,-92 206,-80 C300,-66 400,-76 470,-96 Z" fill="#0a18a0" />
                <path d="M470,-96 C396,-128 330,-120 284,-132 C226,-146 176,-128 126,-120 C86,-112 40,-118 -8,-104 C44,-108 92,-102 136,-111 C184,-121 232,-134 282,-122 C334,-110 398,-118 470,-96 Z" fill="#3f8dff" />
            </g>
            <g className="p3-moonrise-glitter" fill="#ffe45c">
                {GLITTER.map(([y, half, slip]) => (
                    <path key={y} d={`M${slip - half},${y} Q${slip},${y - 5} ${slip + half},${y} Q${slip},${y + 6} ${slip - half},${y} Z`} />
                ))}
            </g>
            <g className="p3-moonrise-rings" fill="none" stroke="#fff">
                <ellipse rx="34" ry="5" strokeWidth="3" />
                <ellipse rx="86" ry="12" strokeWidth="2.4" />
                <ellipse rx="158" ry="22" strokeWidth="1.6" />
            </g>
            <g className="p3-moonrise-pen">
                <PenShape />
            </g>
        </svg>
    )
}

/** The night the front pages look out on. For the pages with a form, paper comes in from the left to write on. */
export function FrontScene({ children, home }: FrontSceneModel) {
    return (
        <div className="p3-front pt-motion" data-home={home || undefined}>
            <div className="p3-front-sky" aria-hidden />
            <div className="p3-front-sea" aria-hidden>
                <span className="p3-front-net" />
            </div>
            <Moonrise />
            <svg className="p3-front-land" viewBox="0 0 700 900" preserveAspectRatio="none" aria-hidden>
                <path fill="#7df3ff" d="M0,0 L640,0 C590,120 470,200 462,360 C454,520 560,610 452,760 C420,806 396,850 388,900 L0,900 Z" />
                <path fill="#fff" d="M0,0 L612,0 C560,120 442,196 434,360 C426,524 536,606 430,756 C396,806 374,852 366,900 L0,900 Z" />
                <path className="p3-front-spray" d="M676,0 C632,120 506,206 494,360 C482,520 592,620 484,770 C448,820 424,864 418,900" />
            </svg>
            {home ? children : <div className="p3-front-paper pt-panel">{children}</div>}
        </div>
    )
}

/** The homepage: the name in three lines, and what to do from there under it. */
export function Title({ username, items, taglines, clock, onKeyDown }: TitleModel) {
    return (
        <main className="p3-title" onKeyDown={onKeyDown}>
            <h1 aria-label="OpenNovelWriter">
                {['OPEN', 'NOVEL', 'WRITER'].map((word) => (
                    <span key={word} aria-hidden>
                        {word}
                    </span>
                ))}
            </h1>
            <p className="p3-title-lines">
                {taglines.map((line, at) => (
                    <span key={line} style={{ '--at': at } as CSSProperties} aria-hidden={at > 0 || undefined}>
                        {line}
                    </span>
                ))}
            </p>
            <div className="p3-title-menu">
                {items.map((item, at) => (
                    <button key={item.id} {...item.entry} className="p3-title-item" style={{ '--at': at } as CSSProperties} aria-label={item.label}>
                        {item.selected && <Sliver />}
                        <span className="p3-title-word">{item.word}</span>
                        <span className="p3-title-label">{item.label}</span>
                    </button>
                ))}
            </div>
            <DateMark clock={clock} className="p3-title-date">
                {username && <span className="p3-title-user">{username}</span>}
            </DateMark>
        </main>
    )
}
