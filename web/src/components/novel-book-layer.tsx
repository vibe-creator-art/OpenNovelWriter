'use client'

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { BookOpen } from 'lucide-react'
import { NovelCover } from '@/components/novel-cover'
import { useFinishElsewhere } from '@/hooks/use-finish-elsewhere'
import {
    bookGeometry,
    useNovelBookStore,
    type CoverPlace,
    type NovelBookCover,
    type NovelBookTransition,
} from '@/lib/novel-book'
import { useSettingsStore } from '@/lib/store'

/** How long the book takes to open into the whole window (--book-time in globals.css). */
const OPENING_MS = 1200
/** How long an opening stays up at least: the book opening, then a moment of the loading view. */
const SHOWING_MS = 1800
/** Without motion the loading view only fades in, and there is less to wait for. */
const REDUCED_MOTION_OPENING_MS = 200
const REDUCED_MOTION_SHOWING_MS = 800
/** How long the page takes to cover the editor before the route changes (the fade in globals.css). */
const COVERING_MS = 220

const BOOKSHELF_PATH = '/bookshelf'

/** The pages that turn after the cover. */
const LEAVES = [0, 1, 2]

/** A fixed pseudo-random number in [0, 1) for a mote, so every render scatters them the same way. */
function scatter(index: number, salt: number) {
    const value = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453
    return value - Math.floor(value)
}

/** Motes of light around the open book's gutter, placed in units of the book's height. */
const MOTES = Array.from({ length: 18 }, (_, index) => {
    // A fan opening upwards from the gutter.
    const angle = ((-165 + scatter(index, 1) * 150) * Math.PI) / 180
    const distance = 0.45 + scatter(index, 2) * 0.6
    return {
        startY: (scatter(index, 3) - 0.5) * 0.5,
        x: Math.cos(angle) * distance,
        y: Math.sin(angle) * distance,
        size: 0.5 + scatter(index, 4) * 0.9,
        star: index % 3 === 0,
    }
})

/**
 * Plays a novel's book between the bookshelf and the editor.
 *
 * Opening: the cover lifts off its card, the book opens and its first page
 * grows into the whole window, then the loading view shows until the editor is
 * ready. The bookshelf stays behind the book until the page has covered it;
 * only then does the route change. "Quick open" changes the route at once and
 * shows the editor as soon as it has loaded.
 *
 * Closing: a page covers the editor, the route changes, and once the bookshelf
 * has found the novel's card the page shrinks back into the book, which shuts
 * and lands on that card. "Quick open" changes the route without waiting for
 * the page to cover the editor.
 *
 * Mounted in the root layout, so it stays up across the route change.
 */
export function NovelBookLayer() {
    const transition = useNovelBookStore((state) => state.transition)
    if (!transition) return null
    return transition.kind === 'opening' ? (
        <OpeningScene key={`opening:${transition.novel.novelId}`} transition={transition} />
    ) : (
        <ClosingScene key={`closing:${transition.novel.novelId}`} transition={transition} />
    )
}

function OpeningScene({ transition }: { transition: Extract<NovelBookTransition, { kind: 'opening' }> }) {
    const { novel } = transition
    const t = useTranslations('bookshelf.opening')
    const router = useRouter()
    const quickOpen = useSettingsStore((state) => state.fastNovelOpen)
    const finish = useNovelBookStore((state) => state.finish)
    const [shownLongEnough, setShownLongEnough] = useState(false)
    const navigated = useRef(false)
    const editorPath = `/editor/${novel.novelId}`

    useFinishElsewhere(editorPath, finish)

    useEffect(() => {
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const navigate = () => {
            if (navigated.current) return
            navigated.current = true
            router.push(editorPath)
        }

        router.prefetch(editorPath)
        const navigateTimer = window.setTimeout(
            navigate,
            quickOpen ? 0 : reducedMotion ? REDUCED_MOTION_OPENING_MS : OPENING_MS,
        )
        const shownTimer = window.setTimeout(
            () => setShownLongEnough(true),
            reducedMotion ? REDUCED_MOTION_SHOWING_MS : SHOWING_MS,
        )
        return () => {
            window.clearTimeout(navigateTimer)
            window.clearTimeout(shownTimer)
        }
    }, [router, editorPath, quickOpen])

    const leaving = transition.editorReady && (quickOpen || shownLongEnough)

    return (
        <div
            role="status"
            className="onw-book"
            data-leaving={leaving ? '' : undefined}
            style={geometryStyle(transition.from)}
            onAnimationEnd={(event) => {
                if (event.animationName === 'onw-book-leave') finish()
            }}
        >
            <BookStage novel={novel} />
            <div className="onw-book-paper" aria-hidden />
            <BookLights />
            <div className="onw-book-loading">
                <div className="relative mb-8 flex items-center justify-center">
                    <svg
                        className="absolute h-28 w-28 animate-spin-slow text-muted-foreground"
                        viewBox="0 0 112 112"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                        strokeLinecap="round"
                        aria-hidden
                    >
                        <path d="M 28 12 Q 12 12 12 28" />
                        <path d="M 84 12 Q 100 12 100 28" />
                        <path d="M 100 84 Q 100 100 84 100" />
                        <path d="M 28 100 Q 12 100 12 84" />
                    </svg>
                    <div className="relative z-10 flex h-20 w-20 items-center justify-center rounded-2xl bg-card shadow-lg">
                        <BookOpen className="h-10 w-10 text-foreground" strokeWidth={1.5} />
                    </div>
                    <svg
                        className="absolute -right-1 -top-1 z-20 animate-pulse"
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        aria-hidden
                    >
                        <path
                            d="M12 2L13.5 8.5L20 10L13.5 11.5L12 18L10.5 11.5L4 10L10.5 8.5L12 2Z"
                            fill="#f59e0b"
                            stroke="#f59e0b"
                            strokeWidth="0.5"
                        />
                    </svg>
                </div>
                <h2 className="mb-2 text-xl font-medium text-foreground">{t('heading')}</h2>
                <p className="flex items-center gap-1 text-muted-foreground">
                    {t('loading', { title: novel.title })}
                    <span className="animate-pulse" aria-hidden>...</span>
                </p>
            </div>
        </div>
    )
}

