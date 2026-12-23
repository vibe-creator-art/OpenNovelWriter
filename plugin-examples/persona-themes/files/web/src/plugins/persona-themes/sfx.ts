import { usePersonaStore } from './store'
import type { SkinId } from './types'

/** Interface sounds, made on the spot with Web Audio. Off until the author turns them on. */
export type Sfx = 'move' | 'confirm' | 'cancel' | 'open'

interface Tone {
    /** Where the pitch starts and ends, in Hz. */
    from: number
    to: number
    seconds: number
    type: OscillatorType
    /** Seconds after the sound begins. */
    at?: number
    level?: number
}

const TONES: Record<SkinId, Record<Sfx, Tone[]>> = {
    // Glass and water: soft sines that glide.
    p3: {
        move: [{ from: 1480, to: 1320, seconds: 0.09, type: 'sine', level: 0.5 }],
        confirm: [
            { from: 880, to: 990, seconds: 0.16, type: 'sine' },
            { from: 1320, to: 1480, seconds: 0.26, type: 'sine', at: 0.05, level: 0.6 },
        ],
        cancel: [{ from: 740, to: 392, seconds: 0.2, type: 'sine' }],
        open: [
            { from: 196, to: 392, seconds: 0.4, type: 'sine' },
            { from: 784, to: 1175, seconds: 0.34, type: 'sine', at: 0.08, level: 0.5 },
        ],
    },
    // A television's buttons: short, round, a little out of tune.
    p4: {
        move: [{ from: 620, to: 700, seconds: 0.05, type: 'triangle' }],
        confirm: [
            { from: 660, to: 660, seconds: 0.07, type: 'triangle' },
            { from: 990, to: 1000, seconds: 0.12, type: 'triangle', at: 0.07 },
        ],
        cancel: [{ from: 520, to: 300, seconds: 0.11, type: 'triangle' }],
        open: [
            { from: 320, to: 640, seconds: 0.1, type: 'triangle' },
            { from: 640, to: 1280, seconds: 0.14, type: 'triangle', at: 0.09, level: 0.7 },
        ],
    },
    // A blade: dry, clipped, hard edges.
    p5: {
        move: [{ from: 420, to: 180, seconds: 0.045, type: 'square', level: 0.45 }],
        confirm: [
            { from: 240, to: 720, seconds: 0.06, type: 'sawtooth', level: 0.5 },
            { from: 980, to: 320, seconds: 0.11, type: 'square', at: 0.05, level: 0.4 },
        ],
        cancel: [{ from: 360, to: 90, seconds: 0.1, type: 'square', level: 0.5 }],
        open: [
            { from: 120, to: 900, seconds: 0.09, type: 'sawtooth', level: 0.5 },
            { from: 760, to: 760, seconds: 0.06, type: 'square', at: 0.1, level: 0.35 },
        ],
    },
}

const VOLUME = 0.05
let context: AudioContext | null = null

export function playSfx(name: Sfx) {
    const { skin, sound } = usePersonaStore.getState()
    if (!skin || !sound || typeof AudioContext === 'undefined') return
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume()
    const start = context.currentTime
    for (const tone of TONES[skin][name]) {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        const begin = start + (tone.at ?? 0)
        const end = begin + tone.seconds
        oscillator.type = tone.type
        oscillator.frequency.setValueAtTime(tone.from, begin)
        oscillator.frequency.exponentialRampToValueAtTime(tone.to, end)
        gain.gain.setValueAtTime(0.0001, begin)
        gain.gain.exponentialRampToValueAtTime(VOLUME * (tone.level ?? 1), begin + 0.008)
        gain.gain.exponentialRampToValueAtTime(0.0001, end)
        oscillator.connect(gain).connect(context.destination)
        oscillator.start(begin)
        oscillator.stop(end + 0.02)
    }
}
