import type { PosterModel, WipeModel } from '../../types'
import { PenShape, Water } from './art'
import { Moonrise } from './front'

/**
 * Water that rises over the window and drains off it at the top. Opening goes up; going back comes down.
 * Four fronts follow each other: foam, white, and two depths of blue.
 */
export function Wipe({ title, label }: WipeModel) {
    return (
        <div className="p3-wipe">
            <div className="p3-wipe-sea" aria-hidden>
                {[1, 2, 3, 4].map((front) => (
                    <svg key={front} className="p3-wipe-front" viewBox="0 0 1440 1300" preserveAspectRatio="none">
                        <path d="M0,152 C150,60 300,64 470,132 C640,200 770,196 930,120 C1090,44 1270,52 1440,140 L1440,1148 C1290,1240 1130,1236 970,1168 C800,1096 660,1104 500,1180 C340,1256 160,1248 0,1160 Z" />
                    </svg>
                ))}
                <Water className="p3-wipe-water" />
            </div>
            <div className="p3-wipe-sign">
                <svg className="p3-wipe-moon" viewBox="-150 -150 300 300" aria-hidden>
                    <circle r="132" fill="#ffe45c" />
                    <path d="M-52,-121 A132,132 0 1 0 93,94 A141,141 0 0 1 -52,-121 Z" fill="#fff6bd" />
                    <g transform="translate(34 122) rotate(-20) scale(.46)">
                        <PenShape />
                    </g>
                </svg>
                {title && <strong>{title}</strong>}
                <span>{label}</span>
            </div>
        </div>
    )
}

/** One quick swell over the editor's middle, with the word of the page that comes up under it. */
export function TabWipe({ word }: { word: string }) {
    return (
        <div className="p3-tab-wipe">
            <svg viewBox="0 0 1000 1300" preserveAspectRatio="none">
                <path fill="#7df3ff" d="M0,120 C180,30 330,40 500,110 C670,180 820,170 1000,70 L1000,1180 C830,1270 660,1264 500,1200 C330,1130 170,1150 0,1240 Z" />
                <path fill="#1238f5" d="M0,170 C180,80 330,90 500,160 C670,230 820,220 1000,120 L1000,1130 C830,1220 660,1214 500,1150 C330,1080 170,1100 0,1190 Z" />
            </svg>
            <span>{word}</span>
        </div>
    )
}

export function Loading({ label }: { label: string }) {
    return (
        <div className="p3-loading pt-motion">
            <Moonrise />
            <span>{label}</span>
        </div>
    )
}

/** The theme's panel in the chooser: the title scene, upright, with the words on the water. */
export function Poster({ name, word, line, badge, selected }: PosterModel) {
    return (
        <span className="p3-poster" data-selected={selected || undefined}>
            <span className="p3-poster-sea">
                <span className="p3-front-net" />
            </span>
            <Moonrise />
            <span className="p3-poster-text">
                <span className="p3-poster-word">
                    {word.split(' ').map((part) => (
                        <span key={part}>{part}</span>
                    ))}
                </span>
                <strong>
                    {name}
                    {badge && <em>{badge}</em>}
                </strong>
                <span>{line}</span>
            </span>
        </span>
    )
}

/** The pen's nib in front of the moon. */
export function Emblem({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 48 48" className={className} aria-hidden>
            <circle cx="24" cy="24" r="22" fill="#ffe45c" />
            <path d="M12.4,5.3 A22,22 0 1 0 38.7,40.4 A24,24 0 0 1 12.4,5.3 Z" fill="#fff6bd" />
            <svg x="0" y="-8" width="48" height="56" viewBox="-96 -224 192 224" overflow="hidden">
                <g transform="translate(-6 -14) rotate(-14)">
                    <PenShape />
                </g>
            </svg>
        </svg>
    )
}
