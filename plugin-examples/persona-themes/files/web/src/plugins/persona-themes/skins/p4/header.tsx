import { useSyncExternalStore, type CSSProperties } from 'react'
import { ArrowLeftToLine, Maximize2, Settings } from 'lucide-react'
import type { EditorHeaderModel } from '../../types'
import { DatePill, Dial, dialTurn } from './art'

const never = () => () => {}

/** Whether the shortcut is told with a Mac's keys; the server guesses. */
function useMacKeys() {
    return useSyncExternalStore(
        never,
        () => /Mac|iP(hone|ad|od)/.test(navigator.platform),
        () => true,
    )
}

/** The top of the set: the knob, the tuner with the seven channels, and the day. */
export function EditorHeader({
    novel,
    tabs,
    clock,
    tools,
    menuOpen,
    onOpenMenu,
    onBack,
    onSettings,
    onFocusMode,
    text,
}: EditorHeaderModel) {
    const at = Math.max(0, tabs.findIndex((tab) => tab.active))
    const macKeys = useMacKeys()
    return (
        <header className="p4-top pt-motion" style={{ '--at': at, '--count': tabs.length } as CSSProperties}>
            <button
                type="button"
                className="p4-top-dial"
                aria-haspopup="dialog"
                aria-expanded={menuOpen}
                aria-label={text.menu}
                title={text.menu}
                onClick={onOpenMenu}
            >
                <Dial turn={dialTurn(at, tabs.length)} />
                <span aria-hidden>
                    <em>MENU</em>
                    {macKeys ? '⌘ /' : 'Ctrl /'}
                </span>
            </button>
            <button type="button" className="p4-top-title" title={text.back} onClick={onBack}>
                <span>
                    <ArrowLeftToLine aria-hidden />
                    {text.back}
                </span>
                <strong>{novel?.title}</strong>
            </button>
            <nav className="p4-tuner">
                <span className="p4-tuner-mark" aria-hidden />
                {tabs.map((tab, number) => (
                    <button
                        key={tab.id}
                        type="button"
                        className="p4-channel"
                        aria-current={tab.active ? 'page' : undefined}
                        title={tab.hint}
                        onClick={tab.onSelect}
                    >
                        <em aria-hidden>
                            <i>{number + 1}</i>
                            {tab.word}
                        </em>
                        <span>{tab.label}</span>
                    </button>
                ))}
            </nav>
            <span className="p4-top-grille pt-decor" aria-hidden />
            {tools && <div className="p4-top-tools">{tools}</div>}
            <DatePill clock={clock} className="p4-top-date" />
            <div className="p4-top-buttons">
                {onFocusMode && (
                    <button type="button" aria-label={text.focus} title={text.focus} onClick={onFocusMode}>
                        <Maximize2 aria-hidden />
                    </button>
                )}
                <button type="button" aria-label={text.settings} title={text.settings} onClick={onSettings}>
                    <Settings aria-hidden />
                </button>
            </div>
        </header>
    )
}
