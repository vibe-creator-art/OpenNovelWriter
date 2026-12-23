import type { PosterModel } from '../../types'
import { Flower, PenHero, Puff, StripePath } from './art'

/** 深夜频道 in the chooser. Only its middle shows while another theme is highlighted: the name stands there. */
export function Poster({ name, word, line, badge, selected }: PosterModel) {
    return (
        <span className="p4-poster" data-selected={selected || undefined}>
            <span className="p4-poster-rings" />
            <Puff shape={0} className="p4-poster-cloud-a" />
            <Puff shape={2} className="p4-poster-cloud-b" />
            <span className="p4-poster-ground" />
            <StripePath className="p4-poster-stripes" d="M-60 640C240 720 460 560 760 610S1240 700 1500 520" />
            <Flower className="p4-poster-flower-a" />
            <Flower className="p4-poster-flower-b" ghost />
            <PenHero className="p4-poster-pen" />
            <span className="p4-poster-torn" />
            <span className="p4-poster-text">
                {word.split(' ').map((part) => (
                    <em key={part}>{part}</em>
                ))}
                <strong>{name}</strong>
                <span>{line}</span>
                {badge && <b>{badge}</b>}
            </span>
        </span>
    )
}
