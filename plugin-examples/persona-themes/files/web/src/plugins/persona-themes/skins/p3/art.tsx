import type { CSSProperties, ReactNode, Ref, SVGProps } from 'react'
import type { ClockInfo } from '../../types'

/**
 * Light through water: glints on the surface and the net of lines the light draws under it. Both are pictures
 * computed for this theme; the drift is in p3.css and stops with `.pt-decor` and reduced motion.
 */
export function Water({ className = '' }: { className?: string }) {
    return (
        <span className={`p3-water ${className}`} aria-hidden>
            <span className="p3-water-net" />
            <span className="p3-water-surface" />
        </span>
    )
}

/** The moon as it stands tonight. */
export function Moon({ moon, className }: { moon: Pick<ClockInfo['moon'], 'lit' | 'waxing'> | null; className?: string }) {
    const lit = moon?.lit ?? 1
    const radius = 24
    // The edge of the shadow is half an ellipse, as wide as the moon is far from half lit.
    const shadow = Math.abs(1 - 2 * lit) * radius
    return (
        <svg viewBox="-26 -26 52 52" className={className} aria-hidden>
            <circle r="25.4" fill="#020a2b" />
            <circle r="24.4" fill="none" stroke="#e9fbff" strokeOpacity=".5" strokeWidth=".8" />
            {/* Waning, the lit side is the left one. */}
            <g transform={moon && !moon.waxing ? 'scale(-1 1)' : undefined}>
                <path d={`M0,-24 A24,24 0 0 1 0,24 A${shadow},24 0 0 ${lit > 0.5 ? 1 : 0} 0,-24 Z`} fill="#ffe45c" />
            </g>
        </svg>
    )
}

/** The pen. Its nib touches (0, 0) and its body goes straight up from there, 776 units long. */
export function PenShape() {
    return (
        <>
            <path d="M-37,-286 L-33,-742 C-33,-764 -20,-776 0,-776 C20,-776 33,-764 33,-742 L37,-286 Z" fill="#050b2e" />
            <path d="M-33.5,-288 L-29.6,-740 C-29.6,-760 -18,-772.4 0,-772.4 C18,-772.4 29.6,-760 29.6,-740 L33.5,-288 Z" fill="#f4fcff" />
            <path d="M6,-288 L5,-772 C20,-771 29.6,-759 29.6,-740 L33.5,-288 Z" fill="#8fe2ff" />
            <path d="M17,-288 L14.6,-768 C24,-763 29.6,-754 29.6,-740 L33.5,-288 Z" fill="#1f49ff" />
            <path d="M28,-288 L24.6,-758 C28,-753 29.6,-747 29.6,-740 L33.5,-288 Z" fill="#0a18a8" />
            <path d="M-24,-296 L-21,-736 L-15,-738 L-16.5,-296 Z" fill="#c9f3ff" />
            <path d="M-33.6,-690 L33.6,-690 L33,-742 C33,-764 20,-776 0,-776 C-20,-776 -33,-764 -33,-742 Z" fill="#050b2e" />
            <path d="M-24,-698 L-23.6,-742 C-22,-758 -12,-765 0,-767 L-4,-698 Z" fill="#2146ff" />
            <path d="M-34,-690 L34,-690 L34.2,-682 L-34.2,-682 Z" fill="#7df3ff" />
            <path d="M-38.5,-300 L38.5,-300 L39,-262 L-39,-262 Z" fill="#050b2e" />
            <path d="M-36,-296 L36,-296 L36,-288 L-36,-288 Z" fill="#fff" />
            <path d="M-36,-283 L36,-283 L36,-268 L-36,-268 Z" fill="#7df3ff" />
            <path d="M10,-296 L36,-296 L36,-268 L10,-268 Z" fill="#1f49ff" opacity=".75" />
            <path d="M-33,-262 L33,-262 C33,-226 26,-196 26,-172 C26,-160 30,-152 28,-142 L-28,-142 C-30,-152 -26,-160 -26,-172 C-26,-196 -33,-226 -33,-262 Z" fill="#050b2e" />
            <path d="M-25,-256 L-13,-256 C-13,-222 -10,-194 -10,-170 C-10,-160 -11,-152 -11,-147 L-22,-147 C-23,-156 -20,-162 -20,-172 C-20,-196 -25,-222 -25,-256 Z" fill="#3b7bff" />
            <path d="M-25,-256 L-20,-256 C-20,-222 -16.4,-194 -16.4,-170 C-16.4,-160 -18,-152 -18,-147 L-22,-147 C-23,-156 -20,-162 -20,-172 C-20,-196 -25,-222 -25,-256 Z" fill="#c9f3ff" />
            <path d="M0,4 C-4,-24 -34,-58 -34,-104 C-34,-124 -28,-136 -23,-146 L23,-146 C28,-136 34,-124 34,-104 C34,-58 4,-24 0,4 Z" fill="#050b2e" />
            <path d="M-1,-8 C-7,-32 -30,-62 -30,-104 C-30,-122 -25,-133 -20.4,-142 L-1,-142 Z" fill="#fff" />
            <path d="M1,-8 C7,-32 30,-62 30,-104 C30,-122 25,-133 20.4,-142 L1,-142 Z" fill="#7fdcff" />
            <path d="M14,-142 L20.4,-142 C25,-133 30,-122 30,-104 C30,-78 21,-56 13,-38 C19,-60 22,-84 20,-106 C19,-122 16,-134 14,-142 Z" fill="#1f49ff" />
            <path d="M-1.4,-6 L-1.4,-92 L1.4,-92 L1.4,-6 Z" fill="#050b2e" />
            <circle cx="0" cy="-97" r="6.4" fill="#050b2e" />
            <path d="M-14,-134 C-20,-120 -21,-104 -17,-88" fill="none" stroke="#1238f5" strokeWidth="2" />
        </>
    )
}

