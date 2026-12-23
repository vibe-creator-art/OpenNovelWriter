import type { CSSProperties } from 'react'
import { ChevronLeft, Maximize2, Settings } from 'lucide-react'
import type { ClockInfo, EditorHeaderModel, NavItemModel } from '../../types'
import { Mark } from './art'
import { Ransom } from './ransom'

/** How each tab was glued on: its lean and how far off the line it sits. */
const GLUED = [
    { lean: -4, drop: 1 },
    { lean: 2.6, drop: -2 },
    { lean: -2.2, drop: 2 },
    { lean: 3.4, drop: 0 },
    { lean: -3, drop: -1 },
    { lean: 2, drop: 2 },
    { lean: -3.6, drop: 0 },
]

function Tab({ tab, at }: { tab: NavItemModel; at: number }) {
    const { lean, drop } = GLUED[at % GLUED.length]
    return (
        <button
            type="button"
            className="p5-tab"
            data-active={tab.active || undefined}
            aria-current={tab.active ? 'page' : undefined}
            title={tab.hint}
            style={{ '--lean': `${lean}deg`, '--drop': `${drop}px` } as CSSProperties}
            onClick={tab.onSelect}
        >
            <span className="p5-tab-scrap" data-cut={at % 4}>
                <span className="p5-tab-word" aria-hidden>
                    {tab.active ? <Ransom text={tab.word} on="white" silent /> : tab.word}
                </span>
                <span className="p5-tab-label">{tab.label}</span>
            </span>
        </button>
    )
}

/** A leaf torn off a calendar. */
export function CalendarLeaf({ clock }: { clock: ClockInfo }) {
    return (
        <time className="p5-date" aria-label={`${clock.month}/${clock.day} ${clock.weekdayLabel} ${clock.slotLabel}`}>
            <span className="p5-date-slot" aria-hidden>
                {clock.slotLabel}
            </span>
            <span className="p5-date-leaf" aria-hidden>
                <span className="p5-date-week">{clock.weekdayWord}</span>
                <span className="p5-date-day">
                    <small>{clock.month}/</small>
                    {clock.day}
                </span>
            </span>
        </time>
    )
}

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
    return (
        <header className="dark pt-panel p5-head">
            <span className="p5-head-shard" aria-hidden />
            <span className="p5-head-ground" aria-hidden />
            <button
                type="button"
                className="p5-head-menu"
                aria-label={text.menu}
                aria-haspopup="dialog"
                aria-expanded={menuOpen}
                title={text.menu}
                onClick={onOpenMenu}
            >
                <Mark />
            </button>
            <div className="p5-head-book">
                <button type="button" onClick={onBack}>
                    <ChevronLeft aria-hidden />
                    {text.back}
                </button>
                <strong title={novel?.title}>{novel?.title}</strong>
            </div>
            <nav className="p5-head-tabs">
                {tabs.map((tab, at) => (
                    <Tab key={tab.id} tab={tab} at={at} />
                ))}
            </nav>
            <div className="p5-head-tools">
                {tools}
                {onFocusMode && (
                    <button type="button" className="p5-head-icon" aria-label={text.focus} title={text.focus} onClick={onFocusMode}>
                        <Maximize2 aria-hidden />
                    </button>
                )}
                <button type="button" className="p5-head-icon" aria-label={text.settings} title={text.settings} onClick={onSettings}>
                    <Settings aria-hidden />
                </button>
            </div>
            {clock && <CalendarLeaf clock={clock} />}
        </header>
    )
}
