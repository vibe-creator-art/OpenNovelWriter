import type { CSSProperties } from 'react'
import { X } from 'lucide-react'
import type { CommandMenuModel, MenuItemModel } from '../../types'
import { Dots, Pen, Star } from './art'
import { Choice } from './choice'
import { Ransom } from './ransom'

/** Where the words stand, in percent of the window: a fan opened round a point off to the left. */
function placeWord(at: number, count: number) {
    const along = count > 1 ? at / (count - 1) : 0.5
    const out = Math.cos((along - 0.46) * 2.5)
    return {
        left: 3.5 + out * 9.5 + (at % 2 ? 1.1 : 0),
        top: 9.5 + along * 80,
        lean: -11 + along * 17 + (at % 2 ? 1.6 : -1),
    }
}

/** Where the guide line is pinned to the card. */
const PIN = { left: 59, top: 47 }

/** A calling card for whatever is highlighted. */
function Card({ item, text }: { item: MenuItemModel; text: CommandMenuModel['text'] }) {
    return (
        <div className="p5-cmd-card" aria-live="polite">
            <span className="p5-cmd-card-back" aria-hidden />
            <span className="p5-cmd-card-face" aria-hidden />
            <p className="p5-cmd-card-word" aria-hidden>
                {item.icon}
                {item.word}
            </p>
            <h2 data-long={item.label.length > 8 || undefined}>{item.label}</h2>
            <p className="p5-cmd-card-hint">{item.hint}</p>
            {item.figures.length > 0 && (
                <dl>
                    {item.figures.map((figure) => (
                        <div key={figure.label} data-text={/^[\d,.+\-−]+$/.test(figure.value) ? undefined : ''}>
                            <dt>{figure.label}</dt>
                            <dd>{figure.value}</dd>
                        </div>
                    ))}
                </dl>
            )}
            <p className="p5-cmd-card-key" aria-hidden>
                <kbd>Enter</kbd> {text.keys.confirm}
            </p>
        </div>
    )
}

export function CommandMenu({ phase, items, index, selected, novel, clock, onClose, text }: CommandMenuModel) {
    const from = placeWord(index, items.length)
    return (
        <div className="p5-cmd" data-phase={phase}>
            <span className="p5-rays p5-cmd-rays" aria-hidden />
            <Dots className="p5-cmd-dots is-corner" />
            <Dots className="p5-cmd-dots is-foot" />
            <Star className="p5-cmd-star is-back" fill="#fff" />
            <Star className="p5-cmd-star" />
            {/* One line for the eye: in from the edge, through the highlighted word, to the card. */}
            <svg className="p5-cmd-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                <polyline
                    key={index}
                    points={`-2,${from.top + 5} ${from.left - 1},${from.top + 0.6} ${from.left + 27},${from.top - 1} ${PIN.left},${PIN.top}`}
                    vectorEffect="non-scaling-stroke"
                />
            </svg>
            <div className="p5-cmd-words">
                {items.map((item, at) => {
                    const { left, top, lean } = placeWord(at, items.length)
                    return (
                        <Choice
                            key={item.id}
                            word={item.word}
                            label={item.label}
                            selected={at === index}
                            entry={item.entry}
                            lean={lean}
                            side={Math.sign(at - index)}
                            style={{ '--left': left, '--top': top, '--at': at } as CSSProperties}
                        />
                    )
                })}
            </div>
            <div className="p5-cmd-desk">
                <Card key={selected.id} item={selected} text={text} />
                <Pen className="p5-cmd-pen" />
            </div>
            <div className="p5-cmd-case">
                {novel && (
                    <p className="p5-cmd-title" data-long={novel.title.length > 9 || undefined}>
                        <Ransom text={novel.title} on="red" />
                    </p>
                )}
                {clock && (
                    <p className="p5-cmd-date">
                        <b>
                            {clock.month}/{clock.day}
                        </b>
                        {clock.weekdayLabel} · {clock.slotLabel}
                    </p>
                )}
            </div>
            <button type="button" className="p5-cmd-close" aria-label={text.keys.close} title={text.keys.close} onClick={onClose}>
                <X aria-hidden />
            </button>
            <p className="p5-cmd-help" aria-hidden>
                <span>
                    <kbd>↑</kbd>
                    <kbd>↓</kbd> {text.keys.move}
                </span>
                <span>
                    <kbd>Enter</kbd> {text.keys.confirm}
                </span>
                <span>
                    <kbd>Esc</kbd> {text.keys.close}
                </span>
            </p>
        </div>
    )
}