function ClosingScene({ transition }: { transition: Extract<NovelBookTransition, { kind: 'closing' }> }) {
    const router = useRouter()
    const quickOpen = useSettingsStore((state) => state.fastNovelOpen)
    const finish = useNovelBookStore((state) => state.finish)
    const navigated = useRef(false)

    useFinishElsewhere(BOOKSHELF_PATH, finish)

    useEffect(() => {
        router.prefetch(BOOKSHELF_PATH)
        const timer = window.setTimeout(
            () => {
                if (navigated.current) return
                navigated.current = true
                router.push(BOOKSHELF_PATH)
            },
            quickOpen ? 0 : COVERING_MS,
        )
        return () => window.clearTimeout(timer)
    }, [router, quickOpen])

    const { landing } = transition
    const place = landing === 'none' ? null : landing

    return (
        <div
            className="onw-book"
            // The page first covers the editor; the book shuts once the bookshelf has said where it lands.
            data-closing={place ? 'shut' : 'cover'}
            // With no card to land on, the page just fades away over the bookshelf.
            data-leaving={landing === 'none' ? '' : undefined}
            style={place ? geometryStyle(place) : undefined}
            aria-hidden
            onAnimationEnd={(event) => {
                if (event.animationName === 'onw-book-return' || event.animationName === 'onw-book-leave') finish()
            }}
        >
            {place && <BookStage novel={transition.novel} />}
            <div className="onw-book-paper" />
            {place && <BookLights />}
        </div>
    )
}

/** The book's size and its place on the shelf, as the CSS variables its animations read. */
function geometryStyle(place: CoverPlace) {
    const geometry = bookGeometry(place)
    return {
        '--book-w': `${geometry.width}px`,
        '--book-h': `${geometry.height}px`,
        '--book-shelf-x': `${geometry.shelfX}px`,
        '--book-shelf-y': `${geometry.shelfY}px`,
        '--book-shelf-scale': geometry.shelfScale,
        '--book-fill-scale': geometry.fillScale,
    } as CSSProperties
}

/** The dimmed backdrop and the book itself: its cover, the pages that turn and its first page. */
function BookStage({ novel }: { novel: NovelBookCover }) {
    return (
        <>
            <div className="onw-book-veil" aria-hidden />
            <div className="onw-book-stage" aria-hidden>
                <div className="onw-book-body">
                    <div className="onw-book-light" />
                    <div className="onw-book-shadow" />
                    <div className="onw-book-page">
                        <div className="onw-book-ink">
                            <span className="onw-book-title">{novel.title}</span>
                            <span className="onw-book-rule" />
                        </div>
                    </div>
                    {LEAVES.map((leaf) => (
                        <div
                            key={leaf}
                            className="onw-book-leaf"
                            style={{ '--leaf': leaf, '--leaf-from-last': LEAVES.length - 1 - leaf } as CSSProperties}
                        />
                    ))}
                    <div className="onw-book-cover">
                        <div className="onw-book-cover-front">
                            <NovelCover
                                category={novel.category}
                                coverImage={novel.coverImage}
                                coverCrop={novel.coverCrop}
                                className="h-full w-full"
                            />
                        </div>
                        <div className="onw-book-cover-back" />
                    </div>
                </div>
            </div>
        </>
    )
}

/** The light that washes over the grown page, and the motes around the open book. */
function BookLights() {
    return (
        <>
            <div className="onw-book-bloom" aria-hidden />
            <div className="onw-book-motes" aria-hidden>
                {MOTES.map((mote, index) => (
                    <span
                        key={index}
                        className={mote.star ? 'onw-book-mote onw-book-mote-star' : 'onw-book-mote'}
                        style={{
                            '--mote': index,
                            '--mote-start-y': mote.startY,
                            '--mote-x': mote.x,
                            '--mote-y': mote.y,
                            '--mote-size': mote.size,
                        } as CSSProperties}
                    />
                ))}
            </div>
        </>
    )
}
