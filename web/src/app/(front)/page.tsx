'use client'

import { useEffect, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ArrowRight, BookOpenText, Globe, Sparkles, WandSparkles } from 'lucide-react'
import { registrationEnabled } from '@/lib/registration'
import { useShelfPortalStore } from '@/lib/shelf-portal'
import { useAuthStore } from '@/lib/store'

/** The name's words, each with the place of its first letter in the whole name. */
const WORDMARK = ['Open', 'Novel', 'Writer'].map((word, index, words) => ({
    word,
    accent: index === 1,
    firstLetter: words.slice(0, index).join('').length,
}))

const TAGLINES = ['world', 'characters', 'spark', 'finish'] as const

const FEATURES = [
    { key: 'manuscript', Icon: BookOpenText },
    { key: 'entries', Icon: Globe },
    { key: 'agent', Icon: WandSparkles },
] as const

/** The typed line starts after the name has come in. */
const TYPING_START_MS = 900
const TYPE_MS = 75
const WIPE_MS = 28
/** How long a finished line stays, and the pause before the next one. */
const HOLD_MS = 2600
const PAUSE_MS = 420

function prefersReducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Types each line out, holds it, wipes it and goes on to the next, once it is no
 * longer waiting. Without motion the first line just stands.
 */
function TypedLines({ lines, waiting }: { lines: string[]; waiting: boolean }) {
    const [still] = useState(prefersReducedMotion)
    const [started, setStarted] = useState(false)
    const [lineIndex, setLineIndex] = useState(0)
    const [shown, setShown] = useState(0)
    const [wiping, setWiping] = useState(false)
    const characters = Array.from(lines[lineIndex % lines.length] ?? '')
    const length = characters.length

    useEffect(() => {
        if (still || waiting) return
        const step = () => {
            if (!started) setStarted(true)
            else if (!wiping && shown < length) setShown(shown + 1)
            else if (!wiping) setWiping(true)
            else if (shown > 0) setShown(shown - 1)
            else {
                setWiping(false)
                setLineIndex(lineIndex + 1)
            }
        }
        const delay = !started
            ? TYPING_START_MS
            : !wiping
              ? shown < length ? TYPE_MS : HOLD_MS
              : shown > 0 ? WIPE_MS : PAUSE_MS
        const timer = window.setTimeout(step, delay)
        return () => window.clearTimeout(timer)
    }, [still, waiting, started, wiping, shown, length, lineIndex])

    if (still) return <>{lines[0]}</>

    return (
        <>
            <span className="sr-only">{lines[0]}</span>
            <span aria-hidden>
                {characters.slice(0, shown).join('')}
                <span className="onw-home-caret" />
            </span>
        </>
    )
}

export default function HomePage() {
    const t = useTranslations('home')
    const router = useRouter()
    const { token, user, isHydrated, logout } = useAuthStore()
    const enterShelf = useShelfPortalStore((state) => state.enter)
    // Back from the bookshelf, the page waits under the cover that closes over it (HomeScene).
    const held = useShelfPortalStore((state) => state.passage?.direction === 'out')
    const taglines = TAGLINES.map((key) => t(`taglines.${key}`))

    // Someone signed in is one click from the bookshelf: have it loaded.
    useEffect(() => {
        if (token) router.prefetch('/bookshelf')
    }, [token, router])

    return (
        <main className="onw-home-hero">
            <p className="onw-home-eyebrow onw-home-rise" style={{ '--rise-delay': '150ms' } as CSSProperties}>
                <Sparkles aria-hidden />
                {t('eyebrow')}
            </p>

            <h1 className="onw-home-wordmark" aria-label="OpenNovelWriter">
                {WORDMARK.map(({ word, accent, firstLetter }) => (
                    <span key={word} className="onw-home-word" data-accent={accent ? '' : undefined} aria-hidden>
                        {Array.from(word).map((letter, index) => (
                            <span
                                key={index}
                                className="onw-home-letter"
                                style={{ '--letter': firstLetter + index } as CSSProperties}
                            >
                                {letter}
                            </span>
                        ))}
                    </span>
                ))}
            </h1>

            <p className="onw-home-tagline onw-home-rise" style={{ '--rise-delay': '700ms' } as CSSProperties}>
                <TypedLines lines={taglines} waiting={held} />
            </p>

            <div className="onw-home-actions onw-home-rise" style={{ '--rise-delay': '850ms' } as CSSProperties}>
                {!isHydrated ? null : token ? (
                    <button type="button" className="onw-home-cta" onClick={enterShelf}>
                        {t('enterShelf')}
                        <ArrowRight aria-hidden />
                    </button>
                ) : (
                    <>
                        <Link href="/login" className="onw-home-cta">
                            {t('signIn')}
                            <ArrowRight aria-hidden />
                        </Link>
                        {registrationEnabled ? (
                            <Link href="/register" className="onw-home-ghost">
                                {t('register')}
                            </Link>
                        ) : null}
                    </>
                )}
            </div>

            <p className="onw-home-account onw-home-rise" style={{ '--rise-delay': '950ms' } as CSSProperties}>
                {isHydrated && token ? (
                    <>
                        {t('signedInAs', { username: user?.username ?? '' })}
                        <button type="button" onClick={logout}>
                            {t('switchAccount')}
                        </button>
                    </>
                ) : null}
            </p>

            <ul className="onw-home-features onw-home-rise" style={{ '--rise-delay': '1050ms' } as CSSProperties}>
                {FEATURES.map(({ key, Icon }) => (
                    <li key={key} className="onw-home-feature">
                        <span className="onw-home-feature-icon">
                            <Icon aria-hidden />
                        </span>
                        <span>
                            <span className="onw-home-feature-title">{t(`features.${key}.title`)}</span>
                            <span className="onw-home-feature-text">{t(`features.${key}.description`)}</span>
                        </span>
                    </li>
                ))}
            </ul>
        </main>
    )
}
