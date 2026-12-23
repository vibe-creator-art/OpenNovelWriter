import type { WipeModel } from '../../types'
import { ColourBars, Flower, Rainbow } from './art'

const IDENTS: Record<WipeModel['kind'], string> = {
    open: 'On Air',
    close: 'Sign Off',
    enter: 'Tune In',
    leave: 'Good Night',
}

/** Switched off and on again: the picture falls into a line, the station says what is next, the line opens. */
export function Wipe({ kind, title, label }: WipeModel) {
    return (
        <div className="p4-wipe">
            <div className="p4-wipe-off">
                <div className="p4-ident">
                    <Rainbow />
                    <div className="p4-ident-card">
                        <span className="p4-ident-rings" aria-hidden />
                        <em aria-hidden>{IDENTS[kind]}</em>
                        <span className="p4-ident-plate">
                            <span>{label}</span>
                            {title && <strong>{title}</strong>}
                        </span>
                        <span className="p4-scan" />
                    </div>
                    <Rainbow />
                </div>
            </div>
            <span className="p4-wipe-edge" aria-hidden />
            <span className="p4-wipe-edge p4-wipe-edge-below" aria-hidden />
            <span className="p4-wipe-beam" aria-hidden />
        </div>
    )
}

/** Between two channels. */
export function TabWipe({ word }: { word: string }) {
    return (
        <div className="p4-tabwipe">
            <span>
                <em>{word}</em>
            </span>
        </div>
    )
}

export function Loading({ label }: { label: string }) {
    return (
        <div className="p4-standby pt-motion">
            <ColourBars />
            <span className="p4-scan" />
            <p>
                <Flower ghost />
                <em aria-hidden>Stand By</em>
                <span>{label}</span>
            </p>
        </div>
    )
}
