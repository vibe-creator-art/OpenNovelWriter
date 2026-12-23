import { useEffect, useMemo, useState } from 'react'
import { usePersonaText, type PersonaText } from './text'
import type { ClockInfo, DaySlot } from './types'

const DAY_MS = 86_400_000
/** From one new moon to the next, in days. */
const SYNODIC_MONTH = 29.530588853
/** A new moon: 2000-01-06 18:14 UTC. */
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14)
const WEEKDAY_WORDS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

function daySlot(hour: number): DaySlot {
    if (hour < 5) return 'lateNight'
    if (hour < 8) return 'earlyMorning'
    if (hour < 11) return 'morning'
    if (hour < 14) return 'midday'
    if (hour < 17) return 'afternoon'
    if (hour < 20) return 'evening'
    return 'night'
}

/** Good to within half a day: the mean month, not the true one. */
export function moonAt(date: Date) {
    const days = (date.getTime() - KNOWN_NEW_MOON) / DAY_MS
    const age = ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH
    const toFull = (SYNODIC_MONTH / 2 - age + SYNODIC_MONTH) % SYNODIC_MONTH
    const daysToFull = Math.round(toFull)
    return {
        age,
        lit: (1 - Math.cos((age / SYNODIC_MONTH) * Math.PI * 2)) / 2,
        waxing: age < SYNODIC_MONTH / 2,
        daysToFull: daysToFull === Math.round(SYNODIC_MONTH) ? 0 : daysToFull,
    }
}

function moonLabel(age: number, t: PersonaText['clock']['moon']) {
    const phase = age / SYNODIC_MONTH
    const near = (target: number) => Math.abs(phase - target) < 0.034
    if (near(0) || near(1)) return t.new
    if (near(0.25)) return t.firstHalf
    if (near(0.5)) return t.full
    if (near(0.75)) return t.lastHalf
    return phase < 0.5 ? t.waxing : t.waning
}

/** The date, the time of day and the moon, kept up to the minute; null until the page has hydrated. */
export function useClock(): ClockInfo | null {
    const { clock: t } = usePersonaText()
    const [now, setNow] = useState<Date | null>(null)

    useEffect(() => {
        const tick = () => setNow(new Date())
        const first = window.setTimeout(tick, 0)
        const timer = window.setInterval(tick, 30_000)
        return () => {
            window.clearTimeout(first)
            window.clearInterval(timer)
        }
    }, [])

    return useMemo(() => {
        if (!now) return null
        const { age, ...moon } = moonAt(now)
        const slot = daySlot(now.getHours())
        return {
            month: now.getMonth() + 1,
            day: now.getDate(),
            weekdayWord: WEEKDAY_WORDS[now.getDay()],
            weekdayLabel: t.weekdays[now.getDay()],
            slot,
            slotLabel: t.slots[slot],
            moon: { ...moon, label: moonLabel(age, t.moon) },
        }
    }, [now, t])
}
