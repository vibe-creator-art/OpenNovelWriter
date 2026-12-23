import type { CSSProperties } from 'react'
import { CornerDownLeft, MoveVertical, Undo2 } from 'lucide-react'
import type { CommandMenuModel } from '../../types'
import { ColourBars, DatePill, dialTurn, Flower, PenHero, Puff, Sparkle, StripePath, Television, toneOf } from './art'

/**
 * The command menu: a yellow morning cut open on a blue sky, the words on a torn sheet across it, and a
 * television at the end of the stripes that says what the word means.
 */
export function CommandMenu({ phase, items, index, selected, novel, clock, onClose, text }: CommandMenuModel) {
    return (
        <div className="p4-menu" data-phase={phase} data-tone={toneOf(index)}>
            <div className="p4-menu-sky" aria-hidden>
                <Puff shape={0} className="p4-menu-cloud-a" />
                <Puff shape={2} className="p4-menu-cloud-b" />
                <Puff shape={1} className="p4-menu-cloud-c" />
            </div>
            <div className="p4-menu-gold" aria-hidden />
            <div className="p4-menu-ground" aria-hidden />
            <StripePath className="p4-menu-stripes" d="M-40 700C260 860 520 866 760 800S1090 640 1200 560" />
            <div className="p4-menu-torn" aria-hidden />
            <Flower className="p4-menu-flower-a" />
            <Flower className="p4-menu-flower-b" ghost />
            <PenHero className="p4-menu-pen" />

            <nav className="p4-menu-list" style={{ '--count': items.length } as CSSProperties}>
                {items.map((item, at) => (
                    <button
                        key={item.id}
                        className="p4-menu-item"
                        style={{ '--at': at } as CSSProperties}
                        {...item.entry}
                    >
                        <span className="p4-menu-flash" aria-hidden />
                        <em aria-hidden>{item.word}</em>
                        <span className="p4-menu-label">{item.label}</span>
                        {item.active && <Sparkle className="p4-menu-here" />}
                    </button>
                ))}
            </nav>

            <Television className="p4-menu-tv" turn={dialTurn(index, items.length)} plate={<b>{novel?.title}</b>}>
                <span key={selected.id} className="p4-menu-show">
                    <span className="p4-menu-show-rings" aria-hidden />
                    <span className="p4-menu-show-number" aria-hidden>
                        CH {index + 1}
                    </span>
                    <span className="p4-menu-show-icon" aria-hidden>
                        {selected.icon}
                    </span>
                    <strong>{selected.label}</strong>
                    <span className="p4-menu-show-hint">{selected.hint}</span>
                    {selected.figures.length > 0 && (
                        <span className="p4-menu-show-figures">
                            {selected.figures.map((figure) => (
                                <span key={figure.label}>
                                    {figure.label}
                                    <b>{figure.value}</b>
                                </span>
                            ))}
                        </span>
                    )}
                </span>
                <span className="p4-scan" />
            </Television>

            <DatePill clock={clock} className="p4-menu-date" />
            <div className="p4-menu-help">
                <ColourBars />
                <span>
                    <kbd>
                        <MoveVertical aria-hidden />
                    </kbd>
                    {text.keys.move}
                </span>
                <span>
                    <kbd>
                        <CornerDownLeft aria-hidden />
                    </kbd>
                    {text.keys.confirm}
                </span>
                <button type="button" onClick={onClose}>
                    <kbd>
                        <Undo2 aria-hidden />
                    </kbd>
                    {text.keys.close}
                </button>
            </div>
        </div>
    )
}