/** The pen on its own; its box is as tall as the pen, with the nib at the bottom centre. */
export function Pen(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="-42 -780 84 786" aria-hidden {...props}>
            <PenShape />
        </svg>
    )
}

/** Bubbles going up from a point: x and size in units of the stage, and when each one sets off. */
const BUBBLES = [
    { x: -18, size: 10, delay: 0 },
    { x: 14, size: 6, delay: 1.3 },
    { x: -4, size: 16, delay: 2.4 },
    { x: 30, size: 8, delay: 3.6 },
    { x: -34, size: 5, delay: 4.4 },
    { x: 8, size: 11, delay: 5.7 },
]

export function Bubbles({ className = '' }: { className?: string }) {
    return (
        <span className={`p3-bubbles ${className}`} aria-hidden>
            {BUBBLES.map(({ x, size, delay }) => (
                <i key={x} style={{ '--x': x, '--s': size, '--d': `${-delay}s` } as CSSProperties} />
            ))}
        </span>
    )
}

/** A parallelogram of white with magenta behind it: the one thing in a list that is chosen. */
export function Sliver({ className = '' }: { className?: string }) {
    return (
        <svg viewBox="0 0 500 150" preserveAspectRatio="none" className={`p3-sliver ${className}`} aria-hidden>
            <path d="M28,140 L500,12 L476,150 Z" fill="#ff2d6f" />
            <path d="M0,128 L488,0 L462,138 Z" fill="#fff" />
        </svg>
    )
}

/** Tonight's date, set the way the rest of the theme sets numbers. */
export function DateMark({ clock, className = '', children, ref }: {
    clock: ClockInfo | null
    className?: string
    children?: ReactNode
    ref?: Ref<HTMLSpanElement>
}) {
    return (
        <span ref={ref} className={`p3-date ${className}`}>
            <span className="p3-date-day">{clock ? `${clock.month}/${clock.day}` : '\u00a0'}</span>
            {/* An English weekday and the time of day do not fit the rail side by side. */}
            <span className="p3-date-word" data-long={/[a-z]/i.test(clock?.weekdayLabel ?? '') || undefined}>
                {clock ? (
                    <>
                        <span>{clock.weekdayLabel}</span>
                        <i> · </i>
                        <span>{clock.slotLabel}</span>
                    </>
                ) : '\u00a0'}
            </span>
            {children}
        </span>
    )
}
