import type { CSSProperties, ReactNode } from 'react'
import { Cloud, CloudMoon, Moon, Sun, SunDim, SunMedium, Sunrise, Sunset } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ClockInfo, DaySlot } from '../../types'

// The theme's drawings. Everything is flat shapes in the theme's colours: no image files.

const PETALS = [0, 60, 120, 180, 240, 300]
const PETAL = 'M0 -10C-9 -28 -28 -50 -28 -70A28 28 0 0 1 28 -70C28 -50 9 -28 0 -10Z'

/** Six round petals. With `ghost`, the colours sit a little out of register, as on a badly tuned set. */
export function Flower({ className, ghost = false }: { className?: string; ghost?: boolean }) {
    const petals = PETALS.map((turn) => <path key={turn} d={PETAL} transform={`rotate(${turn})`} />)
    return (
        <svg viewBox="-104 -104 208 208" className={cn('p4-flower', className)} aria-hidden>
            {ghost && (
                <>
                    <g fill="var(--p4-green)" transform="translate(-4 -3)">
                        {petals}
                    </g>
                    <g fill="var(--p4-pink)" transform="translate(4 3)">
                        {petals}
                    </g>
                </>
            )}
            <g fill="currentColor">{petals}</g>
        </svg>
    )
}

export function Sparkle({ className }: { className?: string }) {
    return (
        <svg viewBox="-50 -50 100 100" className={className} aria-hidden>
            <path fill="currentColor" d="M0 -50C5 -15 15 -5 50 0C15 5 5 15 0 50C-5 15 -15 5 -50 0C-15 -5 -5 -15 0 -50Z" />
        </svg>
    )
}

const PUFFS = [
    'M34 96C10 96 2 66 24 56C18 30 52 14 72 32C86 2 138 4 146 38C166 26 192 42 186 64C206 70 202 96 180 96Z',
    'M20 84C0 82 2 56 22 56C24 34 52 28 66 42C82 20 118 26 122 50C142 46 154 72 138 84Z',
    'M30 90C4 88 4 60 28 58C28 34 60 30 70 44C76 14 124 8 136 36C158 18 192 32 190 58C216 58 220 88 196 90Z',
]

/** A cloud in two flat tones, the way a children's programme would cut it out of card. */
export function Puff({ shape = 0, className, style }: { shape?: 0 | 1 | 2; className?: string; style?: CSSProperties }) {
    return (
        <svg viewBox="-6 0 232 104" className={cn('p4-puff', className)} style={style} aria-hidden>
            <path fill="#bfe6fb" d={PUFFS[shape]} />
            <path fill="#fff" transform="translate(7 3) scale(.93 .82)" d={PUFFS[shape]} />
        </svg>
    )
}

/** The knob that changes channels. It turns to `turn`, in degrees; its box never moves. */
export function Dial({ turn = 0, className }: { turn?: number; className?: string }) {
    return (
        <svg viewBox="-50 -50 100 100" className={cn('p4-dial', className)} aria-hidden>
            <circle r="49" fill="var(--p4-plum)" />
            <g stroke="#ffd91a" strokeWidth="3" strokeLinecap="round">
                {[-120, -80, -40, 0, 40, 80, 120].map((tick) => (
                    <path key={tick} d="M0 -44V-39" transform={`rotate(${tick})`} />
                ))}
            </g>
            <g className="p4-dial-knob" style={{ transform: `rotate(${turn}deg)` }}>
                <path
                    fill="var(--p4-orange)"
                    d="M0 -35L7 -31L15 -32L20 -26L28 -23L30 -15L35 -9L33 -1L35 7L30 14L28 22L20 25L15 32L7 31L0 35L-7 31L-15 32L-20 25L-28 22L-30 14L-35 7L-33 -1L-35 -9L-30 -15L-28 -23L-20 -26L-15 -32L-7 -31Z"
                />
                <circle r="25" fill="var(--p4-cream)" />
                {/* The grip is a pen nib: it points at the channel. */}
                <path fill="var(--p4-plum)" d="M0 -31C6 -20 11 -8 9 4L7 23H-7L-9 4C-11 -8 -6 -20 0 -31Z" />
                <path stroke="var(--p4-cream)" strokeWidth="1.8" d="M0 -26V-6" />
                <circle cy="-3" r="3.2" fill="var(--p4-cream)" />
            </g>
        </svg>
    )
}

/** Five stripes, the thread that leads from the entrance to where you are. */
export function Rainbow({ className }: { className?: string }) {
    return <span className={cn('p4-rainbow', className)} aria-hidden />
}

const STRIPES = ['var(--p4-pink)', 'var(--p4-orange)', '#fff3b0', 'var(--p4-green)', 'var(--p4-sky)']

