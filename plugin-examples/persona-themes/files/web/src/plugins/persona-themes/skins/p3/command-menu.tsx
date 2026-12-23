import { useId, type CSSProperties } from 'react'
import type { CommandMenuModel } from '../../types'
import { Bubbles, DateMark, Moon, Pen, Sliver, Water } from './art'

/** How each word sits in the stack: its lean, how far it is pushed in, and which of the three lights it catches. */
const PLACES = [
    { lean: -6, shift: 44, tone: 1 },
    { lean: -8, shift: 0, tone: 3 },
    { lean: 4, shift: 18, tone: 2 },
    { lean: -5, shift: 56, tone: 1 },
    { lean: -7, shift: 4, tone: 3 },
    { lean: 3, shift: 30, tone: 2 },
    { lean: -6, shift: 64, tone: 1 },
    { lean: 4, shift: 12, tone: 3 },
    { lean: -4, shift: 46, tone: 2 },
    { lean: 5, shift: 20, tone: 1 },
]

/**
 * Paper on the left, ink on the right, and the pen between them: the pen is the cursor, its nib on the word
 * that is chosen. The same word stands behind it, too big for the window.
 */
export function CommandMenu({ phase, items, index, selected, novel, clock, onClose, text }: CommandMenuModel) {
    const shoreId = useId()
    return (
        <div className="p3-menu" data-phase={phase} style={{ '--i': index, '--n': items.length } as CSSProperties}>
            <Water className="p3-menu-sea" />
            <span key={`under-${selected.id}`} className="p3-menu-giant p3-menu-giant-under" aria-hidden>
                {selected.word}
            </span>
            <div className="p3-menu-land" aria-hidden>
                <svg viewBox="0 0 620 900" preserveAspectRatio="none" className="p3-menu-shore">
                    <clipPath id={shoreId} clipPathUnits="objectBoundingBox">
                        <path d="M0,0 L.8839,0 C.8065,.1333 .6,.2111 .5742,.4 C.5516,.5778 .729,.6778 .5323,.8444 C.4677,.9 .4226,.9556 .4032,1 L0,1 Z" />
                    </clipPath>
                    <path className="p3-menu-foam" d="M0,0 L572,0 C530,120 402,196 384,360 C368,520 476,614 350,764 C308,814 282,860 268,900 L0,900 Z" />
                    <path d="M0,0 L548,0 C500,120 372,190 356,360 C342,520 452,610 330,760 C290,810 262,860 250,900 L0,900 Z" fill="#fff" />
                    <path className="p3-menu-spray" d="M606,0 C570,120 436,206 414,360 C394,520 506,620 380,770 C336,820 304,864 292,900" />
                </svg>
                <div className="p3-menu-paper" style={{ clipPath: `url(#${shoreId})` }}>
                    <span key={selected.id} className="p3-menu-giant">
                        {selected.word}
                    </span>
                </div>
            </div>

            <Bubbles className="p3-menu-bubbles" />
            {/* Before the words: the water is darker under the date, and that shade must not lie on a word. */}
            <div className="p3-menu-hud">
                <DateMark clock={clock} />
                <Moon moon={clock?.moon ?? null} />
            </div>
            <div className="p3-menu-stack">
                {items.map((item, at) => {
                    const { lean, shift, tone } = PLACES[at % PLACES.length]
                    return (
                        <button
                            key={item.id}
                            {...item.entry}
                            className="p3-menu-item"
                            data-tone={tone}
                            data-long={item.word.length > 5 || undefined}
                            data-from={at < index ? 'above' : at > index ? 'below' : undefined}
                            aria-label={item.label}
                            style={{ '--at': at, '--lean': `${lean}deg`, '--shift': shift } as CSSProperties}
                        >
                            {at === index && <Sliver />}
                            <span className="p3-menu-word">{item.word}</span>
                            <span className="p3-menu-label" data-here={item.active || undefined}>
                                {item.label}
                            </span>
                        </button>
                    )
                })}
            </div>
            <div className="p3-menu-pen" aria-hidden>
                <Pen />
            </div>

            <div key={selected.id} className="p3-menu-detail" data-side={index * 2 >= items.length ? 'above' : 'below'} aria-live="polite">
                <strong>{selected.label}</strong>
                <p>{selected.hint}</p>
                {selected.figures.length > 0 && (
                    <dl>
                        {selected.figures.map((figure) => (
                            <div key={figure.label}>
                                <dt>{figure.label}</dt>
                                <dd>{figure.value}</dd>
                            </div>
                        ))}
                    </dl>
                )}
            </div>
            {novel && (
                <span className="p3-menu-book" title={novel.title}>
                    {novel.title}
                </span>
            )}
            <div className="p3-menu-help">
                <span>
                    <kbd>↑↓</kbd>
                    {text.keys.move}
                </span>
                <span>
                    <kbd>↵</kbd>
                    {text.keys.confirm}
                </span>
                <button type="button" onClick={onClose}>
                    <kbd>esc</kbd>
                    {text.keys.close}
                </button>
            </div>
        </div>
    )
}
