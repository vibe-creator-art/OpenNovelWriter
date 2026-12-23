import { Fragment } from 'react'
import type { FrontSceneModel, TitleModel } from '../../types'
import { ColourBars, DatePill, Dial, Flower, PenHero, Puff, Sparkle, StripePath } from './art'

/** The programme's name as its title card. The dot of its one "i" is a flower. */
function Logo() {
    return (
        <h1 className="p4-logo">
            <span className="sr-only">Open Novel Writer</span>
            <span aria-hidden data-word="Open Novel">
                Open Novel
            </span>
            <span aria-hidden data-word="Wrıter">
                Wr
                <span className="p4-logo-i">
                    ı
                    <Flower ghost />
                </span>
                ter
            </span>
        </h1>
    )
}

/**
 * The window is the set. On the homepage the star of the programme has just drawn the stripes under its
 * name; on the pages for signing in it waits beside the test card.
 */
export function FrontScene({ children, home }: FrontSceneModel) {
    return (
        <div className="p4-front pt-motion" data-home={home || undefined}>
            <div className="p4-front-case" aria-hidden>
                <span className="p4-front-side">
                    <Dial />
                    <Dial turn={70} />
                    <span className="p4-tv-grille" />
                    <ColourBars />
                </span>
            </div>
            <div className="p4-front-screen">
                <div key={home ? 'home' : 'form'} className="p4-front-picture" aria-hidden>
                    <span className="p4-front-rings" />
                    <Puff shape={0} className="p4-front-cloud-a" />
                    <Puff shape={2} className="p4-front-cloud-b" />
                    <Puff shape={1} className="p4-front-cloud-c" />
                    <span className="p4-front-ground" />
                    {home ? (
                        <StripePath className="p4-front-stripes" d="M-40 700C210 790 420 676 640 664S980 614 1130 562" />
                    ) : (
                        <ColourBars className="p4-front-bars" />
                    )}
                    <Flower className="p4-front-flower-a" />
                    <Flower className="p4-front-flower-b" ghost />
                    <Sparkle className="p4-front-sparkle-a" />
                    <Sparkle className="p4-front-sparkle-b" />
                    <PenHero className="p4-front-pen" />
                    <span className="p4-scan" />
                </div>
                <div className="p4-front-content">{children}</div>
            </div>
        </div>
    )
}

export function Title({ ready, username, items, taglines, clock, onKeyDown }: TitleModel) {
    return (
        <main className="p4-title">
            <div className="p4-title-corner">
                <DatePill clock={clock} />
                {username && <span className="p4-title-user">{username}</span>}
            </div>
            <Logo />
            <nav className="p4-title-keys" data-ready={ready || undefined} onKeyDown={onKeyDown}>
                {items.map((item, at) => (
                    <button key={item.id} className="p4-title-key" {...item.entry}>
                        <b aria-hidden>{at + 1}</b>
                        <em aria-hidden>{item.word}</em>
                        <span>{item.label}</span>
                    </button>
                ))}
            </nav>
            <p className="p4-crawl">
                <strong aria-hidden>ON AIR</strong>
                <span>
                    {/* Twice over, so that it can run on without a gap. */}
                    {[0, 1].map((turn) => (
                        <span key={turn} aria-hidden={turn > 0 || undefined}>
                            {taglines.map((line) => (
                                <Fragment key={line}>
                                    {line}
                                    <Sparkle />
                                </Fragment>
                            ))}
                        </span>
                    ))}
                </span>
            </p>
        </main>
    )
}
