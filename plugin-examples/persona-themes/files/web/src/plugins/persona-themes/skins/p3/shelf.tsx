import { Download, Ellipsis, Loader2, Plus, SquareTerminal } from 'lucide-react'
import { NovelCover } from '@/components/novel-cover'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { ShelfBookModel, ShelfModel } from '../../types'
import { Bubbles, DateMark, Moon, Pen, Water } from './art'

/** The book's own cover, or one set from its title: the first letter too big for the board, the title under it. */
function Cover({ book: { novel, category } }: { book: ShelfBookModel }) {
    if (novel.coverImage) {
        return <NovelCover className="p3-cover" category={novel.category} coverImage={novel.coverImage} coverCrop={novel.coverCrop} />
    }
    return (
        <div className="p3-blank">
            <span className="p3-blank-letter" aria-hidden>
                {Array.from(novel.title.trim())[0]}
            </span>
            <span className="p3-blank-name">
                {novel.title}
                {category && <small>{category}</small>}
            </span>
        </div>
    )
}

function Slot({ book, text }: { book: ShelfBookModel; text: ShelfModel['text'] }) {
    return (
        <li className="p3-slot" data-selected={book.selected || undefined}>
            <button {...book.entry} className="p3-slot-open">
                <span className="p3-slot-number" aria-hidden>
                    {String(book.number).padStart(2, '0')}
                </span>
                <span className="p3-slot-thumb" aria-hidden>
                    <Cover book={book} />
                </span>
                <span className="p3-slot-title">{book.novel.title}</span>
                <span className="p3-slot-meta">
                    {book.category && <span>{book.category}</span>}
                    <span>{book.updated}</span>
                </span>
                <span className="p3-slot-chapters">{book.chapters}</span>
            </button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" className="p3-slot-more" title={text.more} aria-label={`${book.novel.title} · ${text.more}`}>
                        <Ellipsis />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={book.onOpen}>{text.open}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={book.onEdit}>{text.edit}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={book.onWorkspace}>{text.workspace}</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={book.onDelete}>
                        {text.delete}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </li>
    )
}

/**
 * The menu's mirror image: the books are slots in the water on the left, and the one that is picked floats
 * at the edge of the paper on the right, with what there is to know about it underneath.
 */
export function Shelf({
    loading,
    books,
    selected,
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
    const commands = [
        { label: text.settings, onSelect: onSettings },
        { label: text.style, onSelect: onChooseStyle },
        { label: text.home, onSelect: onHome },
        { label: text.logout, onSelect: onLogout },
    ]
    return (
        <main className="p3-shelf pt-motion" data-empty={(!loading && books.length === 0) || undefined}>
            <Water className="p3-shelf-sea" />
            <div className="p3-shelf-land" aria-hidden>
                <svg viewBox="0 0 660 900" preserveAspectRatio="none">
                    <path className="p3-shelf-foam" d="M262,0 C318,90 352,170 312,282 C268,404 118,440 74,580 C30,716 62,796 0,900 L660,900 L660,0 Z" />
                    <path className="p3-shelf-paper" d="M290,0 C342,90 376,172 336,286 C292,410 146,450 102,586 C60,716 88,800 30,900 L660,900 L660,0 Z" />
                    <path className="p3-shelf-spray" d="M232,0 C290,90 322,168 284,276 C240,398 88,430 44,572 C4,706 34,790 -34,900" />
                </svg>
                <span className="p3-shelf-giant">SHELF</span>
            </div>

            <header className="p3-shelf-head" data-long={text.title.length > 4 || undefined}>
                <h1>{text.title}</h1>
                {books.length > 0 && <span className="p3-shelf-count">{books.length}</span>}
                <span className="p3-shelf-user">{username}</span>
            </header>
            <div className="p3-shelf-hud">
                <DateMark clock={clock} />
                <Moon moon={clock?.moon ?? null} />
            </div>

            {loading ? (
                <p className="p3-shelf-note" role="status">
                    {text.loading}
                </p>
            ) : books.length === 0 ? (
                <p className="p3-shelf-note">{text.empty}</p>
            ) : (
                <ol className="p3-shelf-list" aria-label={text.title}>
                    {books.map((book) => (
                        <Slot key={book.novel.id} book={book} text={text} />
                    ))}
                </ol>
            )}

            {selected ? (
                <section key={selected.novel.id} className="p3-book">
                    <div className="p3-book-float" aria-hidden>
                        <Bubbles className="p3-book-bubbles" />
                        <div className="p3-book-cover">
                            <Cover book={selected} />
                        </div>
                    </div>
                    <div className="p3-book-text" data-pt="shelf-details">
                        <h2>{selected.novel.title}</h2>
                        <p className="p3-book-meta">
                            {selected.category && <span>{selected.category}</span>}
                            <span>{selected.chapters}</span>
                            <span>{selected.updated}</span>
                        </p>
                        <p className="p3-book-about">{selected.novel.description?.trim() || text.noDescription}</p>
                        <div className="p3-book-actions">
                            <button type="button" className="p3-key p3-key-ink" onClick={selected.onOpen}>
                                {text.open}
                            </button>
                            <button type="button" className="p3-word" onClick={selected.onEdit}>
                                {text.edit}
                            </button>
                            <button type="button" className="p3-word" aria-label={text.workspace} title={text.workspace} onClick={selected.onWorkspace}>
                                <SquareTerminal className="size-[1.3em]" aria-hidden />
                            </button>
                            <button type="button" className="p3-word p3-word-danger" onClick={selected.onDelete}>
                                {text.delete}
                            </button>
                        </div>
                    </div>
                </section>
            ) : (
                <div className="p3-shelf-pen" aria-hidden>
                    <Pen />
                </div>
            )}

            <footer className="p3-shelf-foot">
                {error && (
                    <p className="p3-shelf-error" role="alert">
                        {error}
                    </p>
                )}
                <button type="button" className="p3-key" onClick={onCreate}>
                    <Plus />
                    {text.create}
                </button>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" className="p3-key p3-key-glass" disabled={importing}>
                            {importing ? <Loader2 className="animate-spin" /> : <Download />}
                            {text.import}
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" side="top">
                        <DropdownMenuItem onSelect={onImportNovelCrafter}>{text.importNovelCrafter}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={onImportTavernCard}>{text.importTavernCard}</DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
                <div className="p3-shelf-commands">
                    {commands.map(({ label, onSelect }) => (
                        <button key={label} type="button" className="p3-word" onClick={onSelect}>
                            {label}
                        </button>
                    ))}
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button type="button" className="p3-key p3-key-glass p3-shelf-more" title={text.more} aria-label={text.more}>
                            <Ellipsis />
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" side="top">
                        {commands.map(({ label, onSelect }) => (
                            <DropdownMenuItem key={label} onSelect={onSelect}>
                                {label}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
            </footer>
        </main>
    )
}
