import { cn } from '@/lib/utils'
import { burstPoints, shoutPoints } from './shapes'

/** Nine uneven arms, one of them longer: the mark of the theme. */
const MARK = burstPoints({ arms: 9, outer: 98, inner: 50, seed: 'mark', wild: 0.26, turn: -96 })
const MARK_BACK = burstPoints({ arms: 9, outer: 100, inner: 58, seed: 'mark-back', wild: 0.18, turn: -78 })
const STAR = burstPoints({ arms: 5, outer: 100, inner: 41, seed: 'star', wild: 0.13, turn: -99 })
const SHOUT = shoutPoints(19, 'shout')
const FLASH = burstPoints({ arms: 13, outer: 100, inner: 66, seed: 'flash', wild: 0.24 })

/** A pen's nib, pointing down, in a box from -30,-46 to 30,50. */
export function Nib({ body, slit }: { body: string; slit: string }) {
    return (
        <>
            <path d="M-17,-46 L17,-46 L20,-34 L30,6 L1.6,50 L-1.6,50 L-30,6 L-20,-34 Z" fill={body} />
            <path d="M-1.8,2 L1.8,2 L0.9,50 L-0.9,50 Z" fill={slit} />
            <circle cx="0" cy="-3" r="6.4" fill={slit} />
        </>
    )
}

/** The mark: a burst with a nib for a blade. White on a red shadow, so it stands on any ground. */
export function Mark({ className }: { className?: string }) {
    return (
        <svg viewBox="-104 -104 208 208" className={className} aria-hidden="true">
            <polygon points={MARK_BACK} fill="#0a0a0a" />
            <polygon points={MARK} fill="#fff" stroke="#0a0a0a" strokeWidth="5" strokeLinejoin="miter" />
            <g transform="rotate(24) scale(1.02)">
                <Nib body="#0a0a0a" slit="#e60012" />
            </g>
        </svg>
    )
}

/** A five-armed star, a little crooked. */
export function Star({ className, fill = '#0a0a0a', edge, line = 0 }: { className?: string; fill?: string; edge?: string; line?: number }) {
    return (
        <svg viewBox="-112 -112 224 224" className={className} aria-hidden="true">
            <polygon points={STAR} fill={fill} stroke={edge} strokeWidth={line} strokeLinejoin="miter" />
        </svg>
    )
}

/** The spiked slab under a shouted word; it stretches to the word's box and past it. */
export function Shout({ className, fill = '#fff' }: { className?: string; fill?: string }) {
    return (
        <svg viewBox="-135 -135 270 270" preserveAspectRatio="none" className={className} aria-hidden="true">
            <polygon points={SHOUT} fill={fill} />
        </svg>
    )
}

/** A small flash, for something new. */
export function Flash({ className, fill = '#fff' }: { className?: string; fill?: string }) {
    return (
        <svg viewBox="-100 -100 200 200" className={className} aria-hidden="true">
            <polygon points={FLASH} fill={fill} />
        </svg>
    )
}

/** The leading part: a fountain pen carried like a blade, its point at 0,0 and its barrel running off to 0,-600. */
export function Pen({ className }: { className?: string }) {
    return (
        <svg viewBox="-90 -600 180 610" className={className} aria-hidden="true">
            <g stroke="#fff" strokeWidth="9" strokeLinejoin="miter" paintOrder="stroke">
                <path d="M-50,-600 L-50,-272 L-41,-254 L41,-254 L50,-272 L50,-600 Z" fill="#0a0a0a" />
                <path d="M-34,-250 L34,-250 L42,-206 L68,-104 L4,0 L-4,0 L-68,-104 L-42,-206 Z" fill="#0a0a0a" />
            </g>
            <path d="M-50,-316 L50,-330 L50,-306 L-50,-292 Z" fill="#e60012" />
            <path d="M-50,-280 L50,-294 L50,-286 L-50,-272 Z" fill="#fff" />
            <path d="M-3.4,-118 L3.4,-118 L1.2,-4 L-1.2,-4 Z" fill="#fff" />
            <circle cx="0" cy="-126" r="13" fill="#fff" />
            <path d="M22,-236 L30,-206 L50,-122 L38,-118 L18,-206 L14,-236 Z" fill="#fff" />
        </svg>
    )
}

/** Printer's dots that thin out from one side to the other; the colour is the text colour. */
export function Dots({ className }: { className?: string }) {
    return <span className={cn('p5-dots', className)} aria-hidden="true" />
}
