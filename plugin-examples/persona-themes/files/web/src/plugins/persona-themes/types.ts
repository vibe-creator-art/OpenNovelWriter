import type { ComponentType, KeyboardEvent, MouseEvent, PointerEvent, ReactNode, Ref } from 'react'
import type { Novel } from '@/lib/api'

export const SKIN_IDS = ['p3', 'p4', 'p5'] as const
export type SkinId = (typeof SKIN_IDS)[number]

/** Whether the page under the prose is light or dark. */
export type Paper = 'light' | 'dark'

export function isSkinId(value: unknown): value is SkinId {
    return (SKIN_IDS as readonly unknown[]).includes(value)
}

export type DaySlot = 'earlyMorning' | 'morning' | 'midday' | 'afternoon' | 'evening' | 'night' | 'lateNight'

/** What the date display in the header shows. */
export interface ClockInfo {
    month: number
    day: number
    /** SUN, MON … */
    weekdayWord: string
    /** The weekday in the interface's language. */
    weekdayLabel: string
    slot: DaySlot
    slotLabel: string
    moon: {
        /** How much of the disc is lit, 0 to 1. */
        lit: number
        waxing: boolean
        /** Whole days until the next full moon; 0 on the night itself. */
        daysToFull: number
        label: string
    }
}

/** What the props for a selectable entry's own element are; spread them onto its <button>. */
export interface EntryProps {
    ref: Ref<HTMLButtonElement>
    type: 'button'
    tabIndex: number
    'data-selected': '' | undefined
    'aria-current': 'page' | undefined
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void
    onMouseMove: (event: MouseEvent<HTMLButtonElement>) => void
    onMouseLeave: () => void
    onFocus: () => void
    onClick: (event: MouseEvent<HTMLButtonElement>) => void
}

export interface NavItemModel {
    id: string
    /** The word a theme sets big: WRITE, PLOT … Always Latin capitals. */
    word: string
    /** The name in the interface's language. */
    label: string
    /** One sentence on what it is for. */
    hint: string
    icon: ReactNode
    active: boolean
    onSelect: () => void
}

/** The bar over the editor. Not shown on phones or in focus mode. */
export interface EditorHeaderModel {
    novel: Novel | null
    tabs: NavItemModel[]
    activeTab: string
    clock: ClockInfo | null
    /** The view filter, the word count and the format menu; null on the pages that are not for writing. */
    tools: ReactNode
    menuOpen: boolean
    onOpenMenu: () => void
    onBack: () => void
    onSettings: () => void
    /** Leaves only the page; null on the pages that are not for writing. */
    onFocusMode: (() => void) | null
    text: { menu: string; back: string; settings: string; focus: string }
}

export interface MenuItemModel extends Omit<NavItemModel, 'onSelect'> {
    /** A few numbers that say how things stand there; often empty. */
    figures: { label: string; value: string }[]
    entry: EntryProps
}

/** The full-screen command menu. */
export interface CommandMenuModel {
    /** 'closing' lasts `timing.menuClose`; then the menu is gone. */
    phase: 'open' | 'closing'
    items: MenuItemModel[]
    index: number
    selected: MenuItemModel
    novel: Novel | null
    clock: ClockInfo | null
    onClose: () => void
    text: { title: string; help: string; keys: { move: string; confirm: string; close: string } }
}

export interface ShelfBookModel {
    novel: Novel
    /** Its number on the shelf, from 1. */
    number: number
    category: string | null
    chapters: string
    /** When it was last written in: 12/22. */
    updated: string
    selected: boolean
    /** For the element that opens the book. */
    entry: EntryProps
    onOpen: () => void
    onEdit: () => void
    /** Its external workspace. */
    onWorkspace: () => void
    onDelete: () => void
}

/**
 * The bookshelf. The dialogs it opens are the page's own and stay outside. On a touch screen the first tap on
 * a book highlights it and the second opens it. Mark what shows the highlighted book with
 * `data-pt="shelf-details"`: the first tap scrolls it into view, and a mouse on its way there passes over the
 * other books without highlighting them.
 */
export interface ShelfModel {
    loading: boolean
    books: ShelfBookModel[]
    index: number
    /** The highlighted book; null while there is none. */
    selected: ShelfBookModel | null
    username: string
    clock: ClockInfo | null
    importing: boolean
    error: string | null
    onCreate: () => void
    onImportNovelCrafter: () => void
    onImportTavernCard: () => void
    onSettings: () => void
    onChooseStyle: () => void
    onHome: () => void
    onLogout: () => void
    text: {
        title: string
        create: string
        import: string
        importNovelCrafter: string
        importTavernCard: string
        settings: string
        style: string
        home: string
        logout: string
        open: string
        edit: string
        workspace: string
        delete: string
        more: string
        empty: string
        loading: string
        noDescription: string
        help: string
    }
}

/** What stands behind the homepage and the pages for signing in; it stays up while they change. */
export interface FrontSceneModel {
    children: ReactNode
    /** True on the homepage, false on the pages with a form. */
    home: boolean
}

export interface TitleItemModel {
    id: string
    word: string
    label: string
    selected: boolean
    /** Spread onto a <button>; links are followed for you. */
    entry: EntryProps
}

/** The homepage's own content: the name and what to do from there. */
export interface TitleModel {
    /** False until it is known whether someone is signed in; `items` is empty until then. */
    ready: boolean
    username: string | null
    items: TitleItemModel[]
    taglines: string[]
    clock: ClockInfo | null
    onKeyDown: (event: KeyboardEvent) => void
}

/**
 * A scene change between the bookshelf, the editor and the homepage. It covers the window, holds
 * while the next page loads under it, then clears.
 */
export interface WipeModel {
    /** open: shelf → editor. close: editor → shelf. enter: homepage → shelf. leave: shelf → homepage. */
    kind: 'open' | 'close' | 'enter' | 'leave'
    /** cover lasts `timing.cover`, reveal `timing.reveal`; hold for as long as it takes. */
    phase: 'cover' | 'hold' | 'reveal'
    /** The novel's title, for open and close. */
    title: string | null
    label: string
}

/** A theme's panel in the chooser. It is often narrower than it is drawn, cut at both sides. */
export interface PosterModel {
    name: string
    word: string
    line: string
    /** Says so on the theme in use; null on the others. */
    badge: string | null
    selected: boolean
}

export interface Skin {
    id: SkinId
    /** Which side of the paper it starts on. */
    defaultPaper: Paper
    /** Side panels stay dark whatever the paper: they get the app's `dark` class. */
    darkPanels: boolean
    /** Milliseconds; the layers pass them on as --pt-cover, --pt-reveal, --pt-tab and --pt-menu-close. */
    timing: { cover: number; reveal: number; tab: number; menuClose: number }
    EditorHeader: ComponentType<EditorHeaderModel>
    CommandMenu: ComponentType<CommandMenuModel>
    Shelf: ComponentType<ShelfModel>
    FrontScene: ComponentType<FrontSceneModel>
    Title: ComponentType<TitleModel>
    Wipe: ComponentType<WipeModel>
    /** Plays over the editor's middle for `timing.tab` when the tab changes. */
    TabWipe: ComponentType<{ word: string }>
    /** Fills the window while a page has nothing to show yet. */
    Loading: ComponentType<{ label: string }>
    Poster: ComponentType<PosterModel>
    /** The theme's mark, drawn to fill its box. */
    Emblem: ComponentType<{ className?: string }>
}