/** The stripes along a path drawn in a window of 1440 by 900, so that they bend together. */
export function StripePath({ d, className }: { d: string; className?: string }) {
    return (
        <svg viewBox="0 0 1440 900" preserveAspectRatio="none" className={className} aria-hidden>
            {STRIPES.map((colour, at) => (
                <path key={colour} d={d} fill="none" stroke={colour} strokeWidth="13" transform={`translate(0 ${at * 13})`} />
            ))}
        </svg>
    )
}

export function ColourBars({ className }: { className?: string }) {
    return <span className={cn('p4-bars', className)} aria-hidden />
}

/** A television. Its ears are two pens. What is on the screen is up to the caller. */
export function Television({ turn = 0, children, className, plate }: {
    turn?: number
    children: ReactNode
    className?: string
    /** What the strip under the screen says. */
    plate?: ReactNode
}) {
    return (
        <span className={cn('p4-tv', className)}>
            <svg viewBox="0 0 200 60" className="p4-tv-ears" aria-hidden>
                <PenEar transform="translate(100 62) rotate(-52)" />
                <PenEar transform="translate(100 62) rotate(38)" />
            </svg>
            <span className="p4-tv-body">
                <span className="p4-tv-screen">{children}</span>
                <span className="p4-tv-side" aria-hidden>
                    <Dial turn={turn} />
                    <Dial turn={-40} />
                    <span className="p4-tv-grille" />
                </span>
                {plate !== undefined && <span className="p4-tv-plate">{plate}</span>}
            </span>
            <span className="p4-tv-feet" aria-hidden />
        </span>
    )
}

function PenEar({ transform }: { transform: string }) {
    return (
        <g transform={transform}>
            <path fill="var(--p4-plum)" d="M-4 0V-58H4V0Z" />
            <path fill="var(--p4-orange)" d="M-4 -44H4V-36H-4Z" />
            <path fill="var(--p4-cream)" stroke="var(--p4-plum)" strokeWidth="1.8" strokeLinejoin="round" d="M0 -82L5 -58H-5Z" />
            <path stroke="var(--p4-plum)" strokeWidth="1.2" d="M0 -80V-68" />
        </g>
    )
}

const SLOT_ICONS: Record<DaySlot, typeof Sun> = {
    earlyMorning: Sunrise,
    morning: SunMedium,
    midday: Sun,
    afternoon: SunDim,
    evening: Sunset,
    night: Moon,
    lateNight: CloudMoon,
}

/** The date and the time of day, on a pill, as in the corner of a morning programme. */
export function DatePill({ clock, className }: { clock: ClockInfo | null; className?: string }) {
    const Icon = clock ? SLOT_ICONS[clock.slot] : Cloud
    return (
        <span className={cn('p4-date', className)} data-ready={clock ? '' : undefined}>
            <span className="p4-date-icon">
                <Icon aria-hidden />
            </span>
            <b>
                {clock?.month ?? '–'}/{clock?.day ?? '–'}
            </b>
            <span>{clock?.weekdayLabel}</span>
            <i aria-hidden />
            <span>{clock?.slotLabel}</span>
        </span>
    )
}

/**
 * The star of the programme: a fountain pen in glasses, looking down at what it writes.
 * It stands in a box of 420 by 1040 with the tip at the bottom.
 */
