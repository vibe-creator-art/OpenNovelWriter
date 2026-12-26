import type { CSSProperties, ReactNode } from 'react'
import { ChevronDown, Home, Import, Loader2, LogOut, Palette, Pencil, Plus, Settings, SquareTerminal, Trash2, Tv } from 'lucide-react'
import { NovelCover } from '@/components/novel-cover'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { Novel } from '@/lib/api'
import type { ShelfBookModel, ShelfModel } from '../../types'
import { ColourBars, DatePill, dialTurn, Flower, Rainbow, Television, toneOf } from './art'

/** How big a title may be set, by how much of it there is. */
function lengthOf(title: string) {
    // A Latin letter takes about half the room of a Chinese character.
    const size = [...title].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 0x2e7f ? 1 : 0.55), 0)
    return size <= 6 ? 'short' : size <= 13 ? 'medium' : 'long'
}

/** A novel on a screen: its cover, or, without one, a test card with the title. */
function Picture({ novel, at }: { novel: Novel; at: number }) {
    if (novel.coverImage) {
        return (
            <NovelCover
                category={novel.category}
                coverImage={novel.coverImage}
                coverCrop={novel.coverCrop}
                className="p4-picture"
            />
        )
    }
    return (
        <span className="p4-testcard" data-tone={toneOf(at)} data-length={lengthOf(novel.title)} aria-hidden>
            <span>{novel.title}</span>
        </span>
    )
}

/** One small set on the wall. */
function SmallSet({ book, at }: { book: ShelfBookModel; at: number }) {
    return (
        <button className="p4-set" data-tone={toneOf(at)} title={book.novel.title} {...book.entry}>
            <span className="p4-set-body">
                <span className="p4-set-screen">
                    <Picture novel={book.novel} at={at} />
                    <span className="p4-scan" />
                    <span className="p4-set-number" aria-hidden>
                        {book.number}
                    </span>
                </span>
                <span className="p4-set-side" aria-hidden>
                    <i />
                    <i />
                    <b />
                </span>
            </span>
            <span className="p4-set-title">{book.novel.title}</span>
        </button>
    )
}

function RoundButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" aria-label={label} title={label} onClick={onClick}>
            {children}
        </button>
    )
}

/** The bookshelf as a shop window at night: a wall of sets, and the one that is on, big, in front. */
export function Shelf({
    loading,
    books,
    index,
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
    const details = selected
        ? [selected.category, selected.chapters, selected.updated].filter((detail): detail is string => Boolean(detail))
        : []
    return (
        <main className="p4-shelf pt-motion">
            <div className="p4-shelf-back" aria-hidden>
                <Flower className="p4-shelf-flower" />
                <Rainbow className="p4-shelf-line" />
            </div>

            <section className="p4-shelf-front" data-pt="shelf-details">
                <h1 className="p4-shelf-title">
                    <em aria-hidden>Channels</em>
                    <span>{text.title}</span>
                </h1>

                <Television
                    className="p4-shelf-tv"
                    turn={dialTurn(index, books.length)}
                    plate={
                        <>
                            <b>CH {selected?.number ?? '–'}</b>
                            <ColourBars />
                        </>
                    }
                >
                    {selected ? (
                        <span key={selected.novel.id} className="p4-now" data-tone={toneOf(index)}>
                            <span className="p4-now-cover">
                                <Picture novel={selected.novel} at={index} />
                            </span>
                            <span className="p4-now-text">
                                <strong data-length={lengthOf(selected.novel.title)}>{selected.novel.title}</strong>
                                <span className="p4-now-facts">
                                    {details.map((detail) => (
                                        <span key={detail}>{detail}</span>
                                    ))}
                                </span>
                                <span className="p4-now-about">{selected.novel.description || text.noDescription}</span>
                            </span>
                        </span>
                    ) : (
                        <span className="p4-nosignal">
                            <ColourBars />
                            <strong>{loading ? text.loading : text.empty}</strong>
                        </span>
                    )}
                    <span className="p4-scan" />
                </Television>

                <div className="p4-shelf-actions">
                    {selected ? (
                        <>
                            <button type="button" className="p4-key p4-key-main" onClick={selected.onOpen}>
                                <Tv aria-hidden />
                                {text.open}
                            </button>
                            <button type="button" className="p4-key" onClick={selected.onEdit}>
                                <Pencil aria-hidden />
                                <span className="max-md:sr-only">{text.edit}</span>
                            </button>
                            <button type="button" className="p4-key" aria-label={text.workspace} title={text.workspace} onClick={selected.onWorkspace}>
                                <SquareTerminal aria-hidden />
                            </button>
                            <button type="button" className="p4-key" onClick={selected.onDelete}>
                                <Trash2 aria-hidden />
                                <span className="max-md:sr-only">{text.delete}</span>
                            </button>
                        </>
                    ) : (
                        !loading && (
                            <button type="button" className="p4-key p4-key-main" onClick={onCreate}>
                                <Plus aria-hidden />
                                {text.create}
                            </button>
                        )
                    )}
                </div>
                <p className="p4-shelf-help">{text.help}</p>
            </section>

            <section className="p4-shelf-wall">
                <div className="p4-shelf-tools">
                    <DatePill clock={clock} />
                    <span className="p4-shelf-user">{username}</span>
                    <RoundButton label={text.style} onClick={onChooseStyle}>
                        <Palette aria-hidden />
                    </RoundButton>
                    <RoundButton label={text.settings} onClick={onSettings}>
                        <Settings aria-hidden />
                    </RoundButton>
                    <RoundButton label={text.home} onClick={onHome}>
                        <Home aria-hidden />
                    </RoundButton>
                    <RoundButton label={text.logout} onClick={onLogout}>
                        <LogOut aria-hidden />
                    </RoundButton>
                </div>

                {error && (
                    <p role="alert" className="p4-shelf-error">
                        {error}
                    </p>
                )}

                <div className="p4-shelf-sets">
                    <div className="p4-set p4-set-new">
                        <button type="button" className="p4-set-body" onClick={onCreate}>
                            <span className="p4-set-screen">
                                <ColourBars />
                                <span className="p4-set-plus" aria-hidden>
                                    <Plus />
                                </span>
                            </span>
                            <span className="p4-set-side" aria-hidden>
                                <i />
                                <i />
                                <b />
                            </span>
                            <span className="sr-only">{text.create}</span>
                        </button>
                        <span className="p4-set-title">
                            <span aria-hidden>{text.create}</span>
                            <DropdownMenu>
                                <DropdownMenuTrigger className="p4-import" disabled={importing}>
                                    {importing ? <Loader2 className="animate-spin" aria-hidden /> : <Import aria-hidden />}
                                    {text.import}
                                    <ChevronDown aria-hidden />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem onSelect={onImportNovelCrafter}>{text.importNovelCrafter}</DropdownMenuItem>
                                    <DropdownMenuItem onSelect={onImportTavernCard}>{text.importTavernCard}</DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </span>
                    </div>
                    {books.map((book, at) => (
                        <SmallSet key={book.novel.id} book={book} at={at} />
                    ))}
                    {loading &&
                        Array.from({ length: 5 }, (_, at) => (
                            <span key={at} className="p4-set p4-set-static" style={{ '--at': at } as CSSProperties} aria-hidden>
                                <span className="p4-set-body">
                                    <span className="p4-set-screen">
                                        <span className="p4-noise" />
                                    </span>
                                    <span className="p4-set-side">
                                        <i />
                                        <i />
                                        <b />
                                    </span>
                                </span>
                                <span className="p4-set-title" />
                            </span>
                        ))}
                </div>
            </section>
        </main>
    )
}
