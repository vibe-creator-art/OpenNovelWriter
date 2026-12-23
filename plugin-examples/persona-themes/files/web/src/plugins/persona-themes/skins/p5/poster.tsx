import type { PosterModel } from '../../types'
import { Dots, Pen, Star } from './art'
import { Ransom } from './ransom'

export function Poster({ name, word, line, badge, selected }: PosterModel) {
    return (
        <span className="p5-poster" data-selected={selected || undefined}>
            <span className="p5-rays" />
            <Dots />
            <Star className="p5-poster-star is-back" fill="#fff" />
            <Star className="p5-poster-star" />
            <Pen className="p5-poster-pen" />
            <span className="p5-poster-words">
                {word.split(' ').map((part) => (
                    <Ransom key={part} text={part} on="black" silent />
                ))}
            </span>
            <span className="p5-poster-name">
                <b>{name}</b>
                <span>{line}</span>
            </span>
            {badge && <span className="p5-poster-badge">{badge}</span>}
        </span>
    )
}
