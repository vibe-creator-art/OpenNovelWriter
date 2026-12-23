import { cn } from '@/lib/utils'
import type { FrontSceneModel, TitleModel } from '../../types'
import { Dots, Pen, Star } from './art'
import { Choice } from './choice'
import { CalendarLeaf } from './header'
import { Ransom } from './ransom'

const NAME = ['OPEN', 'NOVEL', 'WRITER']
const LEANS = [-5, 2.5, -2, 3]

/** Behind the title and the sign-in pages: red cut through by black, and a star that steps aside for a form. */
export function FrontScene({ children, home }: FrontSceneModel) {
    return (
        <div className={cn('p5-front pt-motion', !home && 'is-form')}>
            <div className="p5-front-scene" aria-hidden>
                <span className="p5-front-tear" />
                <span className="p5-front-red">
                    <span className="p5-rays" />
                </span>
                <Dots className="p5-front-dots" />
                <Star className="p5-front-star is-back" fill="#fff" />
                <Star className="p5-front-star" />
            </div>
            {children}
        </div>
    )
}

export function Title({ username, items, taglines, clock, onKeyDown }: TitleModel) {
    // Another line every day; the first one until the date is known, so that server and browser agree.
    const tagline = taglines[clock ? clock.day % taglines.length : 0]
    const selected = items.findIndex((item) => item.selected)
    return (
        <main className="p5-home" onKeyDown={onKeyDown}>
            <div className="p5-home-card">
                <span className="p5-home-card-under" aria-hidden />
                <span className="p5-home-card-face" aria-hidden />
                <h1 aria-label="Open Novel Writer">
                    {NAME.map((word, line) => (
                        <span key={word} data-line={line} aria-hidden>
                            <Ransom text={word} on="white" silent />
                        </span>
                    ))}
                </h1>
                <p>{tagline}</p>
                <Pen className="p5-home-pen" />
            </div>
            <nav className="p5-home-menu">
                {items.map((item, at) => (
                    <Choice
                        key={item.id}
                        word={item.word}
                        label={item.label}
                        selected={item.selected}
                        entry={item.entry}
                        lean={LEANS[at % LEANS.length]}
                        side={Math.sign(at - selected)}
                    />
                ))}
            </nav>
            {clock && <CalendarLeaf clock={clock} />}
            {username && <p className="p5-home-user">{username}</p>}
        </main>
    )
}
