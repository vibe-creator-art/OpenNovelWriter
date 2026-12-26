import { useLayoutEffect, useRef, type ReactNode, type RefObject, type WheelEvent } from 'react'
import { Home, Import, LogOut, Palette, Plus, Settings, SquareTerminal, Trash2 } from 'lucide-react'
import { NovelCover } from '@/components/novel-cover'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ShelfBookModel, ShelfModel } from '../../types'
import { Dots, Flash, Mark, Pen, Star } from './art'
import { CalendarLeaf } from './header'
import { Ransom, RansomTitle } from './ransom'
import { hash } from './shapes'

/** What is printed on a book without a cover: one of three, always the same for the same book. */
function Print({ book }: { book: ShelfBookModel }) {
    const kind = hash(book.novel.id) % 3
    return (
        <span className="p5-print" data-kind={kind}>
            {kind === 0 && <Star fill="currentColor" />}
            {kind === 1 && <Dots />}
            {kind === 2 && <span className="p5-rays" />}
        </span>
    )
}

function Cover({ book }: { book: ShelfBookModel }) {
    const { id, title, coverImage, coverCrop, category } = book.novel
    if (coverImage) return <NovelCover category={category} coverImage={coverImage} coverCrop={coverCrop} className="h-full w-full" />
    return (
        <span className="p5-plain">
            <Print book={book} />
            <RansomTitle text={title} seed={`${id}-cover`} on={hash(id) % 3 === 2 ? 'red' : 'black'} silent />
        </span>
    )
}

/** Wide open: the cover pinned over the edge of a white sheet, and all there is to know about the book. */
function OpenBook({ book, text }: { book: ShelfBookModel; text: ShelfModel['text'] }) {
    const { novel } = book
    return (
        <>
            <span className="p5-book-under" aria-hidden />
            <span className="p5-book-sheet" aria-hidden />
            <div className="p5-book">
                <div className="p5-book-cover" aria-hidden>
                    <Cover book={book} />
                </div>
                <div className="p5-book-facts">
                    <p className="p5-book-tags">
                        <b>No.{String(book.number).padStart(2, '0')}</b>
                        {book.category && <span>{book.category}</span>}
                    </p>
                    <h2>
                        <RansomTitle text={novel.title} seed={novel.id} on="white" />
                    </h2>
                    <p className="p5-book-count">
                        <span>{book.chapters}</span>
                        <time>{book.updated}</time>
                    </p>
                    <p className="p5-book-about">{novel.description || text.noDescription}</p>
                    <div className="p5-book-acts">
                        <button type="button" className="is-main" onClick={book.onOpen}>
                            {text.open}
                        </button>
                        <button type="button" onClick={book.onEdit}>
                            {text.edit}
                        </button>
                        <button type="button" aria-label={`${text.workspace} ${novel.title}`} title={text.workspace} onClick={book.onWorkspace}>
                            <SquareTerminal aria-hidden />
                        </button>
                        <button type="button" aria-label={`${text.delete} ${novel.title}`} title={text.delete} onClick={book.onDelete}>
                            <Trash2 aria-hidden />
                        </button>
                    </div>
                </div>
            </div>
        </>
    )
}

function Strip({ book, text }: { book: ShelfBookModel; text: ShelfModel['text'] }) {
    const { novel, selected: open } = book
    return (
        <article className="p5-strip" data-open={open || undefined} data-pt={open ? 'shelf-details' : undefined}>
            <button className="p5-strip-open" aria-label={`${text.open} ${novel.title}`} {...book.entry} />
            <div className="p5-strip-art" data-id={novel.id}>
                {open ? (
                    <OpenBook book={book} text={text} />
                ) : (
                    <span aria-hidden>
                        <span className="p5-strip-slice">{novel.coverImage ? <Cover book={book} /> : <Print book={book} />}</span>
                        <span className="p5-strip-number">{book.number}</span>
                        <span className="p5-strip-name">{novel.title}</span>
                        <span className="p5-strip-note">
                            {book.chapters} · {book.updated}
                        </span>
                    </span>
                )}
            </div>
        </article>
    )
}

/** A shelf without books: the first sheet is out, and waits for its title. */
function FirstBook({ text, onCreate }: { text: ShelfModel['text']; onCreate: () => void }) {
    return (
        <section className="p5-strip" data-open>
            <div className="p5-strip-art">
                <span className="p5-book-under" aria-hidden />
                <span className="p5-book-sheet" aria-hidden />
                <div className="p5-book">
                    <div className="p5-book-cover" aria-hidden>
                        <span className="p5-plain">
                            <span className="p5-print">
                                <Star fill="currentColor" />
                            </span>
                            <Pen className="p5-plain-pen" />
                        </span>
                    </div>
                    <div className="p5-book-facts">
                        <p className="p5-book-tags">
                            <b>No.01</b>
                        </p>
                        <h2>
                            <RansomTitle text={text.empty.replace(/[.。]$/, '')} on="white" />
                        </h2>
                        <div className="p5-book-acts">
                            <button type="button" className="is-main" onClick={onCreate}>
                                {text.create}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    )
}

/** What the strips were last seen like: how wide the row was, and where each one stood along it. */
interface Places {
    room: number
    strips: Map<string, { start: number; size: number }>
}

const SLIDE: KeyframeAnimationOptions = { duration: 160, easing: 'cubic-bezier(0.12, 0.95, 0.18, 1)' }

/**
 * Slides the strips when another book opens, and keeps that book in view. Only what is drawn moves: the strips
 * themselves, which are what the pointer meets, take their new places at once, so nothing slips away from
 * under it.
 */