export function PenHero({ className }: { className?: string }) {
    const outline = 'M118 -40H302V604L286 690C284 712 276 726 268 738L262 772C280 800 262 868 210 1010C158 868 140 800 158 772L152 738C144 726 136 712 134 690L118 604Z'
    return (
        <svg viewBox="0 0 420 1040" className={cn('p4-pen', className)} aria-hidden>
            <path d={outline} fill="var(--p4-green)" transform="translate(-13 -5)" stroke="var(--p4-green)" strokeWidth="16" strokeLinejoin="round" />
            <path d={outline} fill="var(--p4-pink)" transform="translate(13 7)" stroke="var(--p4-pink)" strokeWidth="16" strokeLinejoin="round" />
            <path d={outline} fill="#fff" stroke="#fff" strokeWidth="16" strokeLinejoin="round" />

            {/* Cap */}
            <path fill="var(--p4-plum)" d="M118 -40H302V214H118Z" />
            <path fill="var(--p4-plum-2)" d="M250 -40H302V214H250Z" />
            <path fill="none" stroke="var(--p4-cream)" strokeWidth="5" strokeDasharray="16 13" strokeLinecap="round" d="M136 -30V196" />
            <path fill="var(--p4-orange)" d="M118 186H302V214H118Z" />
            <path fill="var(--p4-yellow)" d="M196 -40H224V126A14 14 0 0 1 196 126Z" />
            <path fill="var(--p4-orange)" d="M213 -40H224V126A14 14 0 0 1 213 138Z" />

            {/* Barrel, with the station's stripes */}
            <path fill="var(--p4-cream)" d="M118 214H302V604H118Z" />
            <path fill="#f3dfae" d="M256 214H302V604H256Z" />
            <path fill="#fff" d="M136 214H152V604H136Z" />
            <path fill="var(--p4-pink)" d="M118 236H302V252H118Z" />
            <path fill="var(--p4-orange)" d="M118 252H302V268H118Z" />
            <path fill="var(--p4-yellow)" d="M118 268H302V284H118Z" />
            <path fill="var(--p4-green)" d="M118 284H302V300H118Z" />
            <path fill="var(--p4-sky)" d="M118 300H302V316H118Z" />

            {/* Collar and grip */}
            <path fill="var(--p4-orange)" d="M118 586H302V610L298 632H122L118 610Z" />
            <path fill="#c9540a" d="M262 586H302V610L298 632H262Z" />
            <path fill="var(--p4-plum)" d="M122 632H298L286 690C284 712 276 726 268 738H152C144 726 136 712 134 690Z" />
            <path fill="var(--p4-plum-2)" d="M250 632H298L286 690C284 712 276 726 268 738H236Z" />

            {/* Nib */}
            <path fill="var(--p4-yellow)" d="M152 738H268L262 772C280 800 262 868 210 1010C158 868 140 800 158 772Z" />
            <path fill="var(--p4-orange)" d="M210 738H268L262 772C280 800 262 868 210 1010Z" />
            <path fill="none" stroke="var(--p4-plum)" strokeWidth="6" strokeLinecap="round" d="M210 846V1000" />
            <circle cx="210" cy="834" r="15" fill="var(--p4-plum)" />

            {/* Glasses */}
            <g stroke="#120709" strokeLinejoin="round">
                <path fill="none" strokeWidth="15" strokeLinecap="round" d="M66 402L22 372M354 402L398 372" />
                <path fill="none" strokeWidth="17" d="M196 420C203 410 217 410 224 420" />
                <path fill="#ffd23c" strokeWidth="19" d="M62 392C62 378 72 370 86 370H176C190 370 198 378 197 392L193 456C191 478 178 490 158 490H102C82 490 68 478 66 456Z" />
                <path fill="#ffd23c" strokeWidth="19" d="M223 392C222 378 230 370 244 370H334C348 370 358 378 358 392L354 456C352 478 338 490 318 490H262C242 490 229 478 227 456Z" />
            </g>
            <g fill="#ff9d1f">
                <path d="M74 452C75 470 86 480 102 480H158C174 480 184 470 185 452Z" />
                <path d="M235 452C236 470 246 480 262 480H318C334 480 345 470 346 452Z" />
            </g>
            <g fill="#fff">
                <path d="M92 381H128L98 470L82 458L77 396Z" opacity=".95" />
                <path d="M140 381H152L118 480H106Z" opacity=".8" />
                <path d="M253 381H289L259 470L243 458L238 396Z" opacity=".95" />
                <path d="M301 381H313L279 480H267Z" opacity=".8" />
            </g>
        </svg>
    )
}

/** The theme's mark: a small set with a nib on the screen. */
export function Emblem({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 48 48" className={className} aria-hidden>
            <path fill="none" stroke="#22101a" strokeWidth="3" strokeLinecap="round" d="M24 13L15 3M24 13L35 4" />
            <rect x="2.5" y="11.5" width="43" height="32" rx="9" fill="#22101a" />
            <rect x="6.5" y="15.5" width="27" height="24" rx="6" fill="#ffd91a" />
            <path fill="#fff8dc" d="M6.5 33L33.5 26V33.5A6 6 0 0 1 27.5 39.5H12.5A6 6 0 0 1 6.5 33.5Z" />
            <path fill="#22101a" d="M20 18C23.4 21.6 25.4 25.4 24.6 29L23.6 33H16.4L15.4 29C14.6 25.4 16.6 21.6 20 18Z" />
            <path stroke="#ffd91a" strokeWidth="1.3" d="M20 20.5V27" />
            <circle cx="39.4" cy="21" r="3" fill="#ff8a1f" />
            <circle cx="39.4" cy="29.4" r="3" fill="#ff3b5c" />
            <path stroke="#fff8dc" strokeWidth="1.4" strokeLinecap="round" d="M37.4 35.4H41.4M37.4 38H41.4" />
        </svg>
    )
}

/** For each channel, a colour of its own to paint the screen with. */
export const CHANNEL_TONES = ['sky', 'yellow', 'pink', 'green', 'orange'] as const

export function toneOf(at: number) {
    return CHANNEL_TONES[at % CHANNEL_TONES.length]
}

/** The angle the dial points at for one of `count` channels. */
export function dialTurn(at: number, count: number) {
    return count > 1 ? -120 + (240 * at) / (count - 1) : 0
}
