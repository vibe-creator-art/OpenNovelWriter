import { useId, type CSSProperties, type ReactNode } from 'react'
import { ArrowLeftToLine, Maximize2, Settings } from 'lucide-react'
import type { EditorHeaderModel } from '../../types'
import { DateMark, Moon, Water } from './art'

/** How far each word leans, so the stack looks thrown together and still reads top to bottom. */
const LEANS = [-7, -9, 5, -6, -8, 5, -7]

/** A word turns on its lower end, so that it never comes down on its label. */
function leanStyle(at: number) {
    const lean = LEANS[at % LEANS.length]
    return { '--lean': `${lean}deg`, '--pivot': lean > 0 ? '100%' : '0' } as CSSProperties
}

function FootButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" className="p3-rail-tool" title={label} aria-label={label} onClick={onClick}>
            {children}
        </button>
    )
}

/**
 * The editor's header, turned on its side: a strip of sea along the left edge with the pages stacked in it,
 * and a slim bar for the book and the writing tools. The two sit in the grid that p3.css puts on the editor.
 */
export function EditorHeader({ novel, tabs, activeTab, clock, tools, menuOpen, onOpenMenu, onBack, onSettings, onFocusMode, text }: EditorHeaderModel) {
    const active = tabs.find((tab) => tab.id === activeTab)
    const shoreId = useId()
    return (
        <>
            <nav className="p3-rail dark pt-panel">
                <span className="p3-rail-sea pt-decor">
                    <Water />
                </span>
                {/* The waterline: everything right of it is the panel's own colour. */}
                <svg className="p3-rail-line" viewBox="0 0 120 1000" preserveAspectRatio="none" aria-hidden>
                    <linearGradient id={shoreId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0" style={{ stopColor: 'var(--p3-panel-top)' }} />
                        <stop offset=".46" style={{ stopColor: 'var(--p3-panel-mid)' }} />
                        <stop offset="1" style={{ stopColor: 'var(--p3-panel-end)' }} />
                    </linearGradient>
                    <path fill={`url(#${shoreId})`} d="M114,0 C100,150 120,300 106,470 C94,640 104,800 82,1000 L121,1000 L121,0 Z" />
                    <path className="p3-rail-foam" d="M111,0 C97,150 117,300 103,470 C91,640 101,800 79,1000" />
                    <path className="p3-rail-spray" d="M118,0 C104,150 124,300 110,470 C98,640 108,800 86,1000" />
                </svg>
                <button
                    type="button"
                    className="p3-rail-menu"
                    title={text.menu}
                    aria-label={text.menu}
                    aria-haspopup="dialog"
                    aria-expanded={menuOpen}
                    onClick={onOpenMenu}
                >
                    <Moon moon={clock?.moon ?? null} className="p3-rail-moon" />
                    <span aria-hidden>MENU</span>
                </button>
                <DateMark clock={clock} className="p3-rail-date" />
                <div className="p3-rail-tabs">
                    {tabs.map((tab, index) => (
                        <button
                            key={tab.id}
                            type="button"
                            className="p3-rail-tab"
                            title={tab.hint}
                            aria-current={tab.active ? 'page' : undefined}
                            style={leanStyle(index)}
                            onClick={tab.onSelect}
                        >
                            {tab.active && (
                                <svg className="p3-rail-sliver" viewBox="0 0 144 64" preserveAspectRatio="none" aria-hidden>
                                    <path d="M5,20 L148,3 L138,72 L8,61 Z" fill="#ff2d6f" />
                                    <path d="M0,15 L143,-2 L133,66 L3,55 Z" fill="#fff" />
                                </svg>
                            )}
                            <span className="p3-rail-word" aria-hidden>
                                {tab.word}
                            </span>
                            <span className="p3-rail-label">{tab.label}</span>
                        </button>
                    ))}
                </div>
                <div className="p3-rail-foot">
                    {onFocusMode && (
                        <FootButton label={text.focus} onClick={onFocusMode}>
                            <Maximize2 />
                        </FootButton>
                    )}
                    <FootButton label={text.settings} onClick={onSettings}>
                        <Settings />
                    </FootButton>
                    <FootButton label={text.back} onClick={onBack}>
                        <ArrowLeftToLine />
                    </FootButton>
                </div>
            </nav>
            <header className="p3-top dark pt-panel">
                <span key={active?.id} className="p3-top-word" aria-hidden>
                    {active?.word}
                </span>
                <span className="p3-top-title" title={novel?.title}>
                    {novel?.title}
                </span>
                <span className="p3-top-line" aria-hidden />
                <div className="p3-top-tools">{tools}</div>
            </header>
        </>
    )
}