function useSlide(ref: RefObject<HTMLDivElement | null>, index: number, count: number) {
    const last = useRef<Places>({ room: 0, strips: new Map() })
    useLayoutEffect(() => {
        const row = ref.current
        if (!row) return
        const first = last.current.strips.size === 0
        const places: Places = { room: row.clientWidth, strips: new Map() }
        const resized = last.current.room !== places.room
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        // On phones the books lie on top of each other.
        const stacked = getComputedStyle(row).flexDirection === 'column'
        for (const art of row.querySelectorAll<HTMLElement>('.p5-strip-art[data-id]')) {
            const strip = art.parentElement as HTMLElement
            const id = art.dataset.id ?? ''
            const now = stacked
                ? { start: strip.offsetTop, size: strip.offsetHeight }
                : { start: strip.offsetLeft, size: strip.offsetWidth }
            const before = last.current.strips.get(id)
            places.strips.set(id, now)
            if (!before || resized) continue
            const opened = now.size > before.size
            if (stacked) {
                if (!opened) continue
                // The one above it has just closed: this one stays where the finger is.
                row.scrollTop += now.start - before.start
                if (reduced) continue
                art.animate({ clipPath: [`inset(-4% -4% ${now.size - before.size}px)`, 'inset(-4%)'] }, SLIDE)
            } else if (reduced) {
                continue
            } else if (opened) {
                const left = before.start - now.start
                const right = now.size - left - before.size
                art.animate({ clipPath: [`inset(-4% ${right}px -4% ${left}px)`, 'inset(-4% -14%)'] }, SLIDE)
            } else if (now.start !== before.start) {
                art.animate({ transform: [`translateX(${before.start - now.start}px)`, 'none'] }, SLIDE)
            }
        }
        last.current = places

        // Side by side only the keys and a finger bring it to the middle: the pointer never moves the row, or
        // the books would slide away from under it.
        const open = row.querySelector('[data-open]')
        if (!open || (!stacked && !open.contains(document.activeElement))) return
        open.scrollIntoView({
            behavior: first || reduced ? 'instant' : 'smooth',
            block: 'nearest',
            inline: stacked ? 'nearest' : 'center',
        })
    }, [ref, index, count])
}

function Action({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
    return (
        <button type="button" className="p5-shelf-action" aria-label={label} title={label} onClick={onClick}>
            {icon}
        </button>
    )
}

export function Shelf({
    loading,
    books,
    index,
    username,
    clock,
    importing,
    error,
    onCreate,
    onImportNovelCrafter,
    onImportTavernCard,
    onSettings,
    onChooseStyle,
    onHome,
    onLogout,
    text,
}: ShelfModel) {
    const rowRef = useRef<HTMLDivElement>(null)
    // Nothing is drawn before the books are here, so that counts as a change as well.
    useSlide(rowRef, index, loading ? 0 : books.length)

    const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
        const row = event.currentTarget
        if (event.deltaX || row.scrollWidth <= row.clientWidth) return
        row.scrollLeft += event.deltaY
    }

    return (
        <main className="p5-shelf pt-motion">
            <span className="p5-rays p5-shelf-rays" aria-hidden />
            <Dots className="p5-shelf-dots" />
            <Star className="p5-shelf-star is-back" fill="#fff" />
            <Star className="p5-shelf-star" />
            <header className="p5-shelf-head">
                <span className="p5-shelf-head-ground" aria-hidden />
                <h1>
                    <Ransom text="SHELF" on="black" silent />
                    <span className="p5-shelf-label">
                        {text.title}
                        {!loading && <b>{books.length}</b>}
                    </span>
                </h1>
                {/* The panel class is for its colours: white on black, on either paper. */}
                <div className="p5-shelf-actions dark pt-panel">
                    <button type="button" className="p5-shelf-create" onClick={onCreate}>
                        <Plus aria-hidden />
                        {text.create}
                    </button>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button type="button" className="p5-shelf-action is-worded" aria-label={text.import} disabled={importing}>
                                <Import aria-hidden />
                                <span>{text.import}</span>
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem className="max-md:min-h-11" onSelect={onImportNovelCrafter}>{text.importNovelCrafter}</DropdownMenuItem>
                            <DropdownMenuItem className="max-md:min-h-11" onSelect={onImportTavernCard}>{text.importTavernCard}</DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <Action icon={<Palette aria-hidden />} label={text.style} onClick={onChooseStyle} />
                    <Action icon={<Settings aria-hidden />} label={text.settings} onClick={onSettings} />
                    <Action icon={<Home aria-hidden />} label={text.home} onClick={onHome} />
                    <Action icon={<LogOut aria-hidden />} label={text.logout} onClick={onLogout} />
                    {clock && <CalendarLeaf clock={clock} />}
                </div>
            </header>
            {error && (
                <p role="alert" className="p5-shelf-error">
                    {error}
                </p>
            )}
            {loading ? (
                <p role="status" className="p5-shelf-note">
                    <Mark className="p5-spin" />
                    {text.loading}
                </p>
            ) : (
                <div ref={rowRef} className="p5-strips" data-many={books.length > 9 || undefined} onWheel={handleWheel}>
                    {books.map((book) => (
                        <Strip key={book.novel.id} book={book} text={text} />
                    ))}
                    {books.length === 0 ? (
                        <FirstBook text={text} onCreate={onCreate} />
                    ) : (
                        <button type="button" className="p5-strip p5-strip-new" onClick={onCreate}>
                            <span className="p5-strip-plus" aria-hidden>
                                <Flash />
                                <Plus />
                            </span>
                            <span className="p5-strip-name">{text.create}</span>
                        </button>
                    )}
                </div>
            )}
            <footer className="p5-shelf-foot">
                <span>{username}</span>
                <span className="p5-shelf-help">{text.help}</span>
            </footer>
        </main>
    )
}
